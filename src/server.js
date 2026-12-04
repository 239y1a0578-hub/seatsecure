require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('./db');
const { auth, organiserOnly } = require('./auth');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

async function tx(fn) {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
  catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);

// Register. First account can be organiser; otherwise users register as customers.
app.post('/api/auth/register', asyncRoute(async (req,res) => {
  const {name,email,password,role='CUSTOMER'} = req.body;
  if (!name || !email || !password || password.length < 8) return res.status(400).json({error:'Name, email and password (8+ chars) are required'});
  if (!['CUSTOMER','ORGANISER'].includes(role)) return res.status(400).json({error:'Invalid role'});
  const count = await pool.query('SELECT count(*)::int AS n FROM users');
  if (role === 'ORGANISER' && Number(count.rows[0].n) > 0) return res.status(403).json({error:'Organiser registration is closed. Ask an existing organiser.'});
  const hash = await bcrypt.hash(password,12);
  const r = await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,name,email,role',[name,email.toLowerCase(),hash,role]);
  const user = r.rows[0], token = jwt.sign({id:user.id,role:user.role},process.env.JWT_SECRET,{expiresIn:'1d'});
  res.status(201).json({user,token});
}));
app.post('/api/auth/login', asyncRoute(async (req,res) => {
  const {email,password} = req.body;
  const r = await pool.query('SELECT * FROM users WHERE email=$1',[String(email||'').toLowerCase()]);
  if (!r.rowCount || !(await bcrypt.compare(password||'',r.rows[0].password_hash))) return res.status(401).json({error:'Invalid email or password'});
  const u=r.rows[0], token=jwt.sign({id:u.id,role:u.role},process.env.JWT_SECRET,{expiresIn:'1d'});
  res.json({user:{id:u.id,name:u.name,email:u.email,role:u.role},token});
}));

// Expire active holds for one event while its row is locked. Seats are restored exactly once.
async function expireEventHolds(client,eventId) {
  const expired = await client.query(
    `UPDATE holds SET status='EXPIRED'
     WHERE event_id=$1 AND status='ACTIVE' AND expires_at <= now()
     RETURNING seat_count`,[eventId]);
  const seats = expired.rows.reduce((n,r)=>n+Number(r.seat_count),0);
  if (seats) await client.query('UPDATE events SET available_seats=available_seats+$2 WHERE id=$1',[eventId,seats]);
}
app.post('/api/events',auth,organiserOnly,asyncRoute(async(req,res)=>{
  const {name,description='',capacity,startsAt} = req.body;
  if (!name || !Number.isInteger(capacity) || capacity < 1 || capacity > 100000) return res.status(400).json({error:'Name and positive integer capacity are required (max 100000)'});
  const r=await pool.query(`INSERT INTO events(name,description,capacity,available_seats,starts_at,created_by)
    VALUES($1,$2,$3,$3,$4,$5) RETURNING *`,[name,description,capacity,startsAt||null,req.user.id]);
  res.status(201).json(r.rows[0]);
}));
app.get('/api/events',auth,asyncRoute(async(req,res)=>{
  const events=await pool.query('SELECT * FROM events ORDER BY created_at DESC');
  const result=[];
  for (const e of events.rows) {
    await tx(async c=>{ await c.query('SELECT id FROM events WHERE id=$1 FOR UPDATE',[e.id]); await expireEventHolds(c,e.id); });
    const fresh=await pool.query('SELECT id,name,description,capacity,available_seats,starts_at FROM events WHERE id=$1',[e.id]);
    result.push({...fresh.rows[0],active_holds:0,confirmed_bookings:0});
  }
  res.json(result);
}));

// Lock event row + conditional inventory decrement: the database serializes competing claims.
app.post('/api/events/:id/holds',auth,asyncRoute(async(req,res)=>{
  const seats=Number(req.body.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 20) return res.status(400).json({error:'Seats must be an integer from 1 to 20'});
  const hold=await tx(async c=>{
    const ev=await c.query('SELECT id FROM events WHERE id=$1 FOR UPDATE',[req.params.id]);
    if (!ev.rowCount) { const err=new Error('Event not found'); err.status=404; throw err; }
    await expireEventHolds(c,req.params.id);
    const dec=await c.query('UPDATE events SET available_seats=available_seats-$2 WHERE id=$1 AND available_seats >= $2 RETURNING id',[req.params.id,seats]);
    if (!dec.rowCount) { const err=new Error('Not enough seats available'); err.status=409; throw err; }
    const ttl=Math.max(30,Math.min(600,Number(process.env.HOLD_TTL_SECONDS)||120));
    const h=await c.query(`INSERT INTO holds(event_id,user_id,seat_count,expires_at)
      VALUES($1,$2,$3,now()+($4 || ' seconds')::interval) RETURNING *`,[req.params.id,req.user.id,seats,String(ttl)]);
    return h.rows[0];
  });
  res.status(201).json({hold,ttl_seconds:Math.max(30,Math.min(600,Number(process.env.HOLD_TTL_SECONDS)||120))});
}));

// Idempotency key is unique per user. Same key always returns the stored booking.
app.post('/api/holds/:id/confirm',auth,asyncRoute(async(req,res)=>{
  const key=String(req.headers['idempotency-key']||'');
  if (!key || key.length > 128) return res.status(400).json({error:'Send an Idempotency-Key header (max 128 chars)'});
  const booking=await tx(async c=>{
    const prior=await c.query('SELECT * FROM bookings WHERE user_id=$1 AND idempotency_key=$2',[req.user.id,key]);
    if (prior.rowCount) return prior.rows[0];
    const h=await c.query('SELECT * FROM holds WHERE id=$1 FOR UPDATE',[req.params.id]);
    if (!h.rowCount || h.rows[0].user_id !== req.user.id) { const err=new Error('Hold not found'); err.status=404; throw err; }
    const hold=h.rows[0];
    if (hold.status === 'CONFIRMED') {
      const existing=await c.query('SELECT * FROM bookings WHERE hold_id=$1',[hold.id]);
      if (existing.rowCount) return existing.rows[0];
    }
    if (hold.status !== 'ACTIVE' || new Date(hold.expires_at) <= new Date()) {
      if (hold.status === 'ACTIVE') {
        await c.query("UPDATE holds SET status='EXPIRED' WHERE id=$1",[hold.id]);
        await c.query('UPDATE events SET available_seats=available_seats+$2 WHERE id=$1',[hold.event_id,hold.seat_count]);
      }
      const err=new Error('Hold has expired or is no longer active'); err.status=409; throw err;
    }
    const b=await c.query(`INSERT INTO bookings(hold_id,event_id,user_id,seat_count,idempotency_key)
      VALUES($1,$2,$3,$4,$5) RETURNING *`,[hold.id,hold.event_id,req.user.id,hold.seat_count,key]);
    await c.query("UPDATE holds SET status='CONFIRMED' WHERE id=$1",[hold.id]);
    return b.rows[0];
  });
  res.json({booking,idempotent:true});
}));

app.post('/api/holds/:id/cancel',auth,asyncRoute(async(req,res)=>{
  const result=await tx(async c=>{
    const h=await c.query('SELECT * FROM holds WHERE id=$1 FOR UPDATE',[req.params.id]);
    if (!h.rowCount || h.rows[0].user_id!==req.user.id) {const e=new Error('Hold not found');e.status=404;throw e;}
    const hold=h.rows[0];
    if (hold.status==='ACTIVE') {
      await c.query("UPDATE holds SET status='CANCELLED' WHERE id=$1",[hold.id]);
      await c.query('UPDATE events SET available_seats=available_seats+$2 WHERE id=$1',[hold.event_id,hold.seat_count]);
    }
    return {id:hold.id,status:'CANCELLED'};
  });
  res.json(result);
}));
app.post('/api/bookings/:id/cancel',auth,asyncRoute(async(req,res)=>{
  const result=await tx(async c=>{
    const b=await c.query('SELECT * FROM bookings WHERE id=$1 FOR UPDATE',[req.params.id]);
    if (!b.rowCount || b.rows[0].user_id!==req.user.id) {const e=new Error('Booking not found');e.status=404;throw e;}
    const booking=b.rows[0];
    if (booking.status==='CONFIRMED') {
      await c.query("UPDATE bookings SET status='CANCELLED' WHERE id=$1",[booking.id]);
      await c.query('UPDATE events SET available_seats=available_seats+$2 WHERE id=$1',[booking.event_id,booking.seat_count]);
    }
    return {id:booking.id,status:'CANCELLED'};
  });
  res.json(result);
}));
app.get('/api/me/bookings',auth,asyncRoute(async(req,res)=>{
  const r=await pool.query(`SELECT h.id AS hold_id,h.seat_count,h.status AS hold_status,h.expires_at,
    e.name AS event_name,b.id AS booking_id,b.status AS booking_status
    FROM holds h JOIN events e ON e.id=h.event_id LEFT JOIN bookings b ON b.hold_id=h.id
    WHERE h.user_id=$1 ORDER BY h.created_at DESC`,[req.user.id]);
  res.json(r.rows);
}));

// Background expiry worker. The row lock prevents double restoration with request-time expiry.
async function sweep() {
  try {
    const ids=await pool.query("SELECT DISTINCT event_id FROM holds WHERE status='ACTIVE' AND expires_at<=now()");
    for (const row of ids.rows) await tx(async c=>{
      await c.query('SELECT id FROM events WHERE id=$1 FOR UPDATE',[row.event_id]);
      await expireEventHolds(c,row.event_id);
    });
  } catch(e) { console.error('Expiry sweep failed:',e.message); }
}
setInterval(sweep,5000).unref();

app.get('/api/health',(req,res)=>res.json({ok:true}));
app.use((err,req,res,next)=>{console.error(err);res.status(err.status||500).json({error:err.message||'Internal server error'});});
const port=process.env.PORT||3000;
app.listen(port,()=>console.log(`SeatSecure running on ${port}`));
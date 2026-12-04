const jwt = require('jsonwebtoken');
function auth(req,res,next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({error:'Authentication required'});
  try { req.user = jwt.verify(token, process.env.JWT_SECRET); next(); }
  catch { return res.status(401).json({error:'Invalid or expired token'}); }
}
function organiserOnly(req,res,next) {
  if (req.user.role !== 'ORGANISER') return res.status(403).json({error:'Organiser access required'});
  next();
}
module.exports = { auth, organiserOnly };
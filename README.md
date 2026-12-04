# SeatSecure – Event Booking System

A full-stack event booking demo using Express, PostgreSQL, JWT and a simple browser UI.

## Run locally
1. Install Node.js 20+ and PostgreSQL.
2. Create a database named `seatsecure`.
3. Run `psql -d seatsecure -f db/schema.sql`.
4. Copy `.env.example` to `.env` and set `DATABASE_URL` and a long random `JWT_SECRET`.
5. Run `npm install` then `npm start`.
6. Open http://localhost:3000.

The first account may register with role `ORGANISER` by sending that role in the registration JSON. After the first account exists, public organiser registration is closed. Normal signups are customers.

## API
- `POST /api/auth/register` `{name,email,password,role?}`
- `POST /api/auth/login` `{email,password}`
- `POST /api/events` organiser only `{name,description,capacity,startsAt?}`
- `GET /api/events` signed-in
- `POST /api/events/:id/holds` `{seats:1..20}`
- `POST /api/holds/:id/confirm` with `Idempotency-Key` header
- `POST /api/holds/:id/cancel`
- `POST /api/bookings/:id/cancel`
- `GET /api/me/bookings`
- `GET /api/health`

## Correctness design
- **No oversell:** a transaction locks the event row (`SELECT ... FOR UPDATE`) then performs a conditional inventory decrement (`available_seats >= requested seats`). PostgreSQL serializes concurrent claims on that event.
- **Hold expiry:** a 5-second worker and request-time expiry both expire active holds. A hold changes state only once; seats are restored only for rows transitioned from ACTIVE.
- **Idempotency:** `UNIQUE(user_id,idempotency_key)` plus `UNIQUE(hold_id)` on bookings; confirm first looks up the prior key and returns the stored booking.
- **Ownership:** hold and booking queries check `user_id` on the server before mutation.
- **Reconciliation:** `available_seats` is the inventory counter; it decreases when a hold is created and increases exactly once on hold expiry/cancel or booking cancel. Active holds and confirmed bookings are represented by this counter model; availability is the authoritative remaining inventory.

## Important production hardening before evaluation
- Configure organiser account securely (do not expose organiser signup in a public production app).
- Add rate limiting, email verification, CSRF strategy if using cookies, structured logging and monitoring.
- Add automated concurrent-load tests and run them against the deployed PostgreSQL database.
- This starter is not a claim of deployment; deploy it to your own Render account and verify the public URL.

## Deploy on Render
1. Push this repository to GitHub (keep it private until the deadline if required).
2. Create a Render PostgreSQL database.
3. Create a Render Web Service from the repository; build command `npm install`, start command `npm start`.
4. Add environment variables: `DATABASE_URL` (Render internal database URL), `JWT_SECRET` (long random value), `HOLD_TTL_SECONDS=120`, `NODE_ENV=production`.
5. Run `db/schema.sql` against the Render database using its SQL console or `psql`.
6. Open the Render URL and test signup, organiser event creation, hold, confirm, cancel and expiry.

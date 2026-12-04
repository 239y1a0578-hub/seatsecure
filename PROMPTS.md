# PROMPTS.md – AI assistance log

> Replace these starter notes with your actual dated prompts, tool outputs, corrections and commit links as you work. Do not claim a prompt or commit that did not happen.

## 2026-12-04 – Initial architecture
- Asked: “Design a small event-booking app with expiring holds and PostgreSQL.”
- Tool produced: Express API, PostgreSQL inventory counter and browser UI.
- What I checked/corrected: I chose a database-backed inventory counter rather than an in-memory seat count. I will verify schema and runtime behaviour locally.
- Commit: TODO – add the real commit URL after committing.

## 2026-12-04 – Concurrency / no oversell
- Asked: “Can two concurrent users claim the last seat?”
- Tool produced: transaction that locks the event row, expires old holds, then conditionally decrements `available_seats`.
- What was wrong/risky: an application-only availability check would race. I used `SELECT ... FOR UPDATE` and `UPDATE ... WHERE available_seats >= requested` in the same transaction. I still need to run a concurrent test against PostgreSQL.
- Commit: TODO – add the real commit URL after committing.

## 2026-12-04 – Hold expiry
- Asked: “How do expired holds return seats exactly once?”
- Tool produced: background sweeper and request-time expiry.
- What I checked/corrected: the update only changes rows whose status is ACTIVE and returns the changed rows; inventory is restored only for those rows, avoiding double release.
- Commit: TODO – add the real commit URL after committing.

## 2026-12-04 – Idempotent confirmation
- Asked: “Make confirm safe to retry with an idempotency key.”
- Tool produced: booking lookup and database unique constraints.
- What I checked/corrected: added `UNIQUE(user_id,idempotency_key)` and `UNIQUE(hold_id)` so duplicate requests cannot create a second booking. I need to test concurrent duplicate confirms.
- Commit: TODO – add the real commit URL after committing.

## 2026-12-04 – Server-side ownership
- Asked: “Prevent users from confirming or cancelling other users’ holds/bookings.”
- Tool produced: authenticated routes.
- What I checked/corrected: each mutation loads the target row and compares its `user_id` with the authenticated JWT user id; non-owners receive 404.
- Commit: TODO – add the real commit URL after committing.

## 2026-12-04 – Final review
- Asked: “Review setup and deployment steps.”
- Tool produced: README and Render instructions.
- What I must verify: database migration, deployment logs, public URL, expiry, cancellation, idempotency and concurrency tests. Never mark these as passed until I run them.
- Commit: TODO – add the real commit URL after committing.

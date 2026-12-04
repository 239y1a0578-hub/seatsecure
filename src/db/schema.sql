CREATE TABLE IF NOT EXISTS users (
 id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('CUSTOMER','ORGANISER')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS events (
 id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
 capacity INTEGER NOT NULL CHECK(capacity > 0),
 available_seats INTEGER NOT NULL CHECK(available_seats >= 0 AND available_seats <= capacity),
 starts_at TIMESTAMPTZ, created_by BIGINT NOT NULL REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS holds (
 id BIGSERIAL PRIMARY KEY, event_id BIGINT NOT NULL REFERENCES events(id),
 user_id BIGINT NOT NULL REFERENCES users(id), seat_count INTEGER NOT NULL CHECK(seat_count > 0),
 status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','CONFIRMED','CANCELLED','EXPIRED')),
 expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS holds_expiry_idx ON holds(status,expires_at);
CREATE INDEX IF NOT EXISTS holds_user_idx ON holds(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS bookings (
 id BIGSERIAL PRIMARY KEY, hold_id BIGINT NOT NULL UNIQUE REFERENCES holds(id),
 event_id BIGINT NOT NULL REFERENCES events(id), user_id BIGINT NOT NULL REFERENCES users(id),
 seat_count INTEGER NOT NULL CHECK(seat_count > 0),
 idempotency_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK(status IN ('CONFIRMED','CANCELLED')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(user_id,idempotency_key)
);

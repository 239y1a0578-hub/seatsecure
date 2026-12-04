// Manual integration test recipe (run after starting app + PostgreSQL).
// Create an organiser and event with capacity=1, then obtain 20 customer tokens.
// Send 20 simultaneous POST /api/events/:id/holds requests with {"seats":1}.
// Expected: exactly one HTTP 201; all other responses are HTTP 409.
// This test intentionally requires a real PostgreSQL database; in-memory mocks do not prove G1.

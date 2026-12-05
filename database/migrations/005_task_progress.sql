-- Migration 005: post-harvest task progress (Phase 3)
--
-- Additive only: no task is deleted or changed. Existing tasks keep NULL in the
-- new columns, so no title, start time or completion time is invented for them.
--
-- The backend applies the same changes by itself on startup
-- (app/schema_upgrade.py), so running this file is optional. It is safe to run
-- more than once in the Supabase SQL editor.

ALTER TABLE schedules ADD COLUMN IF NOT EXISTS title VARCHAR(150);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS due_time TIME;                          -- optional "complete by"
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS harvest_id INTEGER REFERENCES harvest(id);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS transport_id INTEGER REFERENCES transport(id);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS created_by_id INTEGER REFERENCES users(id);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS started_at TIMESTAMP WITH TIME ZONE;   -- server time
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP WITH TIME ZONE; -- server time
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS completed_by_id INTEGER REFERENCES users(id);
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS completion_notes TEXT;

-- task_type stays VARCHAR(50) with no CHECK constraint: new categories
-- (pickup_preparation) need no change, and old ones (transport, maintenance) keep loading.

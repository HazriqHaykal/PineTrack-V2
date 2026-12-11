-- Migration 007: semi-automatic per-fruit grading
--
-- Additive only: two new tables, no existing row is changed. The backend
-- creates them by itself on startup (Base.metadata.create_all), so running
-- this file is optional. It is safe to run more than once in the Supabase SQL editor.
--
-- The grading rules are stored in app_settings (key "fruit_grading_rules"), not here.

CREATE TABLE IF NOT EXISTS fruit_grading_sessions (
    id SERIAL PRIMARY KEY,
    harvest_id INTEGER NOT NULL UNIQUE REFERENCES harvest(id) ON DELETE CASCADE,
    started_by INTEGER REFERENCES users(id),
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMP WITH TIME ZONE,
    finished_by INTEGER REFERENCES users(id),
    waste_ids TEXT,  -- JSON list of waste records created by "Finish grading"
    weight_from_fruit BOOLEAN NOT NULL DEFAULT FALSE  -- harvested weight = sum of the batch's fruit
);
-- For a table created before this column existed
ALTER TABLE fruit_grading_sessions ADD COLUMN IF NOT EXISTS weight_from_fruit BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS fruit_gradings (
    id SERIAL PRIMARY KEY,
    harvest_id INTEGER NOT NULL REFERENCES harvest(id) ON DELETE CASCADE,
    fruit_no INTEGER NOT NULL,
    weight_kg FLOAT NOT NULL CONSTRAINT ck_fruit_gradings_weight_positive CHECK (weight_kg > 0),
    sunburn_percent FLOAT NOT NULL,
    look_level INTEGER NOT NULL,   -- 0 clean, 1 minor scratches, 2 surface scars
    shape_level INTEGER NOT NULL,  -- 0 even, 1 slightly uneven, 2 bent or lopsided
    defects VARCHAR(120),          -- rodent_bite, insect_bite, rot, mould, soft_bruise, cracks
    suggested_grade VARCHAR(10),   -- NULL when no complete rules were set
    final_grade VARCHAR(10) NOT NULL
        CONSTRAINT ck_fruit_gradings_final_grade CHECK (final_grade IN ('AA', 'A', 'B', 'C', 'D', 'rejected')),
    rules_snapshot TEXT,
    graded_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    undone_at TIMESTAMP WITH TIME ZONE,
    undone_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS ix_fruit_gradings_harvest_id ON fruit_gradings (harvest_id);

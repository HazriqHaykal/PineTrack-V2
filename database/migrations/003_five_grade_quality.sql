-- Migration 003: Seri Nenas Farm five-grade system (AA-D), partial
-- classification and optional harvest quality measurements (Phase 1)
--
-- Additive only: no table or row is deleted, and no existing value is changed.
-- Historical batches graded on A-D keep exactly their stored grades; no AA
-- quantity is invented for them.
--
-- The backend applies the same changes by itself on startup
-- (app/schema_upgrade.py), checking the live schema first, so running this file
-- is optional. It is safe to run more than once in the Supabase SQL editor.

-- 1. Optional quality measurements and the explicit damaged / rejected figure
ALTER TABLE harvest ADD COLUMN IF NOT EXISTS maturity_index VARCHAR(20);          -- the farm's own index value
ALTER TABLE harvest ADD COLUMN IF NOT EXISTS hormone_application_date DATE;       -- flowering hormone applied
ALTER TABLE harvest ADD COLUMN IF NOT EXISTS brix FLOAT;                          -- degrees Brix
-- Damaged / rejected kg sorted out at grading. Left NULL on existing batches:
-- for them it is still worked out as harvested - grades, so nothing is pending.
ALTER TABLE harvest ADD COLUMN IF NOT EXISTS sorted_out_kg FLOAT;

-- 2. Allow grade AA in the grading breakdown
ALTER TABLE harvest_grades ALTER COLUMN grade TYPE VARCHAR(2);
ALTER TABLE harvest_grades DROP CONSTRAINT IF EXISTS ck_harvest_grades_grade;
ALTER TABLE harvest_grades ADD CONSTRAINT ck_harvest_grades_grade
    CHECK (grade IN ('AA', 'A', 'B', 'C', 'D'));

-- 3. Marketability policy: the backend adds AA (as marketable) to the current
-- policy the first time it is read, as a new policy version, so the previous
-- version stays in the history. Nothing to run here.

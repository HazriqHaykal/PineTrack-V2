-- Migration 004: buyer pickup and farm delivery arrangements (Phase 2)
--
-- Additive only: no table or row is deleted, and no existing status, quantity
-- or date is changed. No buyer pickup history is created.
--
-- The backend applies the same changes by itself on startup
-- (app/schema_upgrade.py, which classifies existing rows only at the moment it
-- adds arrangement_type), so running this file is optional. It is safe to run
-- more than once in the Supabase SQL editor.

ALTER TABLE transport ADD COLUMN IF NOT EXISTS arrangement_type VARCHAR(20);       -- buyer_pickup, farm_delivery
ALTER TABLE transport ADD COLUMN IF NOT EXISTS buyer_name VARCHAR(120);
ALTER TABLE transport ADD COLUMN IF NOT EXISTS buyer_contact VARCHAR(60);
ALTER TABLE transport ADD COLUMN IF NOT EXISTS actual_quantity_kg FLOAT;          -- quantity actually collected
ALTER TABLE transport ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE transport ADD COLUMN IF NOT EXISTS confirmed_by_id INTEGER REFERENCES users(id);
ALTER TABLE transport ADD COLUMN IF NOT EXISTS confirmation_notes TEXT;

-- Every existing record was made by the delivery-only form, so one with a
-- destination is a farm delivery. Records without a destination stay NULL
-- (unclassified) instead of being guessed.
UPDATE transport SET arrangement_type = 'farm_delivery'
WHERE arrangement_type IS NULL AND TRIM(COALESCE(destination, '')) <> '';

-- Statuses: pending (Scheduled), ready, collected (buyer pickup);
-- pending, in_transit, delivered (farm delivery); cancelled (both).
-- status is VARCHAR(20) with no CHECK constraint, so no change is needed.

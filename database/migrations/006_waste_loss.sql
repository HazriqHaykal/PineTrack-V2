-- Migration 006: cause of loss, handling method and loss stage on waste (Phase 4)
--
-- Additive only: no waste record is deleted, and existing values (including
-- free-text disposal methods) are kept exactly as they are.
--
-- The backend applies the same changes by itself on startup
-- (app/schema_upgrade.py, which carries over the two facts below only at the
-- moment it adds the columns), so running this file is optional. It is safe to
-- run more than once in the Supabase SQL editor.

ALTER TABLE waste ADD COLUMN IF NOT EXISTS loss_cause VARCHAR(30);       -- rodent_attack, other_pest, physical_damage, ...
ALTER TABLE waste ADD COLUMN IF NOT EXISTS handling_method VARCHAR(30);  -- animal_feed, composting, processing, safe_disposal, other
ALTER TABLE waste ADD COLUMN IF NOT EXISTS loss_stage VARCHAR(20);       -- grading, post_grading, operational (NULL: older record)

-- A disposal method that names a standard method gets its code; other text stays as it was
UPDATE waste SET handling_method = 'composting'    WHERE handling_method IS NULL AND LOWER(TRIM(disposal_method)) IN ('composting', 'compost');
UPDATE waste SET handling_method = 'animal_feed'   WHERE handling_method IS NULL AND LOWER(TRIM(disposal_method)) = 'animal feed';
UPDATE waste SET handling_method = 'safe_disposal' WHERE handling_method IS NULL AND LOWER(TRIM(disposal_method)) IN ('landfill', 'safe disposal');
UPDATE waste SET handling_method = 'processing'    WHERE handling_method IS NULL AND LOWER(TRIM(disposal_method)) = 'processing';

-- Records the system created for fruit sorted out at grading explain that batch rejection
UPDATE waste SET loss_stage = 'grading'
WHERE loss_stage IS NULL AND harvest_id IS NOT NULL
  AND (notes LIKE 'Non-marketable fruit sorted out at harvest of batch %'
       OR notes LIKE 'Damaged / rejected fruit sorted out at grading of batch %');

-- Every other existing record keeps loss_stage NULL: it explains losses already
-- recorded on its batch and is never deducted from stock, exactly as before.

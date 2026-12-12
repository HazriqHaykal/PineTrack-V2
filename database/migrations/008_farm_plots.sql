-- Migration 008: farm map plots
--
-- Additive only: one new table and one nullable column on harvest. No existing
-- row is changed: earlier batches keep plot_id NULL and their field_name text.
-- The backend applies all of this by itself on startup (create_all plus
-- app/schema_upgrade.py), so running this file is optional. It is safe to run
-- more than once in the Supabase SQL editor.
--
-- No plot outline is created here. Plot names (Plot 1 to Plot 17) come from
-- seed.py or the admin; outlines are drawn or imported by the admin.
-- The map's starting view is stored in app_settings (key "farm_map").

CREATE TABLE IF NOT EXISTS plots (
    id SERIAL PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    boundary_geojson TEXT,                           -- GeoJSON Polygon geometry, [lng, lat] positions
    boundary_updated_at TIMESTAMP WITH TIME ZONE,    -- last change to the outline only
    centre_lat FLOAT,
    centre_lng FLOAT,
    area_m2 FLOAT,                                   -- computed from the outline by the backend
    note TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_plots_id ON plots (id);

ALTER TABLE harvest ADD COLUMN IF NOT EXISTS plot_id INTEGER REFERENCES plots(id);
CREATE INDEX IF NOT EXISTS ix_harvest_plot_id ON harvest (plot_id);

-- Keep the table closed to Supabase's public REST API (the backend also does this on startup)
ALTER TABLE plots ENABLE ROW LEVEL SECURITY;

-- Migration 009: experimental crop health per plot (Sentinel-2 greenness)
--
-- Additive only: one new table, no change to existing rows. The backend creates
-- it by itself on startup (create_all), so running this file is optional. It is
-- safe to run more than once in the Supabase SQL editor.
--
-- Readings are fetched only when an admin presses "Refresh crop health". The
-- Copernicus credentials live in the backend environment, never in the database.
-- Per-plot check status and monthly usage are kept in app_settings (key "crop_health").

CREATE TABLE IF NOT EXISTS plot_health (
    id SERIAL PRIMARY KEY,
    plot_id INTEGER NOT NULL REFERENCES plots(id),
    outline_key VARCHAR(16) NOT NULL,                -- which outline this reading measured
    observed_on DATE NOT NULL,                       -- Sentinel-2 pass date (UTC)
    mean_ndvi FLOAT,                                 -- greenness over clear pixels; NULL when none were clear
    cloud_share FLOAT NOT NULL,                      -- share under cloud, shadow or cirrus (0-1)
    clear_pixels INTEGER NOT NULL,
    total_pixels INTEGER NOT NULL,
    is_clear BOOLEAN NOT NULL,
    fetched_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_plot_health_pass UNIQUE (plot_id, outline_key, observed_on)
);
CREATE INDEX IF NOT EXISTS ix_plot_health_id ON plot_health (id);
CREATE INDEX IF NOT EXISTS ix_plot_health_plot_id ON plot_health (plot_id);

-- Keep the table closed to Supabase's public REST API (the backend also does this on startup)
ALTER TABLE plot_health ENABLE ROW LEVEL SECURITY;

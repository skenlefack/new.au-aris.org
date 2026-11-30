-- Information watch: signals linked to the animal_health referential (disease and species codes).
-- Idempotent. Codes are filled by the scanner for new items and by "Recalculate" for existing ones.
--   docker exec -i <pg> psql -U aris -d aris < add_veille_referentials.sql

ALTER TABLE veille.watch_signals ADD COLUMN IF NOT EXISTS disease_codes text[] NOT NULL DEFAULT '{}';
ALTER TABLE veille.watch_signals ADD COLUMN IF NOT EXISTS species_codes text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_watch_signal_diseases ON veille.watch_signals USING gin (disease_codes);
CREATE INDEX IF NOT EXISTS idx_watch_signal_species ON veille.watch_signals USING gin (species_codes);

SELECT count(*) AS signals, count(*) FILTER (WHERE cardinality(disease_codes) > 0) AS with_disease FROM veille.watch_signals;

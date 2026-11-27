-- Veille: exclusions for non-wildlife uses of "poaching" (staff, subscribers, players). Idempotent.
UPDATE veille.watch_lists w
SET exclude_terms = ARRAY(SELECT DISTINCT unnest(w.exclude_terms || ARRAY['subscriber poaching', 'subscribers', 'talent poaching', 'staff poaching',
      'employee poaching', 'poaching players', 'poached eggs', 'débauchage']::text[])), updated_at = now()
WHERE w.name = 'Wildlife crime and conservation';

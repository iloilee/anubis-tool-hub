ALTER TABLE tools ADD COLUMN is_internal INTEGER NOT NULL DEFAULT 0;
UPDATE tools SET is_internal = 1 WHERE slug IN ('rustdesk', 'ngc');

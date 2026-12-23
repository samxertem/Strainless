-- New installs only: a starting category that makes sense outside Turkey too.
-- An app that already holds anything keeps its categories exactly as they are.
UPDATE categories SET name = 'Graduation'
 WHERE name = 'Graduation & ÇAP'
   AND NOT EXISTS (SELECT 1 FROM items)
   AND NOT EXISTS (SELECT 1 FROM courses)
   AND NOT EXISTS (SELECT 1 FROM journal_blocks)
   AND NOT EXISTS (SELECT 1 FROM documents);

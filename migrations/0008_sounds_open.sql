-- Sounds open inside the tree, at their name without its extension, and no longer as plain files.
-- One whose new address is taken, or used by the site itself, keeps the address of its file.
UPDATE OR IGNORE `entry` SET `url` = substr(`url`, 1, length(`url`) - CASE WHEN `path` LIKE '%.flac' OR `path` LIKE '%.opus' THEN 5 ELSE 4 END) || '/'
WHERE `kind` = 'file' AND `url` NOT LIKE '%/'
  AND (`path` LIKE '%.mp3' OR `path` LIKE '%.m4a' OR `path` LIKE '%.aac' OR `path` LIKE '%.wav' OR `path` LIKE '%.flac' OR `path` LIKE '%.ogg' OR `path` LIKE '%.oga' OR `path` LIKE '%.opus')
  AND lower(substr(`url`, 1, length(`url`) - CASE WHEN `path` LIKE '%.flac' OR `path` LIKE '%.opus' THEN 5 ELSE 4 END)) NOT IN ('/admin', '/api', '/assets', '/connect', '/invite', '/login', '/mcp', '/media', '/_serverfn');
--> statement-breakpoint
UPDATE `setting` SET `value` = `value` + 1 WHERE `key` = 'revision';

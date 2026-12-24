-- Texts used to have a second kind, .txt files. They become notes with the same words as code.
INSERT OR REPLACE INTO `moved` (`path`, `entryId`) SELECT `path`, `id` FROM `entry` WHERE `kind` = 'note' AND `path` LIKE '%.txt' AND `deletedAt` IS NULL;
--> statement-breakpoint
UPDATE `revision` SET `source` = json_object('attributes', json_array(), 'content', json_array(json_object('_key', 'text', '_type', 'code', 'code', `source`)))
WHERE `entryId` IN (SELECT `id` FROM `entry` WHERE `kind` = 'note' AND `path` LIKE '%.txt');
--> statement-breakpoint
UPDATE `entry` SET
  `source` = json_object('attributes', json_array(), 'content', json_array(json_object('_key', 'text', '_type', 'code', 'code', `source`))),
  `draft` = CASE WHEN `draft` IS NULL THEN NULL ELSE json_object('attributes', json_array(), 'content', json_array(json_object('_key', 'text', '_type', 'code', 'code', `draft`))) END,
  `size` = length(CAST(`source` AS BLOB)),
  `path` = substr(`path`, 1, length(`path`) - 4),
  `indexed` = 0
WHERE `kind` = 'note' AND `path` LIKE '%.txt';
--> statement-breakpoint
UPDATE `setting` SET `value` = `value` + 1 WHERE `key` = 'revision';

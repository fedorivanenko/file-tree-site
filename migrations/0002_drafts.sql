ALTER TABLE `entry` ADD `draft` text;--> statement-breakpoint
ALTER TABLE `entry` ADD `draftBy` text;--> statement-breakpoint
ALTER TABLE `entry` ADD `draftAt` integer;--> statement-breakpoint
ALTER TABLE `entry` ADD `edits` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `revision` ADD `isDraft` integer DEFAULT false NOT NULL;
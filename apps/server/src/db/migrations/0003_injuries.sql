CREATE TABLE `player_injuries` (
	`player_id` integer NOT NULL,
	`matchday_id` integer NOT NULL,
	`type` text,
	`reason` text,
	`detected_at` integer NOT NULL,
	PRIMARY KEY(`player_id`, `matchday_id`),
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`matchday_id`) REFERENCES `matchdays`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `player_injuries_matchday_idx` ON `player_injuries` (`matchday_id`);--> statement-breakpoint
ALTER TABLE `matchdays` ADD `injuries_checked_at` integer;
CREATE TABLE `fixtures` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`api_id` integer NOT NULL,
	`matchday_id` integer NOT NULL,
	`home_club` text NOT NULL,
	`away_club` text NOT NULL,
	`home_team_api_id` integer NOT NULL,
	`away_team_api_id` integer NOT NULL,
	`kickoff` integer NOT NULL,
	`status` text NOT NULL,
	`home_goals` integer,
	`away_goals` integer,
	FOREIGN KEY (`matchday_id`) REFERENCES `matchdays`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fixtures_api_id_unique` ON `fixtures` (`api_id`);--> statement-breakpoint
CREATE INDEX `fixtures_matchday_idx` ON `fixtures` (`matchday_id`);--> statement-breakpoint
CREATE TABLE `league_members` (
	`league_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`team_name` text NOT NULL,
	`color` text NOT NULL,
	`formation` text DEFAULT '4-4-2' NOT NULL,
	`joined_at` integer NOT NULL,
	PRIMARY KEY(`league_id`, `user_id`),
	FOREIGN KEY (`league_id`) REFERENCES `leagues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `league_members_team_name_uq` ON `league_members` (`league_id`,`team_name`);--> statement-breakpoint
CREATE TABLE `leagues` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`invite_code` text NOT NULL,
	`admin_user_id` integer NOT NULL,
	`season` text NOT NULL,
	`max_managers` integer DEFAULT 5 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`admin_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "leagues_max_managers_range" CHECK("leagues"."max_managers" BETWEEN 2 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leagues_invite_code_unique` ON `leagues` (`invite_code`);--> statement-breakpoint
CREATE TABLE `lineup_players` (
	`lineup_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`role` text NOT NULL,
	`slot` integer NOT NULL,
	PRIMARY KEY(`lineup_id`, `player_id`),
	FOREIGN KEY (`lineup_id`) REFERENCES `lineups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "lineup_players_role_ck" CHECK("lineup_players"."role" IN ('starter','bench')),
	CONSTRAINT "lineup_players_slot_ck" CHECK(("lineup_players"."role" = 'starter' AND "lineup_players"."slot" BETWEEN 0 AND 10) OR ("lineup_players"."role" = 'bench' AND "lineup_players"."slot" BETWEEN 1 AND 4))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lineup_players_slot_uq` ON `lineup_players` (`lineup_id`,`role`,`slot`);--> statement-breakpoint
CREATE TABLE `lineups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`league_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`matchday_id` integer NOT NULL,
	`formation` text NOT NULL,
	`captain_player_id` integer NOT NULL,
	`vice_player_id` integer NOT NULL,
	`confirmed_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`matchday_id`) REFERENCES `matchdays`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`captain_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`vice_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`league_id`,`user_id`) REFERENCES `league_members`(`league_id`,`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "lineups_captain_ne_vice" CHECK("lineups"."captain_player_id" <> "lineups"."vice_player_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lineups_owner_matchday_uq` ON `lineups` (`league_id`,`user_id`,`matchday_id`);--> statement-breakpoint
CREATE TABLE `matchday_scores` (
	`league_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`matchday_id` integer NOT NULL,
	`points` integer NOT NULL,
	`breakdown` text NOT NULL,
	`computed_at` integer NOT NULL,
	PRIMARY KEY(`league_id`, `user_id`, `matchday_id`),
	FOREIGN KEY (`matchday_id`) REFERENCES `matchdays`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`league_id`,`user_id`) REFERENCES `league_members`(`league_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `matchday_scores_table_idx` ON `matchday_scores` (`league_id`,`matchday_id`,`points`);--> statement-breakpoint
CREATE TABLE `matchdays` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`season` text NOT NULL,
	`round` text NOT NULL,
	`sort_order` integer NOT NULL,
	`first_kickoff` integer NOT NULL,
	`lock_at` integer NOT NULL,
	`status` text DEFAULT 'upcoming' NOT NULL,
	CONSTRAINT "matchdays_status_ck" CHECK("matchdays"."status" IN ('upcoming','locked','live','finished'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `matchdays_season_round_uq` ON `matchdays` (`season`,`round`);--> statement-breakpoint
CREATE INDEX `matchdays_lock_idx` ON `matchdays` (`lock_at`);--> statement-breakpoint
CREATE TABLE `player_stats` (
	`player_id` integer NOT NULL,
	`fixture_id` integer NOT NULL,
	`minutes` integer DEFAULT 0 NOT NULL,
	`goals` integer DEFAULT 0 NOT NULL,
	`assists` integer DEFAULT 0 NOT NULL,
	`clean_sheet` integer DEFAULT false NOT NULL,
	`saves` integer DEFAULT 0 NOT NULL,
	`penalties_saved` integer DEFAULT 0 NOT NULL,
	`penalties_missed` integer DEFAULT 0 NOT NULL,
	`yellow_cards` integer DEFAULT 0 NOT NULL,
	`red_cards` integer DEFAULT 0 NOT NULL,
	`own_goals` integer DEFAULT 0 NOT NULL,
	`goals_conceded` integer DEFAULT 0 NOT NULL,
	`override_points` integer,
	`override_by_user_id` integer,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`player_id`, `fixture_id`),
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fixture_id`) REFERENCES `fixtures`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`override_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `player_stats_fixture_idx` ON `player_stats` (`fixture_id`);--> statement-breakpoint
CREATE TABLE `players` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`api_id` integer NOT NULL,
	`name` text NOT NULL,
	`club` text NOT NULL,
	`position` text NOT NULL,
	`photo_url` text,
	`active` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "players_position_ck" CHECK("players"."position" IN ('GK','DEF','MID','FWD'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `players_api_id_unique` ON `players` (`api_id`);--> statement-breakpoint
CREATE INDEX `players_position_idx` ON `players` (`position`);--> statement-breakpoint
CREATE INDEX `players_club_idx` ON `players` (`club`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `squad_players` (
	`league_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`acquired_via` text NOT NULL,
	`acquired_at` integer NOT NULL,
	PRIMARY KEY(`league_id`, `player_id`),
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`league_id`,`user_id`) REFERENCES `league_members`(`league_id`,`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `squad_players_owner_idx` ON `squad_players` (`league_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `trade_offer_items` (
	`offer_id` integer NOT NULL,
	`player_id` integer NOT NULL,
	`giver_user_id` integer NOT NULL,
	PRIMARY KEY(`offer_id`, `player_id`),
	FOREIGN KEY (`offer_id`) REFERENCES `trade_offers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`giver_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `trade_offers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`league_id` integer NOT NULL,
	`matchday_id` integer NOT NULL,
	`from_user_id` integer NOT NULL,
	`to_user_id` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`message` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`league_id`) REFERENCES `leagues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`matchday_id`) REFERENCES `matchdays`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "trade_offers_not_self" CHECK("trade_offers"."from_user_id" <> "trade_offers"."to_user_id"),
	CONSTRAINT "trade_offers_status_ck" CHECK("trade_offers"."status" IN ('pending','accepted','rejected','cancelled','expired','stale'))
);
--> statement-breakpoint
CREATE INDEX `trade_offers_inbox_idx` ON `trade_offers` (`league_id`,`to_user_id`,`status`);--> statement-breakpoint
CREATE INDEX `trade_offers_outbox_idx` ON `trade_offers` (`league_id`,`from_user_id`,`status`);--> statement-breakpoint
CREATE TABLE `transfers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`league_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`matchday_id` integer NOT NULL,
	`out_player_id` integer NOT NULL,
	`in_player_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`matchday_id`) REFERENCES `matchdays`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`out_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`in_player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`league_id`,`user_id`) REFERENCES `league_members`(`league_id`,`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "transfers_in_ne_out" CHECK("transfers"."in_player_id" <> "transfers"."out_player_id")
);
--> statement-breakpoint
CREATE INDEX `transfers_owner_matchday_idx` ON `transfers` (`league_id`,`user_id`,`matchday_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);
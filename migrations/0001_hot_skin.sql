CREATE TABLE `analytics_events` (
	`id` char(36) NOT NULL,
	`name` varchar(60) NOT NULL,
	`user_id` char(36),
	`resource_id` char(36),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `analytics_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `community_members` MODIFY COLUMN `status` enum('invited','pending','accepted','rejected','left','removed') NOT NULL DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE `media_assets` ADD `data` mediumblob NOT NULL;--> statement-breakpoint
ALTER TABLE `rides` ADD `area` varchar(80) NOT NULL;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `show_history` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `muted_notifications` json;--> statement-breakpoint
CREATE INDEX `analytics_events_name_idx` ON `analytics_events` (`name`,`created_at`);
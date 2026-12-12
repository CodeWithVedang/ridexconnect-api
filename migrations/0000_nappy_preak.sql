CREATE TABLE `audit_logs` (
	`id` char(36) NOT NULL,
	`actor_user_id` char(36),
	`action` varchar(80) NOT NULL,
	`resource_type` varchar(40) NOT NULL,
	`resource_id` char(36),
	`metadata` json,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `auth_otps` (
	`id` char(36) NOT NULL,
	`email` varchar(254) NOT NULL,
	`otp_hash` char(64) NOT NULL,
	`purpose` enum('sign_in') NOT NULL DEFAULT 'sign_in',
	`expires_at` datetime(3) NOT NULL,
	`consumed_at` datetime(3),
	`attempt_count` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `auth_otps_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `communities` (
	`id` char(36) NOT NULL,
	`owner_user_id` char(36) NOT NULL,
	`name` varchar(80) NOT NULL,
	`slug` varchar(80) NOT NULL,
	`description` text,
	`cover_asset_id` char(36),
	`home_region` varchar(80),
	`ride_types` json,
	`visibility` enum('public','private') NOT NULL DEFAULT 'public',
	`status` enum('active','restricted','deleted') NOT NULL DEFAULT 'active',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `communities_id` PRIMARY KEY(`id`),
	CONSTRAINT `communities_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `community_members` (
	`id` char(36) NOT NULL,
	`community_id` char(36) NOT NULL,
	`user_id` char(36) NOT NULL,
	`role` enum('owner','admin','member') NOT NULL DEFAULT 'member',
	`status` enum('pending','accepted','rejected','left','removed') NOT NULL DEFAULT 'pending',
	`joined_at` datetime(3),
	CONSTRAINT `community_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `community_members_unique` UNIQUE(`community_id`,`user_id`)
);
--> statement-breakpoint
CREATE TABLE `media_assets` (
	`id` char(36) NOT NULL,
	`owner_user_id` char(36) NOT NULL,
	`storage_key` varchar(512) NOT NULL,
	`mime_type` varchar(100) NOT NULL,
	`size_bytes` int NOT NULL,
	`width` int,
	`height` int,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`deleted_at` datetime(3),
	CONSTRAINT `media_assets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` char(36) NOT NULL,
	`recipient_user_id` char(36) NOT NULL,
	`type` varchar(60) NOT NULL,
	`resource_type` varchar(40) NOT NULL,
	`resource_id` char(36) NOT NULL,
	`payload` json,
	`read_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` char(36) NOT NULL,
	`reporter_user_id` char(36) NOT NULL,
	`target_type` enum('user','ride','community','announcement') NOT NULL,
	`target_id` char(36) NOT NULL,
	`category` varchar(40) NOT NULL,
	`description` text NOT NULL,
	`status` enum('open','reviewing','resolved','dismissed') NOT NULL DEFAULT 'open',
	`assigned_admin_user_id` char(36),
	`resolution_note` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`resolved_at` datetime(3),
	CONSTRAINT `reports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ride_announcements` (
	`id` char(36) NOT NULL,
	`ride_id` char(36) NOT NULL,
	`author_user_id` char(36) NOT NULL,
	`body` text NOT NULL,
	`link_url` varchar(500),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`deleted_at` datetime(3),
	CONSTRAINT `ride_announcements_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ride_invitations` (
	`id` char(36) NOT NULL,
	`ride_id` char(36) NOT NULL,
	`invited_by_user_id` char(36) NOT NULL,
	`invited_user_id` char(36),
	`invite_token_hash` char(64),
	`status` enum('pending','accepted','declined','revoked') NOT NULL DEFAULT 'pending',
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `ride_invitations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ride_members` (
	`id` char(36) NOT NULL,
	`ride_id` char(36) NOT NULL,
	`user_id` char(36) NOT NULL,
	`role` enum('organiser','rider') NOT NULL DEFAULT 'rider',
	`status` enum('pending','accepted','rejected','withdrawn','left','removed','attended','no_show') NOT NULL DEFAULT 'pending',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`decided_at` datetime(3),
	`decided_by_user_id` char(36),
	`joined_at` datetime(3),
	`left_at` datetime(3),
	CONSTRAINT `ride_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `ride_members_unique` UNIQUE(`ride_id`,`user_id`)
);
--> statement-breakpoint
CREATE TABLE `rides` (
	`id` char(36) NOT NULL,
	`organiser_user_id` char(36) NOT NULL,
	`community_id` char(36),
	`title` varchar(120) NOT NULL,
	`description` text NOT NULL,
	`ride_type` varchar(40) NOT NULL,
	`status` enum('draft','published','in_progress','completed','cancelled') NOT NULL DEFAULT 'draft',
	`visibility` enum('public','unlisted','community','private') NOT NULL DEFAULT 'private',
	`join_policy` enum('instant','approval') NOT NULL DEFAULT 'approval',
	`starts_at` datetime(3) NOT NULL,
	`ends_at` datetime(3),
	`timezone` varchar(64) NOT NULL,
	`capacity` int,
	`meeting_point_name` varchar(160) NOT NULL,
	`meeting_point_lat` double,
	`meeting_point_lng` double,
	`meeting_point_instructions` text,
	`destination_name` varchar(160),
	`destination_lat` double,
	`destination_lng` double,
	`route_geometry` json,
	`route_distance_m` int,
	`estimated_duration_s` int,
	`cover_asset_id` char(36),
	`requirements` text,
	`location_sharing_enabled` boolean NOT NULL DEFAULT false,
	`published_at` datetime(3),
	`cancelled_at` datetime(3),
	`completed_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `rides_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` char(36) NOT NULL,
	`user_id` char(36) NOT NULL,
	`session_token_hash` char(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`revoked_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`last_seen_at` datetime(3),
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `sessions_session_token_hash_unique` UNIQUE(`session_token_hash`)
);
--> statement-breakpoint
CREATE TABLE `user_profiles` (
	`user_id` char(36) NOT NULL,
	`username` varchar(30) NOT NULL,
	`display_name` varchar(60) NOT NULL,
	`bio` varchar(300),
	`avatar_asset_id` char(36),
	`home_city` varchar(80) NOT NULL,
	`home_region` varchar(80),
	`country_code` char(2),
	`preferred_ride_types` json NOT NULL,
	`profile_visibility` enum('public','private') NOT NULL DEFAULT 'private',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `user_profiles_user_id` PRIMARY KEY(`user_id`),
	CONSTRAINT `user_profiles_username_unique` UNIQUE(`username`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` char(36) NOT NULL,
	`email` varchar(254) NOT NULL,
	`email_verified_at` datetime(3),
	`status` enum('active','restricted','deleted') NOT NULL DEFAULT 'active',
	`is_admin` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_actor_user_id_users_id_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `communities` ADD CONSTRAINT `communities_owner_user_id_users_id_fk` FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `communities` ADD CONSTRAINT `communities_cover_asset_id_media_assets_id_fk` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `community_members` ADD CONSTRAINT `community_members_community_id_communities_id_fk` FOREIGN KEY (`community_id`) REFERENCES `communities`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `community_members` ADD CONSTRAINT `community_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `media_assets` ADD CONSTRAINT `media_assets_owner_user_id_users_id_fk` FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_recipient_user_id_users_id_fk` FOREIGN KEY (`recipient_user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reports` ADD CONSTRAINT `reports_reporter_user_id_users_id_fk` FOREIGN KEY (`reporter_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reports` ADD CONSTRAINT `reports_assigned_admin_user_id_users_id_fk` FOREIGN KEY (`assigned_admin_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_announcements` ADD CONSTRAINT `ride_announcements_ride_id_rides_id_fk` FOREIGN KEY (`ride_id`) REFERENCES `rides`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_announcements` ADD CONSTRAINT `ride_announcements_author_user_id_users_id_fk` FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_invitations` ADD CONSTRAINT `ride_invitations_ride_id_rides_id_fk` FOREIGN KEY (`ride_id`) REFERENCES `rides`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_invitations` ADD CONSTRAINT `ride_invitations_invited_by_user_id_users_id_fk` FOREIGN KEY (`invited_by_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_invitations` ADD CONSTRAINT `ride_invitations_invited_user_id_users_id_fk` FOREIGN KEY (`invited_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_members` ADD CONSTRAINT `ride_members_ride_id_rides_id_fk` FOREIGN KEY (`ride_id`) REFERENCES `rides`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_members` ADD CONSTRAINT `ride_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ride_members` ADD CONSTRAINT `ride_members_decided_by_user_id_users_id_fk` FOREIGN KEY (`decided_by_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rides` ADD CONSTRAINT `rides_organiser_user_id_users_id_fk` FOREIGN KEY (`organiser_user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rides` ADD CONSTRAINT `rides_community_id_communities_id_fk` FOREIGN KEY (`community_id`) REFERENCES `communities`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `rides` ADD CONSTRAINT `rides_cover_asset_id_media_assets_id_fk` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD CONSTRAINT `user_profiles_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD CONSTRAINT `user_profiles_avatar_asset_id_media_assets_id_fk` FOREIGN KEY (`avatar_asset_id`) REFERENCES `media_assets`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `auth_otps_email_created_idx` ON `auth_otps` (`email`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_recipient_idx` ON `notifications` (`recipient_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `rides_discovery_idx` ON `rides` (`visibility`,`status`,`starts_at`);
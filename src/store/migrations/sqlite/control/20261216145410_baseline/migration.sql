CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY,
	`hash` text NOT NULL CONSTRAINT `api_tokens_hash` UNIQUE,
	`tenant` text NOT NULL,
	`user_id` text,
	`name` text NOT NULL,
	`scopes` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`last_used` integer,
	`expires_at` integer,
	`revoked_at` integer,
	CONSTRAINT `fk_api_tokens_tenant_tenants_id_fk` FOREIGN KEY (`tenant`) REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_api_tokens_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`at` integer NOT NULL,
	`tenant` text,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`target` text,
	`detail` text,
	`ip` text
);
--> statement-breakpoint
CREATE TABLE `chat_links` (
	`hash` text PRIMARY KEY,
	`tenant` text NOT NULL,
	`provider` text NOT NULL,
	`subject` text NOT NULL,
	`display` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`user_id` text,
	CONSTRAINT `fk_chat_links_tenant_tenants_id_fk` FOREIGN KEY (`tenant`) REFERENCES `tenants`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `identities` (
	`provider` text NOT NULL,
	`subject` text NOT NULL,
	`user_id` text NOT NULL,
	`email` text,
	`login` text,
	`created_at` integer NOT NULL,
	`last_used` integer,
	`data` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `identities_pk` PRIMARY KEY(`provider`, `subject`),
	CONSTRAINT `fk_identities_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `instance_secrets` (
	`name` text PRIMARY KEY,
	`sealed` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invites` (
	`hash` text PRIMARY KEY,
	`tenant` text NOT NULL,
	`email` text,
	`role` text NOT NULL,
	`teams` text DEFAULT '[]' NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`max_uses` integer DEFAULT 1 NOT NULL,
	`uses` integer DEFAULT 0 NOT NULL,
	`revoked_at` integer,
	CONSTRAINT `fk_invites_tenant_tenants_id_fk` FOREIGN KEY (`tenant`) REFERENCES `tenants`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `memberships` (
	`tenant` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	`invited_by` text,
	`data` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `memberships_pk` PRIMARY KEY(`tenant`, `user_id`),
	CONSTRAINT `fk_memberships_tenant_tenants_id_fk` FOREIGN KEY (`tenant`) REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_memberships_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `oauth_clients` (
	`id` text PRIMARY KEY,
	`data` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_grants` (
	`hash` text PRIMARY KEY,
	`kind` text NOT NULL,
	`client_id` text NOT NULL,
	`tenant` text NOT NULL,
	`user_id` text NOT NULL,
	`scopes` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`data` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `org_settings` (
	`tenant` text PRIMARY KEY,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_org_settings_tenant_tenants_id_fk` FOREIGN KEY (`tenant`) REFERENCES `tenants`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `policies` (
	`layer` text NOT NULL,
	`scope` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`locked` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text,
	CONSTRAINT `policies_pk` PRIMARY KEY(`layer`, `scope`, `key`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`hash` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ip` text,
	`user_agent` text,
	`method` text,
	`data` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `fk_sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `signin_codes` (
	`hash` text PRIMARY KEY,
	`email` text COLLATE NOCASE NOT NULL,
	`purpose` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`data` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `team_members` (
	`team_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	CONSTRAINT `team_members_pk` PRIMARY KEY(`team_id`, `user_id`),
	CONSTRAINT `fk_team_members_team_id_teams_id_fk` FOREIGN KEY (`team_id`) REFERENCES `teams`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_team_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `teams` (
	`id` text PRIMARY KEY,
	`tenant` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `fk_teams_tenant_tenants_id_fk` FOREIGN KEY (`tenant`) REFERENCES `tenants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `teams_tenant_name` UNIQUE(`tenant`,`name`)
);
--> statement-breakpoint
CREATE TABLE `tenants` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`wrapped_key` text NOT NULL,
	`host_credentials` integer DEFAULT 0 NOT NULL,
	`position` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY,
	`email` text COLLATE NOCASE NOT NULL CONSTRAINT `users_email` UNIQUE,
	`name` text DEFAULT '' NOT NULL,
	`avatar` text,
	`instance_admin` integer DEFAULT 0 NOT NULL,
	`disabled` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen` integer,
	`data` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_at` ON `audit` ("at" desc);--> statement-breakpoint
CREATE INDEX `identities_user` ON `identities` (`user_id`);--> statement-breakpoint
CREATE INDEX `memberships_user` ON `memberships` (`user_id`);--> statement-breakpoint
CREATE INDEX `oauth_grants_user` ON `oauth_grants` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_user` ON `sessions` (`user_id`);
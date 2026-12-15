CREATE TABLE `pr_dismissed` (
	`key` text PRIMARY KEY,
	`at` integer NOT NULL,
	`dismissed_by` text
);
--> statement-breakpoint
CREATE TABLE `pr_group_members` (
	`group_id` text NOT NULL,
	`ref` text NOT NULL,
	`ref_key` text NOT NULL,
	`repo_key` text NOT NULL,
	`added_at` integer NOT NULL,
	CONSTRAINT `pr_group_members_pk` PRIMARY KEY(`group_id`, `ref_key`),
	CONSTRAINT `fk_pr_group_members_group_id_pr_groups_id_fk` FOREIGN KEY (`group_id`) REFERENCES `pr_groups`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `pr_groups` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`archived` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text,
	`data` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pr_repos` (
	`key` text PRIMARY KEY,
	`added_at` integer NOT NULL,
	`added_by` text
);
--> statement-breakpoint
CREATE INDEX `pr_group_members_ref` ON `pr_group_members` (`ref_key`);
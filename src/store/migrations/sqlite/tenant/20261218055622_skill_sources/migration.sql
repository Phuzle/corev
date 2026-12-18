CREATE TABLE `skill_files` (
	`skill` text NOT NULL,
	`path` text NOT NULL,
	`text` text NOT NULL,
	CONSTRAINT `skill_files_pk` PRIMARY KEY(`skill`, `path`)
);
--> statement-breakpoint
CREATE TABLE `skill_installs` (
	`ref` text PRIMARY KEY,
	`source_id` text,
	`kind` text NOT NULL,
	`path` text,
	`pin` text NOT NULL,
	`checksum` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`licence` text,
	`author` text,
	`approved_pin` text,
	`review` text,
	`installed_at` integer NOT NULL,
	`installed_by` text
);
--> statement-breakpoint
CREATE TABLE `skill_sources` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL UNIQUE,
	`type` text NOT NULL,
	`url` text NOT NULL,
	`ref` text,
	`subfolder` text,
	`auth` text DEFAULT 'none' NOT NULL,
	`auth_user` text,
	`ca` text,
	`host_key` text,
	`approved` integer DEFAULT 0 NOT NULL,
	`pin` text,
	`ref_kind` text,
	`checked_at` integer,
	`check_error` text,
	`created_at` integer NOT NULL,
	`created_by` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `skill_updates` (
	`ref` text PRIMARY KEY,
	`pin` text NOT NULL,
	`checksum` text NOT NULL,
	`version` integer NOT NULL,
	`text` text NOT NULL,
	`files` text NOT NULL,
	`moved` text,
	`review` text,
	`found_at` integer NOT NULL
);

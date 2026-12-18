CREATE TABLE `skill_state` (
	`ref` text PRIMARY KEY,
	`source` text NOT NULL,
	`installed` integer DEFAULT 1 NOT NULL,
	`enabled` integer,
	`pinned_version` integer,
	`forked` integer DEFAULT 0 NOT NULL,
	`allow_revoked` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text
);

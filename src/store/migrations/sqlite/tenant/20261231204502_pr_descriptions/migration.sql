CREATE TABLE `pr_descriptions` (
	`ref` text PRIMARY KEY,
	`repo` text NOT NULL,
	`state` text NOT NULL,
	`spent_usd` real DEFAULT 0 NOT NULL,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pr_descriptions_repo` ON `pr_descriptions` (`repo`);--> statement-breakpoint
CREATE INDEX `pr_descriptions_at` ON `pr_descriptions` (`updated_at`);
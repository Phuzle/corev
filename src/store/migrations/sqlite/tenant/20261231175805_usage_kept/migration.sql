CREATE TABLE `usage_kept` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`review` text NOT NULL,
	`member` text,
	`created` integer,
	`at` integer NOT NULL,
	`last` integer NOT NULL,
	`model` text NOT NULL,
	`agent` text NOT NULL,
	`repo` text NOT NULL,
	`runs` integer NOT NULL,
	`failed` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cache_read_tokens` integer NOT NULL,
	`cache_write_tokens` integer NOT NULL,
	`ms` integer NOT NULL,
	`findings` integer NOT NULL,
	`kept` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `usage_kept_at` ON `usage_kept` (`at`);
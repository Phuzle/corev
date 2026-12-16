CREATE TABLE `agent_groups` (
	`id` text PRIMARY KEY,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agent_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`review_id` text NOT NULL,
	`at` integer NOT NULL,
	`node` text NOT NULL,
	`agent` text NOT NULL,
	`agent_version` integer NOT NULL,
	`task` text NOT NULL,
	`state` text NOT NULL,
	`model` text NOT NULL,
	`effort` text NOT NULL,
	`repo` text NOT NULL,
	`languages` text NOT NULL,
	`files` integer NOT NULL,
	`changed_lines` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cache_read_tokens` integer NOT NULL,
	`cache_write_tokens` integer NOT NULL,
	`ms` integer NOT NULL,
	`tool_calls` integer NOT NULL,
	`findings` integer NOT NULL,
	`kept` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agents` (
	`id` text PRIMARY KEY,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `alert_channels` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`config` text NOT NULL,
	`scope_team` text,
	`scope_member` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "alert_channels_type" CHECK("type" IN ('email','webhook','slack','teams','discord','googlechat','mattermost'))
);
--> statement-breakpoint
CREATE TABLE `alert_deliveries` (
	`id` text PRIMARY KEY,
	`event_id` text NOT NULL,
	`event_type` text NOT NULL,
	`severity` text NOT NULL,
	`channel_id` text NOT NULL,
	`channel_type` text NOT NULL,
	`rendered` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_at` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "alert_deliveries_status" CHECK("status" IN ('pending','sent','failed'))
);
--> statement-breakpoint
CREATE TABLE `alert_delivery_log` (
	`id` text PRIMARY KEY,
	`delivery_id` text NOT NULL,
	`event_type` text NOT NULL,
	`channel_id` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer NOT NULL,
	`last_error` text,
	`response` text,
	`at` text NOT NULL,
	CONSTRAINT "alert_delivery_log_status" CHECK("status" IN ('sent','failed','retrying'))
);
--> statement-breakpoint
CREATE TABLE `alert_subscriptions` (
	`id` text PRIMARY KEY,
	`channel_id` text NOT NULL,
	`events` text NOT NULL,
	`filters` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`locked` integer DEFAULT 0 NOT NULL,
	`scope_team` text,
	`scope_member` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_alert_subscriptions_channel_id_alert_channels_id_fk` FOREIGN KEY (`channel_id`) REFERENCES `alert_channels`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`at` integer NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`target` text,
	`detail` text,
	`ip` text
);
--> statement-breakpoint
CREATE TABLE `chat_threads` (
	`integration` text NOT NULL,
	`conversation` text NOT NULL,
	`thread` text NOT NULL,
	`review_id` text,
	`message` text,
	`user` text,
	`created_at` integer NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `chat_threads_pk` PRIMARY KEY(`integration`, `conversation`, `thread`)
);
--> statement-breakpoint
CREATE TABLE `ci_history` (
	`repo` text NOT NULL,
	`check_name` text NOT NULL,
	`sha` text NOT NULL,
	`branch` text,
	`ref` text,
	`state` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `ci_history_pk` PRIMARY KEY(`repo`, `check_name`, `sha`)
);
--> statement-breakpoint
CREATE TABLE `connectors` (
	`id` text PRIMARY KEY,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `host_accounts` (
	`id` text PRIMARY KEY,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `integrations` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `issue_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`review_id` text NOT NULL,
	`finding_id` text NOT NULL,
	`integration` text NOT NULL,
	`key` text NOT NULL,
	`url` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`data` text DEFAULT '{}' NOT NULL,
	CONSTRAINT `issue_links_finding` UNIQUE(`review_id`,`finding_id`,`integration`)
);
--> statement-breakpoint
CREATE TABLE `kv` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mcp_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`at` integer NOT NULL,
	`actor` text NOT NULL,
	`client` text,
	`tool` text NOT NULL,
	`ok` integer NOT NULL,
	`ms` integer NOT NULL,
	`detail` text
);
--> statement-breakpoint
CREATE TABLE `memory_entries` (
	`id` text PRIMARY KEY,
	`tab` text NOT NULL,
	`scope` text NOT NULL,
	`body` text NOT NULL,
	`bytes` integer NOT NULL,
	`paths` text NOT NULL,
	`languages` text NOT NULL,
	`tags` text NOT NULL,
	`author` text,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_used` integer,
	`use_count` integer DEFAULT 0 NOT NULL,
	`review_by` integer,
	CONSTRAINT `fk_memory_entries_tab_memory_tabs_id_fk` FOREIGN KEY (`tab`) REFERENCES `memory_tabs`(`id`)
);
--> statement-breakpoint
CREATE TABLE `memory_proposals` (
	`id` text PRIMARY KEY,
	`scope` text NOT NULL,
	`tab_name` text NOT NULL,
	`body` text NOT NULL,
	`paths` text NOT NULL,
	`languages` text NOT NULL,
	`tags` text NOT NULL,
	`source` text NOT NULL,
	`evidence` text NOT NULL,
	`proposer` text NOT NULL,
	`proposal_key` text,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	`decided_by` text,
	`entry` text
);
--> statement-breakpoint
CREATE TABLE `memory_tabs` (
	`id` text PRIMARY KEY,
	`scope` text NOT NULL,
	`name` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `memory_tabs_scope_name` UNIQUE(`scope`,`name`)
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
CREATE TABLE `poll_state` (
	`repo` text PRIMARY KEY,
	`etag` text,
	`data` text NOT NULL,
	`polled_at` integer NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE `reviews` (
	`id` text PRIMARY KEY,
	`created_at` integer NOT NULL,
	`state` text NOT NULL,
	`title` text NOT NULL,
	`data` text NOT NULL,
	`thread` text
);
--> statement-breakpoint
CREATE TABLE `secrets` (
	`name` text PRIMARY KEY,
	`sealed` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `skills` (
	`name` text PRIMARY KEY,
	`text` text NOT NULL,
	`origin` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text
);
--> statement-breakpoint
CREATE TABLE `trigger_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`at` integer NOT NULL,
	`repo` text NOT NULL,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`ref` text,
	`actor` text,
	`outcome` text NOT NULL,
	`review_id` text,
	`detail` text
);
--> statement-breakpoint
CREATE TABLE `triggers` (
	`repo` text PRIMARY KEY,
	`data` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `webhook_seen` (
	`id` text PRIMARY KEY,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `agent_runs_agent` ON `agent_runs` (`agent`,"at" desc);--> statement-breakpoint
CREATE INDEX `agent_runs_review` ON `agent_runs` (`review_id`);--> statement-breakpoint
CREATE INDEX `alert_deliveries_due` ON `alert_deliveries` (`status`,`next_at`);--> statement-breakpoint
CREATE INDEX `alert_deliveries_event` ON `alert_deliveries` (`event_id`);--> statement-breakpoint
CREATE INDEX `alert_delivery_log_at` ON `alert_delivery_log` (`at`);--> statement-breakpoint
CREATE INDEX `alert_delivery_log_channel` ON `alert_delivery_log` (`channel_id`,`at`);--> statement-breakpoint
CREATE INDEX `alert_delivery_log_delivery` ON `alert_delivery_log` (`delivery_id`);--> statement-breakpoint
CREATE INDEX `alert_subscriptions_channel` ON `alert_subscriptions` (`channel_id`);--> statement-breakpoint
CREATE INDEX `audit_at` ON `audit` ("at" desc);--> statement-breakpoint
CREATE INDEX `chat_threads_review` ON `chat_threads` (`review_id`);--> statement-breakpoint
CREATE INDEX `ci_history_name` ON `ci_history` (`repo`,`check_name`,"at" desc);--> statement-breakpoint
CREATE INDEX `issue_links_review` ON `issue_links` (`review_id`);--> statement-breakpoint
CREATE INDEX `mcp_calls_at` ON `mcp_calls` ("at" desc);--> statement-breakpoint
CREATE INDEX `memory_entries_scope` ON `memory_entries` (`scope`);--> statement-breakpoint
CREATE INDEX `memory_entries_tab` ON `memory_entries` (`tab`);--> statement-breakpoint
CREATE INDEX `memory_proposals_scope` ON `memory_proposals` (`scope`,`state`);--> statement-breakpoint
CREATE INDEX `memory_proposals_key` ON `memory_proposals` (`scope`,`proposal_key`);--> statement-breakpoint
CREATE INDEX `pr_group_members_ref` ON `pr_group_members` (`ref_key`);--> statement-breakpoint
CREATE INDEX `reviews_created` ON `reviews` ("created_at" desc);--> statement-breakpoint
CREATE INDEX `reviews_thread` ON `reviews` (`thread`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `trigger_events_at` ON `trigger_events` ("at" desc);
CREATE TABLE `review_queue` (
	`review_id` text PRIMARY KEY,
	`refs` text NOT NULL,
	`who` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);

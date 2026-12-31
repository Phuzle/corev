CREATE TABLE "review_queue" (
	"review_id" text PRIMARY KEY,
	"refs" text NOT NULL,
	"who" text,
	"attempts" bigint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);

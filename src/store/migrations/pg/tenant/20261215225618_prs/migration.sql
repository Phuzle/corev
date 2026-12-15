CREATE TABLE "pr_dismissed" (
	"key" text PRIMARY KEY,
	"at" bigint NOT NULL,
	"dismissed_by" text
);
--> statement-breakpoint
CREATE TABLE "pr_group_members" (
	"group_id" text,
	"ref" text NOT NULL,
	"ref_key" text,
	"repo_key" text NOT NULL,
	"added_at" bigint NOT NULL,
	CONSTRAINT "pr_group_members_pkey" PRIMARY KEY("group_id","ref_key")
);
--> statement-breakpoint
CREATE TABLE "pr_groups" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"archived" bigint DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"created_by" text,
	"data" text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pr_repos" (
	"key" text PRIMARY KEY,
	"added_at" bigint NOT NULL,
	"added_by" text
);
--> statement-breakpoint
CREATE INDEX "pr_group_members_ref" ON "pr_group_members" ("ref_key");--> statement-breakpoint
ALTER TABLE "pr_group_members" ADD CONSTRAINT "pr_group_members_group_id_pr_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "pr_groups"("id") ON DELETE CASCADE;
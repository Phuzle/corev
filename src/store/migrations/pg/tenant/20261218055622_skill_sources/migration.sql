CREATE TABLE "skill_files" (
	"skill" text,
	"path" text,
	"text" text NOT NULL,
	CONSTRAINT "skill_files_pkey" PRIMARY KEY("skill","path")
);
--> statement-breakpoint
CREATE TABLE "skill_installs" (
	"ref" text PRIMARY KEY,
	"source_id" text,
	"kind" text NOT NULL,
	"path" text,
	"pin" text NOT NULL,
	"checksum" text NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"licence" text,
	"author" text,
	"approved_pin" text,
	"review" text,
	"installed_at" bigint NOT NULL,
	"installed_by" text
);
--> statement-breakpoint
CREATE TABLE "skill_sources" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL UNIQUE,
	"type" text NOT NULL,
	"url" text NOT NULL,
	"ref" text,
	"subfolder" text,
	"auth" text DEFAULT 'none' NOT NULL,
	"auth_user" text,
	"ca" text,
	"host_key" text,
	"approved" bigint DEFAULT 0 NOT NULL,
	"pin" text,
	"ref_kind" text,
	"checked_at" bigint,
	"check_error" text,
	"created_at" bigint NOT NULL,
	"created_by" text,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_updates" (
	"ref" text PRIMARY KEY,
	"pin" text NOT NULL,
	"checksum" text NOT NULL,
	"version" bigint NOT NULL,
	"text" text NOT NULL,
	"files" text NOT NULL,
	"moved" text,
	"review" text,
	"found_at" bigint NOT NULL
);

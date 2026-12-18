CREATE TABLE "skill_state" (
	"ref" text PRIMARY KEY,
	"source" text NOT NULL,
	"installed" bigint DEFAULT 1 NOT NULL,
	"enabled" bigint,
	"pinned_version" bigint,
	"forked" bigint DEFAULT 0 NOT NULL,
	"allow_revoked" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL,
	"updated_by" text
);

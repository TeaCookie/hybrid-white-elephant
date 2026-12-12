ALTER TABLE "games" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "stub_name" text;
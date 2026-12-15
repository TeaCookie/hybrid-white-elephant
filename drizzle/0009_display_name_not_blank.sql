-- A blank name is treated as no name, so its owner is asked for one. Nothing is made up for them.
UPDATE "members" SET "display_name" = NULL, "display_name_key" = NULL WHERE "display_name" !~ '[^[:space:]]';--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_display_name_not_blank" CHECK ("members"."display_name" is null or "members"."display_name" ~ '[^[:space:]]');
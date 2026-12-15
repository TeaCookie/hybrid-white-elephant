ALTER TABLE "members" DROP COLUMN "plays";--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_name_and_key_together" CHECK (("members"."display_name" is null) = ("members"."display_name_key" is null));--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_host_is_named" CHECK ("members"."host_id" is null or "members"."display_name" is not null);--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_name_not_blank" CHECK ("members"."display_name" is null or btrim("members"."display_name") <> '');
ALTER TABLE "games" ADD CONSTRAINT "games_id_host_id" UNIQUE("id", "host_id");
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "host_id" uuid;
--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_game_host_fk" FOREIGN KEY ("game_id", "host_id") REFERENCES "public"."games"("id", "host_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "members_game_host" ON "members" USING btree ("game_id") WHERE "members"."host_id" is not null;

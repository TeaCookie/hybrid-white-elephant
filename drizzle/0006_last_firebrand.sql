ALTER TABLE "email_sends" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "email_flags" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "email_sends_sent" ON "email_sends" USING btree ("sent_at");--> statement-breakpoint
ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_game_dedupe" UNIQUE("game_id","dedupe_key");
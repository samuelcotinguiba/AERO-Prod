ALTER TABLE "resources" ADD COLUMN "last_check_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "resources_kind_index" ON "resources" USING btree ("kind");
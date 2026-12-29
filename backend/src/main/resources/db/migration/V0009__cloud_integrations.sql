ALTER TABLE "integrations" ADD COLUMN "site_id" uuid;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "meta" jsonb;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "metrics_cursor" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "integrations_organization_id_index" ON "integrations" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "integrations_site_id_index" ON "integrations" USING btree ("site_id");
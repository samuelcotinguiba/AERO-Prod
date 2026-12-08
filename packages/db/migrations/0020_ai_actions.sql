ALTER TYPE "public"."action_status" ADD VALUE 'expired';--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "incident_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "diagnosis_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "resource_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "site_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "proposed_by" text;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_diagnosis_id_ai_diagnoses_id_fk" FOREIGN KEY ("diagnosis_id") REFERENCES "public"."ai_diagnoses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_proposed_by_user_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_actions_incident_id_created_at_index" ON "ai_actions" USING btree ("incident_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_actions_approved" ON "ai_actions" USING btree ("created_at") WHERE status = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "ai_actions_live" ON "ai_actions" USING btree ("incident_id","action_id","resource_id") WHERE status in ('proposed', 'approved', 'running');
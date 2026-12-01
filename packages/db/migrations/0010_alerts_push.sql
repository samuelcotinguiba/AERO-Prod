CREATE TABLE "alert_state" (
	"rule_id" uuid NOT NULL,
	"resource_id" uuid NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"incident_id" uuid,
	"fired" boolean DEFAULT false NOT NULL,
	CONSTRAINT "alert_state_rule_id_resource_id_pk" PRIMARY KEY("rule_id","resource_id")
);
--> statement-breakpoint
ALTER TABLE "alert_rules" ADD COLUMN "site_id" uuid;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD COLUMN "key" text;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "site_id" uuid;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "detail" text;--> statement-breakpoint
ALTER TABLE "alert_state" ADD CONSTRAINT "alert_state_rule_id_alert_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."alert_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_state" ADD CONSTRAINT "alert_state_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_state" ADD CONSTRAINT "alert_state_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alert_rules_site_id_key_index" ON "alert_rules" USING btree ("site_id","key");--> statement-breakpoint
CREATE INDEX "incidents_site_id_opened_at_index" ON "incidents" USING btree ("site_id","opened_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_live_fingerprint" ON "incidents" USING btree ("fingerprint") WHERE status <> 'resolved';
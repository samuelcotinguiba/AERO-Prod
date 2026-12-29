CREATE TABLE "metrics_hourly" (
	"bucket" timestamp with time zone NOT NULL,
	"resource_id" uuid NOT NULL,
	"name" text NOT NULL,
	"avg" double precision NOT NULL,
	"min" double precision NOT NULL,
	"max" double precision NOT NULL,
	"p95" double precision NOT NULL,
	"samples" integer NOT NULL,
	CONSTRAINT "metrics_hourly_resource_id_name_bucket_pk" PRIMARY KEY("resource_id","name","bucket")
);
--> statement-breakpoint
ALTER TABLE "metrics_hourly" ADD CONSTRAINT "metrics_hourly_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "metrics_hourly_bucket_index" ON "metrics_hourly" USING btree ("bucket");--> statement-breakpoint
-- Raw samples now live 7 days (hourly rollups keep 90). The old 5-minute aggregate was never read.
DROP MATERIALIZED VIEW IF EXISTS metrics_5m;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') THEN
    PERFORM remove_retention_policy('metrics', if_exists => true);
    PERFORM add_retention_policy('metrics', INTERVAL '7 days');
    PERFORM remove_compression_policy('metrics', if_exists => true);
    PERFORM add_compression_policy('metrics', INTERVAL '2 days');
  END IF;
END $$;

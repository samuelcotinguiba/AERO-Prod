ALTER TYPE "public"."site_role" ADD VALUE 'developer' BEFORE 'operator';--> statement-breakpoint
DROP TABLE "incident_comments" CASCADE;
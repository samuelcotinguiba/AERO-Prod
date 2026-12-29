ALTER TYPE "public"."health" ADD VALUE 'sleeping' BEFORE 'degraded';--> statement-breakpoint
ALTER TYPE "public"."provider" ADD VALUE 'render' BEFORE 'http';
ALTER TYPE "public"."provider" ADD VALUE 'github';--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN "github_auto_move" boolean DEFAULT true NOT NULL;
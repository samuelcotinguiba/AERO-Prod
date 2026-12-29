ALTER TABLE "mcp_tokens" ADD COLUMN "organization_ids" text[];--> statement-breakpoint
ALTER TABLE "mcp_tokens" ADD COLUMN "last_client" text;--> statement-breakpoint
ALTER TABLE "mcp_tokens" ADD COLUMN "expiry_warned_at" timestamp with time zone;--> statement-breakpoint
-- Tokens made before 22 keep their single organization (null in organization_ids now means "all").
UPDATE "mcp_tokens" SET "organization_ids" = ARRAY["organization_id"] WHERE "organization_ids" IS NULL;--> statement-breakpoint
ALTER TABLE "mcp_tokens" DROP CONSTRAINT "mcp_tokens_organization_id_organization_id_fk";--> statement-breakpoint
ALTER TABLE "mcp_tokens" DROP COLUMN "organization_id";

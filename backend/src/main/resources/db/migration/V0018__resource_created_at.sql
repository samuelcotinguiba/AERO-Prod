-- Existing resources stay NULL (unknown age): adding the column with DEFAULT now() would stamp them all as new today.
ALTER TABLE "resources" ADD COLUMN "created_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "resources" ALTER COLUMN "created_at" SET DEFAULT now();

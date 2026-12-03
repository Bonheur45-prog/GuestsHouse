ALTER TABLE "room_types" ADD COLUMN "amenities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "amenities" text[] DEFAULT '{}'::text[] NOT NULL;
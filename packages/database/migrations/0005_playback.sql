ALTER TABLE watch_progress ADD COLUMN duration_seconds numeric NOT NULL DEFAULT 0 CHECK(duration_seconds>=0);
--> statement-breakpoint
ALTER TABLE watch_progress ADD COLUMN completed boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE watch_progress ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
ALTER TABLE watch_history ADD COLUMN duration_seconds numeric NOT NULL DEFAULT 0 CHECK(duration_seconds>=0);
--> statement-breakpoint
ALTER TABLE watch_history ADD COLUMN completed boolean NOT NULL DEFAULT false;

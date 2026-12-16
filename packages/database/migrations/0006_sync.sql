ALTER TABLE watch_progress ADD COLUMN version integer NOT NULL DEFAULT 0 CHECK(version>=0);
--> statement-breakpoint
ALTER TABLE reading_progress ADD COLUMN version integer NOT NULL DEFAULT 0 CHECK(version>=0), ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN external_chapter_id uuid;
--> statement-breakpoint
ALTER TABLE watch_history ADD COLUMN result_version integer NOT NULL DEFAULT 0, ADD COLUMN payload_hash text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE reading_history ADD COLUMN result_version integer NOT NULL DEFAULT 0, ADD COLUMN payload_hash text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE user_profiles ADD COLUMN preferences_version integer NOT NULL DEFAULT 0 CHECK(preferences_version>=0);

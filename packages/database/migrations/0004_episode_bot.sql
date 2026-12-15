ALTER TABLE sync_targets ADD COLUMN enabled boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE sync_targets ADD COLUMN baseline_complete boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE sync_targets ADD COLUMN last_success_at timestamptz;
--> statement-breakpoint
ALTER TABLE sync_targets ADD COLUMN last_error text;
--> statement-breakpoint
ALTER TABLE sync_jobs ADD COLUMN lease_token uuid;
--> statement-breakpoint
ALTER TABLE sync_jobs ADD COLUMN last_error text;
--> statement-breakpoint
CREATE UNIQUE INDEX sync_jobs_one_active_idx ON sync_jobs(target_id) WHERE state IN ('pending','running');
--> statement-breakpoint
CREATE TABLE sync_subscriptions (
  target_id uuid NOT NULL REFERENCES sync_targets(id),
  profile_id uuid NOT NULL REFERENCES user_profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(target_id,profile_id)
);
--> statement-breakpoint
CREATE INDEX sync_subscriptions_profile_idx ON sync_subscriptions(profile_id);
--> statement-breakpoint
CREATE TABLE provider_budgets (
  slug text PRIMARY KEY,
  next_request_at timestamptz NOT NULL DEFAULT now(),
  window_start timestamptz NOT NULL DEFAULT now(),
  requests integer NOT NULL DEFAULT 0,
  blocked_until timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE provider_releases ADD COLUMN observed_published boolean NOT NULL DEFAULT false;
--> statement-breakpoint
-- Historical releases form the initial baseline; do not notify them as new.
UPDATE provider_releases SET observed_published=true WHERE availability='published';

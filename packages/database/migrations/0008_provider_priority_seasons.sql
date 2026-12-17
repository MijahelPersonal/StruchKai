ALTER TABLE providers ADD COLUMN priority integer NOT NULL DEFAULT 100 CHECK(priority BETWEEN 0 AND 1000);
--> statement-breakpoint
ALTER TABLE anime_episodes ADD COLUMN season integer NOT NULL DEFAULT 1 CHECK(season>=0);
--> statement-breakpoint
ALTER TABLE anime_episodes DROP CONSTRAINT anime_episodes_anime_id_number_key;
--> statement-breakpoint
ALTER TABLE anime_episodes ADD CONSTRAINT anime_episodes_anime_season_number_key UNIQUE(anime_id,season,number);

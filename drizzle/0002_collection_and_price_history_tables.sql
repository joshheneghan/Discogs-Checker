DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL,
  instance_id INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  labels_json TEXT NOT NULL DEFAULT '[]',
  year INTEGER NOT NULL DEFAULT 0,
  genres_json TEXT NOT NULL DEFAULT '[]',
  styles_json TEXT NOT NULL DEFAULT '[]',
  formats_json TEXT NOT NULL DEFAULT '[]',
  cover_image TEXT NOT NULL DEFAULT '',
  thumb TEXT NOT NULL DEFAULT '',
  master_id INTEGER NOT NULL DEFAULT 0,
  date_added TEXT NOT NULL DEFAULT '',
  discogs_url TEXT NOT NULL DEFAULT '',
  last_listened TEXT
);
--> statement-breakpoint
CREATE TABLE price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  release_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  lowest_price REAL,
  num_for_sale INTEGER,
  checked_at TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE UNIQUE INDEX price_history_release_date_idx ON price_history (release_id, date);
--> statement-breakpoint
CREATE INDEX items_release_idx ON items (release_id);
--> statement-breakpoint
CREATE INDEX items_artist_idx ON items (artist);

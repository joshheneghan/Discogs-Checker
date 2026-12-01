ALTER TABLE price_history ADD COLUMN suggested_price REAL;
--> statement-breakpoint
CREATE TABLE collection_values (
  date TEXT PRIMARY KEY,
  minimum REAL,
  median REAL,
  maximum REAL
);

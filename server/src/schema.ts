import { integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const items = sqliteTable("items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  releaseId: integer("release_id").notNull(),
  instanceId: integer("instance_id").notNull().unique(),
  title: text("title").notNull(),
  artist: text("artist").notNull(),
  labelsJson: text("labels_json").notNull().default("[]"),
  year: integer("year").notNull().default(0),
  genresJson: text("genres_json").notNull().default("[]"),
  stylesJson: text("styles_json").notNull().default("[]"),
  formatsJson: text("formats_json").notNull().default("[]"),
  coverImage: text("cover_image").notNull().default(""),
  thumb: text("thumb").notNull().default(""),
  masterId: integer("master_id").notNull().default(0),
  dateAdded: text("date_added").notNull().default(""),
  discogsUrl: text("discogs_url").notNull().default(""),
  lastListened: text("last_listened"),
});

export const priceHistory = sqliteTable(
  "price_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    releaseId: integer("release_id").notNull(),
    date: text("date").notNull(),
    lowestPrice: real("lowest_price"),
    suggestedPrice: real("suggested_price"),
    numForSale: integer("num_for_sale"),
    checkedAt: text("checked_at").notNull().default(""),
  },
  (t) => [uniqueIndex("price_history_release_date_idx").on(t.releaseId, t.date)],
);

export const collectionValues = sqliteTable("collection_values", {
  date: text("date").primaryKey(),
  minimum: real("minimum"),
  median: real("median"),
  maximum: real("maximum"),
});

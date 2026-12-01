import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import seedDataRaw from "./seed-collection.json";
import initialLowestRaw from "./initial-prices-lowest.json";
import initialMedianRaw from "./initial-prices-median.json";

type SeedItem = {
  release_id: number;
  instance_id: number;
  title: string;
  artist: string;
  labels: Array<{ name: string; catno: string }>;
  year: number;
  genres: string[];
  styles: string[];
  formats: Array<{ name: string; qty: string; descriptions?: string[] }>;
  cover_image: string;
  thumb: string;
  master_id: number;
  date_added: string;
  discogs_url: string;
};

type PriceFileEntry = {
  lowest_price?: number | null;
  suggested_price?: number | null;
  num_for_sale?: number | null;
  checked_at: string;
};

const seedData = seedDataRaw as SeedItem[];
const initialLowest = initialLowestRaw as Record<string, PriceFileEntry>;
const initialMedian = initialMedianRaw as Record<string, PriceFileEntry>;

const USERNAME = "josh_heneghan";
const UA = "MuseDiscogsCollection/1.0";

type ItemRow = typeof schema.items.$inferSelect;

function parseArr(s: string): string[] {
  try {
    const v: unknown = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseLabels(s: string): Array<{ name: string; catno: string }> {
  try {
    const v: unknown = JSON.parse(s);
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
      .map((x) => ({ name: String(x.name ?? ""), catno: String(x.catno ?? "") }));
  } catch {
    return [];
  }
}

function parseFormats(s: string): Array<{ name: string; qty: string; descriptions: string[] }> {
  try {
    const v: unknown = JSON.parse(s);
    if (!Array.isArray(v)) return [];
    return v
      .filter((x): x is Record<string, unknown> => typeof x === "object" && x !== null)
      .map((x) => ({
        name: String(x.name ?? ""),
        qty: String(x.qty ?? "1"),
        descriptions: Array.isArray(x.descriptions)
          ? x.descriptions.filter((d): d is string => typeof d === "string")
          : [],
      }));
  } catch {
    return [];
  }
}

const itemOut = z.object({
  id: z.number(),
  release_id: z.number(),
  instance_id: z.number(),
  title: z.string(),
  artist: z.string(),
  labels: z.array(z.object({ name: z.string(), catno: z.string() })),
  year: z.number(),
  genres: z.array(z.string()),
  styles: z.array(z.string()),
  formats: z.array(
    z.object({ name: z.string(), qty: z.string(), descriptions: z.array(z.string()) }),
  ),
  format_names: z.array(z.string()),
  format_descriptions: z.array(z.string()),
  cover_image: z.string(),
  thumb: z.string(),
  master_id: z.number(),
  date_added: z.string(),
  discogs_url: z.string(),
  last_listened: z.string().nullable(),
  latest_price: z.number().nullable(),
  latest_suggested: z.number().nullable(),
  latest_num_for_sale: z.number().nullable(),
  latest_price_date: z.string().nullable(),
  prev_price: z.number().nullable(),
});

type ItemOut = z.infer<typeof itemOut>;

function toItemOut(
  row: ItemRow,
  latest?: { lowestPrice: number | null; suggestedPrice: number | null; numForSale: number | null; date: string } | undefined,
  prevPrice?: number | null,
): ItemOut {
  const formats = parseFormats(row.formatsJson);
  return {
    id: row.id,
    release_id: row.releaseId,
    instance_id: row.instanceId,
    title: row.title,
    artist: row.artist,
    labels: parseLabels(row.labelsJson),
    year: row.year,
    genres: parseArr(row.genresJson),
    styles: parseArr(row.stylesJson),
    formats,
    format_names: formats.map((f) => f.name),
    format_descriptions: [...new Set(formats.flatMap((f) => f.descriptions))],
    cover_image: row.coverImage,
    thumb: row.thumb,
    master_id: row.masterId,
    date_added: row.dateAdded,
    discogs_url: row.discogsUrl,
    last_listened: row.lastListened,
    latest_price: latest?.lowestPrice ?? null,
    latest_suggested: latest?.suggestedPrice ?? null,
    latest_num_for_sale: latest?.numForSale ?? null,
    latest_price_date: latest?.date ?? null,
    prev_price: prevPrice ?? null,
  };
}

async function latestPricesByRelease(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({
      releaseId: schema.priceHistory.releaseId,
      date: schema.priceHistory.date,
      lowestPrice: schema.priceHistory.lowestPrice,
      suggestedPrice: schema.priceHistory.suggestedPrice,
      numForSale: schema.priceHistory.numForSale,
    })
    .from(schema.priceHistory)
    .orderBy(desc(schema.priceHistory.date));
  const latest = new Map<number, { lowestPrice: number | null; suggestedPrice: number | null; numForSale: number | null; date: string }>();
  const prev = new Map<number, number | null>();
  for (const r of rows) {
    if (!latest.has(r.releaseId)) {
      latest.set(r.releaseId, { lowestPrice: r.lowestPrice, suggestedPrice: r.suggestedPrice, numForSale: r.numForSale, date: r.date });
    } else if (!prev.has(r.releaseId)) {
      prev.set(r.releaseId, r.lowestPrice);
    }
  }
  return { latest, prev };
}


type SnapshotEntry = {
  lowest_price?: number | null;
  suggested_price?: number | null;
  num_for_sale?: number | null;
  checked_at: string;
};

async function ingestSnapshot(
  ctx: Ctx,
  snapshot: Record<string, SnapshotEntry>,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const parsed: Array<{
    releaseId: number;
    date: string;
    lowest: number | null | undefined;
    suggested: number | null | undefined;
    numForSale: number | null | undefined;
    checkedAt: string;
  }> = [];
  const dates = new Set<string>();
  for (const [releaseIdStr, entry] of Object.entries(snapshot)) {
    const releaseId = Number(releaseIdStr);
    if (!Number.isFinite(releaseId)) continue;
    const date = entry.checked_at.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    dates.add(date);
    parsed.push({
      releaseId,
      date,
      lowest: entry.lowest_price,
      suggested: entry.suggested_price,
      numForSale: entry.num_for_sale,
      checkedAt: entry.checked_at,
    });
  }
  const existing = new Map<string, { lowest: number | null; suggested: number | null; numForSale: number | null }>();
  for (const d of dates) {
    const rows = await db
      .select()
      .from(schema.priceHistory)
      .where(eq(schema.priceHistory.date, d));
    for (const r of rows)
      existing.set(`${r.releaseId}|${r.date}`, {
        lowest: r.lowestPrice,
        suggested: r.suggestedPrice,
        numForSale: r.numForSale,
      });
  }
  const statements: BatchItem<"sqlite">[] = [];
  for (const e of parsed) {
    const prevRow = existing.get(`${e.releaseId}|${e.date}`);
    const lowest = e.lowest !== undefined ? e.lowest : (prevRow?.lowest ?? null);
    const suggested = e.suggested !== undefined ? e.suggested : (prevRow?.suggested ?? null);
    const numForSale = e.numForSale !== undefined ? e.numForSale : (prevRow?.numForSale ?? null);
    statements.push(
      db
        .insert(schema.priceHistory)
        .values({
          releaseId: e.releaseId,
          date: e.date,
          lowestPrice: lowest,
          suggestedPrice: suggested,
          numForSale,
          checkedAt: e.checkedAt,
        })
        .onConflictDoUpdate({
          target: [schema.priceHistory.releaseId, schema.priceHistory.date],
          set: {
            lowestPrice: lowest,
            suggestedPrice: suggested,
            numForSale,
            checkedAt: e.checkedAt,
          },
        }),
    );
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return parsed.length;
}

const okResponse = z.object({ ok: z.literal(true) });

export const Actions = {
  seedcollection: defineAction({
    description:
      "Imports Josh's full Discogs collection (895 items) from the bundled seed file into the app, skipping any instance already stored. Idempotent.",
    request: z.object({}),
    response: z.object({ inserted: z.number(), skipped: z.number(), total: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ instanceId: schema.items.instanceId })
        .from(schema.items);
      const have = new Set(existing.map((r) => r.instanceId));
      const statements: BatchItem<"sqlite">[] = [];
      let inserted = 0;
      let skipped = 0;
      for (const s of seedData) {
        if (have.has(s.instance_id)) {
          skipped++;
          continue;
        }
        have.add(s.instance_id);
        inserted++;
        statements.push(
          db.insert(schema.items).values({
            releaseId: s.release_id,
            instanceId: s.instance_id,
            title: s.title,
            artist: s.artist,
            labelsJson: JSON.stringify(s.labels ?? []),
            year: s.year ?? 0,
            genresJson: JSON.stringify(s.genres ?? []),
            stylesJson: JSON.stringify(s.styles ?? []),
            formatsJson: JSON.stringify(
              (s.formats ?? []).map((f) => ({
                name: f.name,
                qty: f.qty,
                descriptions: f.descriptions ?? [],
              })),
            ),
            coverImage: s.cover_image ?? "",
            thumb: s.thumb ?? "",
            masterId: s.master_id ?? 0,
            dateAdded: s.date_added ?? "",
            discogsUrl: s.discogs_url ?? `https://www.discogs.com/release/${s.release_id}`,
          }),
        );
      }
      // Discogs collection value totals fetched 1 Dec 2026 from the
      // authenticated /collection/value endpoint (GBP): record once.
      statements.push(
        db
          .insert(schema.collectionValues)
          .values({ date: "2026-12-01", minimum: 6599.96, median: 12311.93, maximum: 25983.05 })
          .onConflictDoNothing(),
      );
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      // Bundled baseline from the first fetched snapshot (1 Dec 2026):
      // lowest for-sale prices and suggested (Near Mint) prices fetched so
      // far. Merges by (release, date), so later full ingests complete it.
      await ingestSnapshot(ctx, initialLowest);
      await ingestSnapshot(ctx, initialMedian);
      ctx.invalidateQueries();
      return { inserted, skipped, total: seedData.length };
    },
  }),

  listItems: defineAction({
    description:
      "Lists collection items with Discogs-style filters (search, format, genre, style, artist, label, year, decade, listened state) and sorting including last listened and latest lowest price.",
    request: z.object({
      search: z.string().max(200).default(""),
      format: z.string().max(100).default(""),
      formatDescription: z.string().max(100).default(""),
      genre: z.string().max(100).default(""),
      style: z.string().max(100).default(""),
      artist: z.string().max(300).default(""),
      label: z.string().max(300).default(""),
      year: z.number().int().min(0).max(2100).default(0),
      decade: z.number().int().min(0).max(2100).default(0),
      listened: z.enum(["all", "never", "stale"]).default("all"),
      sort: z
        .enum([
          "added_desc",
          "added_asc",
          "artist_asc",
          "title_asc",
          "year_desc",
          "year_asc",
          "listened_recent",
          "listened_oldest",
          "price_desc",
          "price_asc",
        ])
        .default("added_desc"),
      limit: z.number().int().positive().max(2000).default(600),
      offset: z.number().int().min(0).default(0),
    }),
    response: z.object({
      items: z.array(itemOut),
      total: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.items);
      const { latest, prev } = await latestPricesByRelease(ctx);
      let out = rows.map((r) => toItemOut(r, latest.get(r.releaseId), prev.get(r.releaseId) ?? null));

      const q = args.search.trim().toLowerCase();
      if (q) {
        out = out.filter(
          (i) =>
            i.title.toLowerCase().includes(q) ||
            i.artist.toLowerCase().includes(q) ||
            i.labels.some((l) => l.name.toLowerCase().includes(q) || l.catno.toLowerCase().includes(q)),
        );
      }
      if (args.format) out = out.filter((i) => i.format_names.includes(args.format));
      if (args.formatDescription)
        out = out.filter((i) => i.format_descriptions.includes(args.formatDescription));
      if (args.genre) out = out.filter((i) => i.genres.includes(args.genre));
      if (args.style) out = out.filter((i) => i.styles.includes(args.style));
      if (args.artist) out = out.filter((i) => i.artist === args.artist);
      if (args.label) out = out.filter((i) => i.labels.some((l) => l.name === args.label));
      if (args.year) out = out.filter((i) => i.year === args.year);
      if (args.decade)
        out = out.filter((i) => i.year >= args.decade && i.year < args.decade + 10);
      if (args.listened === "never") out = out.filter((i) => !i.last_listened);
      if (args.listened === "stale") {
        const cutoff = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10);
        out = out.filter((i) => !i.last_listened || i.last_listened < cutoff);
      }

      const byStr = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
      switch (args.sort) {
        case "added_desc":
          out.sort((a, b) => byStr(b.date_added, a.date_added));
          break;
        case "added_asc":
          out.sort((a, b) => byStr(a.date_added, b.date_added));
          break;
        case "artist_asc":
          out.sort((a, b) => byStr(a.artist, b.artist) || byStr(a.title, b.title));
          break;
        case "title_asc":
          out.sort((a, b) => byStr(a.title, b.title));
          break;
        case "year_desc":
          out.sort((a, b) => b.year - a.year || byStr(a.artist, b.artist));
          break;
        case "year_asc":
          out.sort((a, b) => a.year - b.year || byStr(a.artist, b.artist));
          break;
        case "listened_recent":
          out.sort((a, b) => {
            if (!a.last_listened && !b.last_listened) return 0;
            if (!a.last_listened) return 1;
            if (!b.last_listened) return -1;
            return byStr(b.last_listened, a.last_listened);
          });
          break;
        case "listened_oldest":
          out.sort((a, b) => {
            if (!a.last_listened && !b.last_listened) return 0;
            if (!a.last_listened) return -1;
            if (!b.last_listened) return 1;
            return byStr(a.last_listened, b.last_listened);
          });
          break;
        case "price_desc":
          out.sort((a, b) => (b.latest_price ?? -1) - (a.latest_price ?? -1));
          break;
        case "price_asc":
          out.sort((a, b) => (a.latest_price ?? Number.MAX_SAFE_INTEGER) - (b.latest_price ?? Number.MAX_SAFE_INTEGER));
          break;
      }

      const total = out.length;
      return { items: out.slice(args.offset, args.offset + args.limit), total };
    },
  }),

  getFacets: defineAction({
    description:
      "Returns the distinct filter values in the collection: formats, format descriptions, genres, styles, artists, labels, years and decades, each with counts.",
    request: z.object({}),
    response: z.object({
      formats: z.array(z.object({ value: z.string(), count: z.number() })),
      formatDescriptions: z.array(z.object({ value: z.string(), count: z.number() })),
      genres: z.array(z.object({ value: z.string(), count: z.number() })),
      styles: z.array(z.object({ value: z.string(), count: z.number() })),
      artists: z.array(z.object({ value: z.string(), count: z.number() })),
      labels: z.array(z.object({ value: z.string(), count: z.number() })),
      years: z.array(z.object({ value: z.number(), count: z.number() })),
      decades: z.array(z.object({ value: z.number(), count: z.number() })),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.items);
      const bump = (m: Map<string, number>, v: string) => m.set(v, (m.get(v) ?? 0) + 1);
      const formats = new Map<string, number>();
      const descs = new Map<string, number>();
      const genres = new Map<string, number>();
      const styles = new Map<string, number>();
      const artists = new Map<string, number>();
      const labels = new Map<string, number>();
      const years = new Map<number, number>();
      const decades = new Map<number, number>();
      for (const r of rows) {
        const seenFormats = new Set<string>();
        for (const f of parseFormats(r.formatsJson)) {
          if (!seenFormats.has(f.name)) {
            seenFormats.add(f.name);
            bump(formats, f.name);
          }
          for (const d of f.descriptions) bump(descs, d);
        }
        for (const g of parseArr(r.genresJson)) bump(genres, g);
        for (const s of parseArr(r.stylesJson)) bump(styles, s);
        bump(artists, r.artist);
        for (const l of parseLabels(r.labelsJson)) bump(labels, l.name);
        if (r.year > 0) {
          years.set(r.year, (years.get(r.year) ?? 0) + 1);
          const dec = Math.floor(r.year / 10) * 10;
          decades.set(dec, (decades.get(dec) ?? 0) + 1);
        }
      }
      const strList = (m: Map<string, number>) =>
        [...m.entries()]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      return {
        formats: strList(formats),
        formatDescriptions: strList(descs),
        genres: strList(genres),
        styles: strList(styles),
        artists: strList(artists),
        labels: strList(labels),
        years: [...years.entries()]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.value - a.value),
        decades: [...decades.entries()]
          .map(([value, count]) => ({ value, count }))
          .sort((a, b) => b.value - a.value),
      };
    },
  }),

  setLastListened: defineAction({
    description:
      "Sets or clears the last-listened date (YYYY-MM-DD) for one collection item, identified by its Discogs instance id.",
    request: z.object({
      instance_id: z.number().int().positive(),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD")
        .nullable(),
    }),
    response: okResponse,
    handler: async (ctx, args): Promise<z.infer<typeof okResponse>> => {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.items)
        .set({ lastListened: args.date })
        .where(eq(schema.items.instanceId, args.instance_id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  recordprices: defineAction({
    description:
      "Ingests a daily Discogs price snapshot shaped {release_id: {lowest_price?, suggested_price?, num_for_sale?, checked_at}} and upserts it date-keyed into price history. Fields absent from an entry keep their previously stored values, so lowest-only and suggested-only snapshots merge instead of wiping each other.",
    request: z.object({
      snapshot: z.record(
        z.string(),
        z.object({
          lowest_price: z.number().nullable().optional(),
          suggested_price: z.number().nullable().optional(),
          num_for_sale: z.number().int().nullable().optional(),
          checked_at: z.string().min(1).max(40),
        }),
      ),
    }),
    response: z.object({ stored: z.number() }),
    async handler(ctx, args) {
      const stored = await ingestSnapshot(ctx, args.snapshot);
      ctx.invalidateQueries();
      return { stored };
    },
  }),

  recordcollectionvalue: defineAction({
    description:
      "Records one day's Discogs collection value totals (minimum, median, maximum in GBP, from the authenticated /collection/value endpoint), upserting on date.",
    request: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
      minimum: z.number().nullable(),
      median: z.number().nullable(),
      maximum: z.number().nullable(),
    }),
    response: okResponse,
    handler: async (ctx, args): Promise<z.infer<typeof okResponse>> => {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.collectionValues)
        .values({ date: args.date, minimum: args.minimum, median: args.median, maximum: args.maximum })
        .onConflictDoUpdate({
          target: schema.collectionValues.date,
          set: { minimum: args.minimum, median: args.median, maximum: args.maximum },
        });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  getItemPriceHistory: defineAction({
    description:
      "Returns the full recorded price history (date, lowest for-sale price in GBP, number for sale) for one release.",
    request: z.object({ release_id: z.number().int().positive() }),
    response: z.object({
      points: z.array(
        z.object({
          date: z.string(),
          lowest_price: z.number().nullable(),
          suggested_price: z.number().nullable(),
          num_for_sale: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.priceHistory)
        .where(eq(schema.priceHistory.releaseId, args.release_id))
        .orderBy(asc(schema.priceHistory.date));
      return {
        points: rows.map((r) => ({
          date: r.date,
          lowest_price: r.lowestPrice,
          suggested_price: r.suggestedPrice,
          num_for_sale: r.numForSale,
        })),
      };
    },
  }),

  getCollectionValueHistory: defineAction({
    description:
      "Returns the collection's total value over time: for each snapshot date, the sum over all stored items of that date's lowest for-sale price (GBP) for their release.",
    request: z.object({}),
    response: z.object({
      points: z.array(
        z.object({
          date: z.string(),
          total: z.number(),
          priced_items: z.number(),
          suggested_total: z.number(),
          suggested_items: z.number(),
        }),
      ),
      discogs_values: z.array(
        z.object({
          date: z.string(),
          minimum: z.number().nullable(),
          median: z.number().nullable(),
          maximum: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const itemRows = await db
        .select({ releaseId: schema.items.releaseId })
        .from(schema.items);
      const copies = new Map<number, number>();
      for (const r of itemRows) copies.set(r.releaseId, (copies.get(r.releaseId) ?? 0) + 1);
      const priceRows = await db
        .select({
          releaseId: schema.priceHistory.releaseId,
          date: schema.priceHistory.date,
          lowestPrice: schema.priceHistory.lowestPrice,
          suggestedPrice: schema.priceHistory.suggestedPrice,
        })
        .from(schema.priceHistory)
        .orderBy(asc(schema.priceHistory.date));
      const byDate = new Map<string, { total: number; priced: number; sTotal: number; sPriced: number }>();
      for (const r of priceRows) {
        const n = copies.get(r.releaseId) ?? 0;
        if (n === 0) continue;
        if (r.lowestPrice == null && r.suggestedPrice == null) continue;
        const cur = byDate.get(r.date) ?? { total: 0, priced: 0, sTotal: 0, sPriced: 0 };
        if (r.lowestPrice != null) {
          cur.total += r.lowestPrice * n;
          cur.priced += n;
        }
        if (r.suggestedPrice != null) {
          cur.sTotal += r.suggestedPrice * n;
          cur.sPriced += n;
        }
        byDate.set(r.date, cur);
      }
      const valueRows = await db
        .select()
        .from(schema.collectionValues)
        .orderBy(asc(schema.collectionValues.date));
      return {
        points: [...byDate.entries()]
          .map(([date, v]) => ({
            date,
            total: Math.round(v.total * 100) / 100,
            priced_items: v.priced,
            suggested_total: Math.round(v.sTotal * 100) / 100,
            suggested_items: v.sPriced,
          }))
          .sort((a, b) => a.date.localeCompare(b.date)),
        discogs_values: valueRows.map((r) => ({
          date: r.date,
          minimum: r.minimum,
          median: r.median,
          maximum: r.maximum,
        })),
      };
    },
  }),

  getStats: defineAction({
    description:
      "Returns collection stats: total items, counts by format, latest total lowest-price sum (GBP), latest snapshot date, and listened counts.",
    request: z.object({}),
    response: z.object({
      total_items: z.number(),
      by_format: z.array(z.object({ format: z.string(), count: z.number() })),
      latest_total: z.number().nullable(),
      latest_priced_items: z.number(),
      latest_suggested_total: z.number().nullable(),
      discogs_median: z.number().nullable(),
      discogs_minimum: z.number().nullable(),
      discogs_maximum: z.number().nullable(),
      discogs_value_date: z.string().nullable(),
      latest_snapshot_date: z.string().nullable(),
      never_listened: z.number(),
      listened: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.items);
      const byFormat = new Map<string, number>();
      let never = 0;
      for (const r of rows) {
        for (const name of new Set(parseFormats(r.formatsJson).map((f) => f.name)))
          byFormat.set(name, (byFormat.get(name) ?? 0) + 1);
        if (!r.lastListened) never++;
      }
      const dates = await db
        .select({ date: schema.priceHistory.date })
        .from(schema.priceHistory)
        .orderBy(desc(schema.priceHistory.date))
        .limit(1);
      const latestDate = dates[0]?.date ?? null;
      let latestTotal: number | null = null;
      let latestPriced = 0;
      let latestSuggested: number | null = null;
      if (latestDate) {
        const copies = new Map<number, number>();
        for (const r of rows) copies.set(r.releaseId, (copies.get(r.releaseId) ?? 0) + 1);
        const priceRows = await db
          .select({
            releaseId: schema.priceHistory.releaseId,
            lowestPrice: schema.priceHistory.lowestPrice,
            suggestedPrice: schema.priceHistory.suggestedPrice,
          })
          .from(schema.priceHistory)
          .where(eq(schema.priceHistory.date, latestDate));
        let sum = 0;
        let any = false;
        let pricedItems = 0;
        let sSum = 0;
        let sAny = false;
        for (const p of priceRows) {
          const n = copies.get(p.releaseId) ?? 0;
          if (p.lowestPrice != null) {
            sum += p.lowestPrice * n;
            pricedItems += n;
            any = true;
          }
          if (p.suggestedPrice != null) {
            sSum += p.suggestedPrice * n;
            sAny = true;
          }
        }
        latestTotal = any ? Math.round(sum * 100) / 100 : null;
        latestPriced = pricedItems;
        latestSuggested = sAny ? Math.round(sSum * 100) / 100 : null;
      }
      const valueRows = await db
        .select()
        .from(schema.collectionValues)
        .orderBy(desc(schema.collectionValues.date))
        .limit(1);
      const dv = valueRows[0];
      return {
        total_items: rows.length,
        by_format: [...byFormat.entries()]
          .map(([format, count]) => ({ format, count }))
          .sort((a, b) => b.count - a.count),
        latest_total: latestTotal,
        latest_priced_items: latestPriced,
        latest_suggested_total: latestSuggested,
        discogs_median: dv?.median ?? null,
        discogs_minimum: dv?.minimum ?? null,
        discogs_maximum: dv?.maximum ?? null,
        discogs_value_date: dv?.date ?? null,
        latest_snapshot_date: latestDate,
        never_listened: never,
        listened: rows.length - never,
      };
    },
  }),

  fetchDailyPrices: defineAction({
    description:
      "Daily 3pm refresh: fetches the current lowest for-sale price (GBP) and number for sale for every stored release from the public Discogs API, pacing calls ~2.5s apart for the unauthenticated 25/min limit and stopping immediately on a 429, then stores the snapshot date-keyed.",
    request: z.object({}),
    response: z.object({
      fetched: z.number(),
      stopped_on_rate_limit: z.boolean(),
      date: z.string(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ releaseId: schema.items.releaseId })
        .from(schema.items);
      const releaseIds = [...new Set(rows.map((r) => r.releaseId))];
      const checkedAt = new Date().toISOString();
      const date = checkedAt.slice(0, 10);
      const statements: BatchItem<"sqlite">[] = [];
      let fetched = 0;
      let rateLimited = false;
      for (let i = 0; i < releaseIds.length; i++) {
        const releaseId = releaseIds[i];
        if (releaseId == null) continue;
        if (i > 0) await new Promise((r) => setTimeout(r, 2500));
        let res: Response;
        try {
          res = await fetch(`https://api.discogs.com/releases/${releaseId}?currency=GBP`, {
            headers: { "User-Agent": UA, Accept: "application/json" },
          });
        } catch {
          continue;
        }
        if (res.status === 429) {
          rateLimited = true;
          break;
        }
        if (!res.ok) continue;
        const data = (await res.json()) as {
          lowest_price?: number | null;
          num_for_sale?: number | null;
        };
        fetched++;
        statements.push(
          db
            .insert(schema.priceHistory)
            .values({
              releaseId,
              date,
              lowestPrice: typeof data.lowest_price === "number" ? data.lowest_price : null,
              numForSale: typeof data.num_for_sale === "number" ? data.num_for_sale : null,
              checkedAt,
            })
            .onConflictDoUpdate({
              target: [schema.priceHistory.releaseId, schema.priceHistory.date],
              set: {
                lowestPrice: typeof data.lowest_price === "number" ? data.lowest_price : null,
                numForSale: typeof data.num_for_sale === "number" ? data.num_for_sale : null,
                checkedAt,
              },
            }),
        );
        if (statements.length >= 100) {
          const [f, ...r] = statements.splice(0, statements.length);
          if (f) await db.batch([f, ...r]);
        }
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { fetched, stopped_on_rate_limit: rateLimited, date };
    },
  }),

  syncNewItems: defineAction({
    description:
      "Saturday refresh: pages through Josh's public Discogs collection (newest added first) and inserts any items whose instance id is not already stored, with the same fields as the seed.",
    request: z.object({}),
    response: z.object({ added: z.number(), checked: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ instanceId: schema.items.instanceId })
        .from(schema.items);
      const have = new Set(existing.map((r) => r.instanceId));
      const statements: BatchItem<"sqlite">[] = [];
      let added = 0;
      let checked = 0;
      let page = 1;
      let pages = 1;
      while (page <= pages && page <= 20) {
        const res = await fetch(
          `https://api.discogs.com/users/${USERNAME}/collection/folders/0/releases?per_page=100&page=${page}&sort=added&sort_order=desc`,
          { headers: { "User-Agent": UA, Accept: "application/json" } },
        );
        if (!res.ok) break;
        const data = (await res.json()) as {
          pagination?: { pages?: number };
          releases?: Array<{
            id: number;
            instance_id: number;
            date_added: string;
            basic_information?: {
              title?: string;
              year?: number;
              master_id?: number;
              thumb?: string;
              cover_image?: string;
              artists?: Array<{ name?: string }>;
              labels?: Array<{ name?: string; catno?: string }>;
              formats?: Array<{ name?: string; qty?: string; descriptions?: string[] }>;
              genres?: string[];
              styles?: string[];
            };
          }>;
        };
        pages = data.pagination?.pages ?? page;
        const releases = data.releases ?? [];
        if (releases.length === 0) break;
        let pageNew = 0;
        for (const rel of releases) {
          checked++;
          if (have.has(rel.instance_id)) continue;
          const bi = rel.basic_information ?? {};
          const rawArtist = bi.artists?.[0]?.name ?? "";
          const artist = rawArtist.replace(/\s\(\d+\)$/, "").trim();
          have.add(rel.instance_id);
          added++;
          pageNew++;
          statements.push(
            db.insert(schema.items).values({
              releaseId: rel.id,
              instanceId: rel.instance_id,
              title: bi.title ?? "",
              artist,
              labelsJson: JSON.stringify(
                (bi.labels ?? []).map((l) => ({ name: l.name ?? "", catno: l.catno ?? "" })),
              ),
              year: bi.year ?? 0,
              genresJson: JSON.stringify(bi.genres ?? []),
              stylesJson: JSON.stringify(bi.styles ?? []),
              formatsJson: JSON.stringify(
                (bi.formats ?? []).map((f) => ({
                  name: f.name ?? "",
                  qty: f.qty ?? "1",
                  descriptions: f.descriptions ?? [],
                })),
              ),
              coverImage: bi.cover_image ?? "",
              thumb: bi.thumb ?? "",
              masterId: bi.master_id ?? 0,
              dateAdded: rel.date_added ?? "",
              discogsUrl: `https://www.discogs.com/release/${rel.id}`,
            }),
          );
        }
        // Newest-first: once a full page has no new items, older pages won't either.
        if (pageNew === 0 && page > 1) break;
        page++;
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      ctx.invalidateQueries();
      return { added, checked };
    },
  }),

} satisfies ActionsModule;

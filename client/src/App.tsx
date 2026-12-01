import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import {
Area,
AreaChart,
CartesianGrid,
Line,
LineChart,
ResponsiveContainer,
Tooltip,
XAxis,
YAxis,
} from "recharts";
import { api, type ApiResponse } from "./api";

type Item = ApiResponse<typeof api, "listItems">["items"][number];
type SortKey =
  | "added_desc"
  | "added_asc"
  | "artist_asc"
  | "title_asc"
  | "year_desc"
  | "year_asc"
  | "listened_recent"
  | "listened_oldest"
  | "price_desc"
  | "price_asc";

const PAGE = 120;

function gbp(n: number | null | undefined): string {
  if (n == null) return "—";
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function daysAgoLabel(iso: string | null): string {
  if (!iso) return "Never listened";
  const days = Math.floor((Date.now() - new Date(`${iso}T00:00:00`).getTime()) / 86400000);
  if (days <= 0) return "Listened today";
  if (days === 1) return "Listened yesterday";
  if (days < 30) return `Listened ${days} days ago`;
  if (days < 365) return `Listened ${Math.floor(days / 30)} mo ago`;
  return `Listened ${Math.floor(days / 365)}y ${Math.floor((days % 365) / 30)}mo ago`;
}

export function App() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<"collection" | "value">("collection");
  const [search, setSearch] = useState("");
  const [format, setFormat] = useState("");
  const [formatDesc, setFormatDesc] = useState("");
  const [genre, setGenre] = useState("");
  const [style, setStyle] = useState("");
  const [artist, setArtist] = useState("");
  const [label, setLabel] = useState("");
  const [year, setYear] = useState(0);
  const [decade, setDecade] = useState(0);
  const [listened, setListened] = useState<"all" | "never" | "stale">("all");
  const [sort, setSort] = useState<SortKey>("added_desc");
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<Item | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const stats = useQuery({ queryKey: ["stats"], queryFn: () => api.getStats({}) });
  const facets = useQuery({ queryKey: ["facets"], queryFn: () => api.getFacets({}) });

  const listArgs = useMemo(
    () => ({
      search,
      format,
      formatDescription: formatDesc,
      genre,
      style,
      artist,
      label,
      year,
      decade,
      listened,
      sort,
      limit: 2000,
      offset: 0,
    }),
    [search, format, formatDesc, genre, style, artist, label, year, decade, listened, sort],
  );
  const list = useQuery({
    queryKey: ["items", listArgs],
    queryFn: () => api.listItems(listArgs),
  });

  const valueHistory = useQuery({
    queryKey: ["value-history"],
    queryFn: () => api.getCollectionValueHistory({}),
    enabled: view === "value",
  });

  const markListened = useMutation({
    mutationFn: async (args: { instance_id: number; date: string | null }) =>
      await api.setLastListened(args),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["items"] });
      void queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });

  const activeFilterCount =
    [format, formatDesc, genre, style, artist, label].filter(Boolean).length +
    (year ? 1 : 0) +
    (decade ? 1 : 0) +
    (listened !== "all" ? 1 : 0);

  const clearFilters = () => {
    setFormat("");
    setFormatDesc("");
    setGenre("");
    setStyle("");
    setArtist("");
    setLabel("");
    setYear(0);
    setDecade(0);
    setListened("all");
    setShown(PAGE);
  };

  const items = list.data?.items ?? [];
  const visible = items.slice(0, shown);

  const neverListened = items.filter((i) => !i.last_listened);
  const listenedItems = items.filter((i) => i.last_listened);
  const groupByListened = sort === "listened_recent" || sort === "listened_oldest";

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-6xl px-4 pb-10">
        {/* Stats strip */}
        <section aria-label="Collection summary" className="pt-4">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
            <div>
              <p className="font-display text-3xl font-extrabold leading-none">
                {stats.data ? stats.data.total_items.toLocaleString("en-GB") : "…"}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">items in the crates</p>
            </div>
            <div>
              <p className="font-display text-3xl font-extrabold leading-none">
                {stats.data ? gbp(stats.data.latest_total) : "…"}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">
                {stats.data?.latest_snapshot_date
                  ? stats.data.latest_priced_items >= stats.data.total_items
                    ? `total lowest for-sale price (GBP) · ${fmtDate(stats.data.latest_snapshot_date)}`
                    : `lowest for-sale prices so far (GBP) — ${stats.data.latest_priced_items} of ${stats.data.total_items} items priced · ${fmtDate(stats.data.latest_snapshot_date)}`
                  : "total lowest for-sale price (GBP) · no snapshot yet"}
              </p>
            </div>
            <div>
              <p className="font-display text-3xl font-extrabold leading-none">
                {stats.data ? gbp(stats.data.discogs_median) : "…"}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">
                Discogs median collection value
                {stats.data?.discogs_value_date ? ` · ${fmtDate(stats.data.discogs_value_date)}` : ""}
                {stats.data?.latest_suggested_total != null
                  ? ` · suggested (Near Mint) sum ${gbp(stats.data.latest_suggested_total)}`
                  : ""}
              </p>
            </div>
            <div>
              <p className="font-display text-3xl font-extrabold leading-none">
                {stats.data ? stats.data.never_listened.toLocaleString("en-GB") : "…"}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">never listened (that you've marked)</p>
            </div>
          </div>
          {stats.data && stats.data.by_format.length > 0 && (
            <p className="mt-3 text-sm text-[var(--dim)]">
              {stats.data.by_format.map((f) => `${f.format} ${f.count}`).join(" · ")}
            </p>
          )}
        </section>

        {/* View tabs */}
        <nav aria-label="Views" className="mt-5 flex gap-2">
          <button
            type="button"
            aria-pressed={view === "collection"}
            onClick={() => setView("collection")}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${
              view === "collection"
                ? "bg-[var(--accent)] text-white"
                : "bg-[var(--surface-alt)] text-[var(--text)]"
            }`}
          >
            Collection
          </button>
          <button
            type="button"
            aria-pressed={view === "value"}
            onClick={() => setView("value")}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${
              view === "value"
                ? "bg-[var(--accent)] text-white"
                : "bg-[var(--surface-alt)] text-[var(--text)]"
            }`}
          >
            Value over time
          </button>
        </nav>

        {view === "value" ? (
          <ValueView
            points={valueHistory.data?.points ?? []}
            discogsValues={valueHistory.data?.discogs_values ?? []}
            loading={valueHistory.isPending}
            error={valueHistory.error ? String(valueHistory.error) : null}
          />
        ) : (
          <>
            {/* Search + sort */}
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <label className="sr-only" htmlFor="search">
                Search artist, title or label
              </label>
              <input
                id="search"
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setShown(PAGE);
                }}
                placeholder="Search artist, title, label, cat no…"
                className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base"
              />
              <label className="sr-only" htmlFor="sort">
                Sort collection
              </label>
              <select
                id="sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base sm:w-64"
              >
                <option value="added_desc">Date added · newest first</option>
                <option value="added_asc">Date added · oldest first</option>
                <option value="artist_asc">Artist A–Z</option>
                <option value="title_asc">Title A–Z</option>
                <option value="year_desc">Year · newest first</option>
                <option value="year_asc">Year · oldest first</option>
                <option value="listened_recent">Last listened · most recent</option>
                <option value="listened_oldest">Last listened · longest ago</option>
                <option value="price_desc">Lowest price · highest first</option>
                <option value="price_asc">Lowest price · lowest first</option>
              </select>
            </div>

            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
              className="mt-3 rounded-full bg-[var(--surface-alt)] px-4 py-2 text-sm font-semibold"
            >
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount} on)` : ""} {filtersOpen ? "▴" : "▾"}
            </button>

            {filtersOpen && facets.data && (
              <section
                aria-label="Filters"
                className="mt-3 grid grid-cols-2 gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-3 lg:grid-cols-4"
              >
                <FacetSelect
                  id="f-format"
                  label="Format"
                  value={format}
                  options={facets.data.formats}
                  onChange={(v) => { setFormat(v); setShown(PAGE); }}
                />
                <FacetSelect
                  id="f-desc"
                  label="Format detail (LP, Album…)"
                  value={formatDesc}
                  options={facets.data.formatDescriptions}
                  onChange={(v) => { setFormatDesc(v); setShown(PAGE); }}
                />
                <FacetSelect
                  id="f-genre"
                  label="Genre"
                  value={genre}
                  options={facets.data.genres}
                  onChange={(v) => { setGenre(v); setShown(PAGE); }}
                />
                <FacetSelect
                  id="f-style"
                  label="Style"
                  value={style}
                  options={facets.data.styles}
                  onChange={(v) => { setStyle(v); setShown(PAGE); }}
                />
                <FacetSelect
                  id="f-artist"
                  label="Artist"
                  value={artist}
                  options={facets.data.artists}
                  onChange={(v) => { setArtist(v); setShown(PAGE); }}
                />
                <FacetSelect
                  id="f-label"
                  label="Label"
                  value={label}
                  options={facets.data.labels}
                  onChange={(v) => { setLabel(v); setShown(PAGE); }}
                />
                <div>
                  <label htmlFor="f-year" className="text-xs font-semibold text-[var(--dim)]">
                    Year
                  </label>
                  <select
                    id="f-year"
                    value={year}
                    onChange={(e) => { setYear(Number(e.target.value)); setShown(PAGE); }}
                    className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2"
                  >
                    <option value={0}>Any year</option>
                    {facets.data.years.map((y) => (
                      <option key={y.value} value={y.value}>
                        {y.value} ({y.count})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="f-decade" className="text-xs font-semibold text-[var(--dim)]">
                    Decade
                  </label>
                  <select
                    id="f-decade"
                    value={decade}
                    onChange={(e) => { setDecade(Number(e.target.value)); setShown(PAGE); }}
                    className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2"
                  >
                    <option value={0}>Any decade</option>
                    {facets.data.decades.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.value}s ({d.count})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="f-listened" className="text-xs font-semibold text-[var(--dim)]">
                    Listening
                  </label>
                  <select
                    id="f-listened"
                    value={listened}
                    onChange={(e) => {
                      setListened(e.target.value as "all" | "never" | "stale");
                      setShown(PAGE);
                    }}
                    className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2"
                  >
                    <option value="all">Everything</option>
                    <option value="never">Never listened</option>
                    <option value="stale">Not listened in 6+ months</option>
                  </select>
                </div>
                {activeFilterCount > 0 && (
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="rounded-full bg-[var(--accent-soft)] px-4 py-2 text-sm font-semibold text-[var(--accent)]"
                    >
                      Clear all filters
                    </button>
                  </div>
                )}
              </section>
            )}

            <p className="mt-4 text-sm text-[var(--dim)]" role="status">
              {list.isPending
                ? "Digging through the crates…"
                : `${(list.data?.total ?? 0).toLocaleString("en-GB")} items`}
            </p>
            {list.error && (
              <p className="mt-2 text-sm text-[var(--drop)]">
                Couldn't load the collection. Pull to retry in a moment.
              </p>
            )}

            {groupByListened && !list.isPending ? (
              <>
                <ItemGrid
                  heading={`Listened (${listenedItems.length})`}
                  items={listenedItems.slice(0, shown)}
                  onSelect={setSelected}
                  onListenedToday={(i) =>
                    markListened.mutate({
                      instance_id: i.instance_id,
                      date: new Date().toISOString().slice(0, 10),
                    })
                  }
                />
                <ItemGrid
                  heading={`Never listened (${neverListened.length})`}
                  items={neverListened.slice(0, Math.max(0, shown - listenedItems.length))}
                  onSelect={setSelected}
                  onListenedToday={(i) =>
                    markListened.mutate({
                      instance_id: i.instance_id,
                      date: new Date().toISOString().slice(0, 10),
                    })
                  }
                />
              </>
            ) : (
              <ItemGrid
                items={visible}
                onSelect={setSelected}
                onListenedToday={(i) =>
                  markListened.mutate({
                    instance_id: i.instance_id,
                    date: new Date().toISOString().slice(0, 10),
                  })
                }
              />
            )}

            {items.length > shown && (
              <div className="mt-6 text-center">
                <button
                  type="button"
                  onClick={() => setShown((s) => s + PAGE)}
                  className="rounded-full bg-[var(--accent)] px-6 py-2.5 font-semibold text-white"
                >
                  Show more ({(items.length - shown).toLocaleString("en-GB")} left)
                </button>
              </div>
            )}
            {!list.isPending && items.length === 0 && (
              <p className="mt-10 text-center text-[var(--dim)]">
                Nothing in the crates matches that. Try clearing a filter or two.
              </p>
            )}
          </>
        )}
      </main>

      {selected && (
        <ItemDetail
          item={selected}
          onClose={() => setSelected(null)}
          onSaveListened={(date) => {
            markListened.mutate({ instance_id: selected.instance_id, date });
            setSelected({ ...selected, last_listened: date });
          }}
        />
      )}
    </div>
  );
}

function FacetSelect(props: {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; count: number }>;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label htmlFor={props.id} className="text-xs font-semibold text-[var(--dim)]">
        {props.label}
      </label>
      <select
        id={props.id}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2"
      >
        <option value="">Any</option>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.value} ({o.count})
          </option>
        ))}
      </select>
    </div>
  );
}

function ItemGrid(props: {
  heading?: string;
  items: Item[];
  onSelect: (i: Item) => void;
  onListenedToday: (i: Item) => void;
}) {
  if (props.items.length === 0 && !props.heading) return null;
  return (
    <section className="mt-4">
      {props.heading && (
        <h2 className="font-display mb-3 text-lg font-bold">{props.heading}</h2>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {props.items.map((item) => (
          <ItemCard key={item.instance_id} item={item} {...props} />
        ))}
      </div>
    </section>
  );
}

function ItemCard(props: { item: Item; onSelect: (i: Item) => void; onListenedToday: (i: Item) => void }) {
  const { item } = props;
  const delta =
    item.latest_price != null && item.prev_price != null ? item.latest_price - item.prev_price : null;
  return (
    <article className="flex flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <button
        type="button"
        onClick={() => props.onSelect(item)}
        aria-label={`Open details for ${item.artist} – ${item.title}`}
        className="block text-left"
      >
        {item.thumb ? (
          <img
            src={item.thumb}
            alt={`Cover of ${item.title} by ${item.artist}`}
            loading="lazy"
            className="aspect-square w-full object-cover"
          />
        ) : (
          <div className="flex aspect-square w-full items-center justify-center bg-[var(--surface-alt)] p-3 text-center">
            <span className="font-display text-sm font-bold">{item.title}</span>
          </div>
        )}
        <div className="p-2.5">
          <p className="font-display truncate text-sm font-bold leading-tight">{item.title}</p>
          <p className="truncate text-sm text-[var(--dim)]">{item.artist}</p>
          <p className="mt-1 font-mono text-xs text-[var(--dim)]">
            {item.format_names.join(" + ") || "—"}
            {item.year ? ` · ${item.year}` : ""}
          </p>
          <p className="mt-1 text-xs">
            <span className="font-mono font-semibold">{gbp(item.latest_price)}</span>
            {delta != null && delta !== 0 && (
              <span
                className="ml-1 font-mono"
                style={{ color: delta > 0 ? "var(--gain)" : "var(--drop)" }}
              >
                {delta > 0 ? "▲" : "▼"} {gbp(Math.abs(delta))}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-[var(--dim)]">{daysAgoLabel(item.last_listened)}</p>
        </div>
      </button>
      <div className="mt-auto px-2.5 pb-2.5">
        <button
          type="button"
          onClick={() => props.onListenedToday(item)}
          aria-label={`Mark ${item.title} by ${item.artist} as listened today`}
          className="w-full rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)]"
        >
          Listened today
        </button>
      </div>
    </article>
  );
}

function ItemDetail(props: {
  item: Item;
  onClose: () => void;
  onSaveListened: (date: string | null) => void;
}) {
  const { item } = props;
  const [date, setDate] = useState(item.last_listened ?? "");
  const history = useQuery({
    queryKey: ["price-history", item.release_id],
    queryFn: () => api.getItemPriceHistory({ release_id: item.release_id }),
  });
  const points = history.data?.points ?? [];
  const chartData = points
    .filter((p) => p.lowest_price != null || p.suggested_price != null)
    .map((p) => ({ date: p.date, lowest: p.lowest_price, suggested: p.suggested_price }));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${item.artist} – ${item.title}`}
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-[var(--surface)] p-4 sm:rounded-2xl">
        <div className="flex gap-4">
          {item.cover_image || item.thumb ? (
            <img
              src={item.cover_image || item.thumb}
              alt={`Cover of ${item.title} by ${item.artist}`}
              className="h-28 w-28 shrink-0 rounded-[var(--radius)] object-cover"
            />
          ) : (
            <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-[var(--radius)] bg-[var(--surface-alt)] p-2 text-center">
              <span className="font-display text-xs font-bold">{item.title}</span>
            </div>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-xl font-extrabold leading-tight">{item.title}</h2>
            <p className="text-base">{item.artist}</p>
            <p className="mt-1 font-mono text-xs text-[var(--dim)]">
              {item.formats
                .map((f) => `${f.name}${f.descriptions.length ? ` · ${f.descriptions.join(", ")}` : ""}`)
                .join(" + ")}
            </p>
            <p className="font-mono text-xs text-[var(--dim)]">
              {item.labels.map((l) => `${l.name}${l.catno ? ` · ${l.catno}` : ""}`).join(" / ")}
              {item.year ? ` · ${item.year}` : ""}
            </p>
            <p className="mt-1 text-xs text-[var(--dim)]">
              {[...item.genres, ...item.styles].join(" · ")}
            </p>
            <a
              href={item.discogs_url}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-block font-semibold text-[var(--accent)] underline"
            >
              View on Discogs ↗
            </a>
          </div>
        </div>

        <section aria-label="Last listened" className="mt-5 rounded-[var(--radius)] bg-[var(--surface-alt)] p-3">
          <h3 className="font-display text-sm font-bold">Last listened</h3>
          <p className="mt-0.5 text-sm text-[var(--dim)]">
            {item.last_listened ? `${fmtDate(item.last_listened)} — ${daysAgoLabel(item.last_listened).toLowerCase()}` : "Not marked yet"}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="listened-date">
              Last listened date
            </label>
            <input
              id="listened-date"
              type="date"
              value={date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2"
            />
            <button
              type="button"
              disabled={!date}
              onClick={() => props.onSaveListened(date || null)}
              className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              Save date
            </button>
            <button
              type="button"
              onClick={() => props.onSaveListened(new Date().toISOString().slice(0, 10))}
              className="rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-semibold"
            >
              Today
            </button>
            {item.last_listened && (
              <button
                type="button"
                onClick={() => {
                  setDate("");
                  props.onSaveListened(null);
                }}
                className="rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-semibold text-[var(--drop)]"
              >
                Clear
              </button>
            )}
          </div>
        </section>

        <section aria-label="Price history" className="mt-5">
          <h3 className="font-display text-sm font-bold">Prices on Discogs (GBP)</h3>
          <p className="mt-0.5 text-sm">
            Lowest for sale: <span className="font-mono font-semibold">{gbp(item.latest_price)}</span>
            {item.latest_num_for_sale != null && (
              <span className="text-[var(--dim)]"> · {item.latest_num_for_sale} for sale</span>
            )}
            <br />
            Suggested price (Near Mint):{" "}
            <span className="font-mono font-semibold">{gbp(item.latest_suggested)}</span>
            {item.latest_price_date && (
              <span className="text-[var(--dim)]"> · {fmtDate(item.latest_price_date)}</span>
            )}
          </p>
          {history.isPending ? (
            <p className="mt-2 text-sm text-[var(--dim)]">Loading price history…</p>
          ) : chartData.length > 1 ? (
            <div className="mt-2 h-44" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => fmtDate(d)} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => `£${v}`} width={48} />
                  <Tooltip
                    formatter={(v, name) => [
                      gbp(typeof v === "number" ? v : null),
                      name === "suggested" ? "Suggested price (Near Mint)" : "Lowest for sale",
                    ]}
                    labelFormatter={(d) => fmtDate(String(d))}
                  />
                  <Line type="monotone" dataKey="lowest" stroke="var(--accent)" strokeWidth={2} dot={false} connectNulls />
                  <Line type="monotone" dataKey="suggested" stroke="var(--gain)" strokeWidth={2} dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : chartData.length === 1 ? (
            <p className="mt-2 text-sm text-[var(--dim)]">
              One snapshot so far ({fmtDate(chartData[0]?.date ?? "")}) — the line builds up with each daily 3pm check.
            </p>
          ) : (
            <p className="mt-2 text-sm text-[var(--dim)]">
              No price snapshot yet — the first daily 3pm check will start this record's history.
            </p>
          )}
          {points.length > 0 && (
            <ul className="mt-2 max-h-40 overflow-y-auto text-sm">
              {[...points].reverse().slice(0, 30).map((p) => (
                <li
                  key={p.date}
                  className="flex justify-between border-b border-[var(--border)] py-1.5 last:border-0"
                >
                  <span>{fmtDate(p.date)}</span>
                  <span className="font-mono">
                    {gbp(p.lowest_price)}
                    {p.suggested_price != null && (
                      <span className="text-[var(--dim)]"> · sugg. {gbp(p.suggested_price)}</span>
                    )}
                    {p.num_for_sale != null && (
                      <span className="text-[var(--dim)]"> · {p.num_for_sale} for sale</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <button
          type="button"
          onClick={props.onClose}
          className="mt-5 w-full rounded-full bg-[var(--surface-alt)] px-4 py-2.5 font-semibold"
        >
          Close
        </button>
      </div>
    </div>
  );
}

function ValueView(props: {
  points: Array<{
    date: string;
    total: number;
    priced_items: number;
    suggested_total: number;
    suggested_items: number;
  }>;
  discogsValues: Array<{
    date: string;
    minimum: number | null;
    median: number | null;
    maximum: number | null;
  }>;
  loading: boolean;
  error: string | null;
}) {
  const { points } = props;
  const first = points[0];
  const last = points[points.length - 1];
  const change = first && last && points.length > 1 ? last.total - first.total : null;
  return (
    <section aria-label="Collection value over time" className="mt-5">
      <h2 className="font-display text-xl font-extrabold">Collection value over time</h2>
      <p className="mt-1 max-w-prose text-sm text-[var(--dim)]">
        Two sums from the daily 3pm snapshot: the lowest for-sale price on Discogs (GBP) for every
        item, and the suggested price (Near Mint, from Discogs sales history). Below them sit
        Discogs' own collection value totals — minimum, median and maximum — recorded whenever
        they're fetched.
      </p>
      {props.loading ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Loading…</p>
      ) : props.error ? (
        <p className="mt-4 text-sm text-[var(--drop)]">Couldn't load the value history.</p>
      ) : points.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--dim)]">
          No snapshots yet — the first daily 3pm price check will start the line.
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
            <div>
              <p className="font-display text-2xl font-extrabold">{gbp(last?.total)}</p>
              <p className="text-xs text-[var(--dim)]">
                latest · {last ? fmtDate(last.date) : ""} · {last?.priced_items} items priced
              </p>
            </div>
            {last && last.suggested_items > 0 && (
              <div>
                <p className="font-display text-2xl font-extrabold">{gbp(last.suggested_total)}</p>
                <p className="text-xs text-[var(--dim)]">
                  suggested (Near Mint) total · {last.suggested_items} items priced
                </p>
              </div>
            )}
            {change != null && (
              <div>
                <p
                  className="font-display text-2xl font-extrabold"
                  style={{ color: change >= 0 ? "var(--gain)" : "var(--drop)" }}
                >
                  {change >= 0 ? "+" : "−"}
                  {gbp(Math.abs(change))}
                </p>
                <p className="text-xs text-[var(--dim)]">since {first ? fmtDate(first.date) : ""}</p>
              </div>
            )}
          </div>
          {points.length > 1 ? (
            <div className="mt-4 h-64" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => fmtDate(d)} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v: number) => `£${v.toLocaleString("en-GB")}`}
                    width={64}
                    domain={["auto", "auto"]}
                  />
                  <Tooltip
                    formatter={(v, name) => [
                      gbp(typeof v === "number" ? v : null),
                      name === "suggested_total" ? "Suggested (Near Mint) total" : "Total lowest for sale",
                    ]}
                    labelFormatter={(d) => fmtDate(String(d))}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="var(--accent)"
                    fill="var(--accent)"
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="suggested_total"
                    stroke="var(--gain)"
                    fill="var(--gain)"
                    fillOpacity={0.12}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="mt-3 text-sm text-[var(--dim)]">
              One snapshot so far — the chart draws itself as the daily checks come in.
            </p>
          )}
          <ul className="mt-4 text-sm">
            {[...points].reverse().map((p) => (
              <li
                key={p.date}
                className="flex justify-between border-b border-[var(--border)] py-2 last:border-0"
              >
                <span>{fmtDate(p.date)}</span>
                <span className="font-mono">
                  {gbp(p.total)} <span className="text-[var(--dim)]">· {p.priced_items} priced</span>
                  {p.suggested_items > 0 && (
                    <span className="text-[var(--dim)]"> · sugg. {gbp(p.suggested_total)}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {props.discogsValues.length > 0 && (
        <section aria-label="Discogs collection value" className="mt-6">
          <h3 className="font-display text-base font-bold">Discogs collection value (GBP)</h3>
          <ul className="mt-2 text-sm">
            {[...props.discogsValues].reverse().map((v) => (
              <li
                key={v.date}
                className="flex flex-wrap justify-between gap-x-4 border-b border-[var(--border)] py-2 last:border-0"
              >
                <span>{fmtDate(v.date)}</span>
                <span className="font-mono">
                  min {gbp(v.minimum)} · <strong>median {gbp(v.median)}</strong> · max {gbp(v.maximum)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

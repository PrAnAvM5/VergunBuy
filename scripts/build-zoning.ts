/**
 * Builds the old zoning plans (Ruimtelijke Plannen) for the whole municipality of Woensdrecht
 * into one file, so the check can read them from the site instead of asking the zoning service
 * plan by plan for every home. These plans are frozen since the Omgevingswet (2024): the file only
 * needs rebuilding if the municipality changes one through the omgevingsplan.
 *
 *   RP_API_KEY=... pnpm tsx scripts/build-zoning.ts [--write]
 *
 * Asks the zoning service exactly what our server asks for one plot, for the municipality's
 * outline (convex hull plus 100 m) instead. Prints how large the result is; with --write it is
 * saved to apps/web/public/zoning/woensdrecht.json.
 */
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  assessExclusions,
  regionOf,
  safeClip,
  Tracer,
  zoningOnPlot,
  type Region,
} from "@vergunbuy/engine";
import {
  buildPlotContext,
  findAddress,
  fixtureFetch,
  tilesForBox,
  ZONING_MARGIN_M,
  ZONING_TILE_M,
  zoningFromTiles,
  type ZoningIndex,
  type ZoningTile,
  type ZoningTileObject,
} from "@vergunbuy/data";
import { createRp } from "../apps/api/src/rp.ts";

const key = process.env.RP_API_KEY;
if (!key) throw new Error("RP_API_KEY is not set");
const write = process.argv.includes("--write");
const summary = (line: string) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
};

type Pt = [number, number];
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;

/** Woensdrecht's outline from the national administrative boundaries (PDOK). */
async function municipality(): Promise<Pt[]> {
  const crs = "http://www.opengis.net/def/crs/EPSG/0/28992";
  const u = new URL(
    "https://api.pdok.nl/kadaster/bestuurlijkegebieden/ogc/v1/collections/gemeentegebied/items",
  );
  u.searchParams.set("f", "json");
  u.searchParams.set("crs", crs);
  u.searchParams.set("bbox-crs", crs);
  u.searchParams.set("bbox", "81000,383000,81010,383010"); // Hoogerheide
  const res = await fetch(u, { headers: { accept: "application/geo+json" } });
  if (!res.ok) throw new Error(`administrative boundaries: ${res.status}`);
  const body = (await res.json()) as {
    features: {
      properties: Record<string, unknown>;
      geometry: { type: string; coordinates: unknown };
    }[];
  };
  const f = body.features.find((x) => /woensdrecht/i.test(JSON.stringify(x.properties)));
  if (!f) throw new Error("Woensdrecht not found in the administrative boundaries");
  const rings =
    f.geometry.type === "Polygon"
      ? (f.geometry.coordinates as Pt[][])
      : (f.geometry.coordinates as Pt[][][]).flat();
  return rings.flat();
}

/** Convex hull (monotone chain), grown outward by m metres. */
function hull(points: Pt[], m: number): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2)!, lower.at(-1)!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2)!, upper.at(-1)!, q) <= 0) upper.pop();
    upper.push(q);
  }
  const h = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  const cx = h.reduce((s, q) => s + q[0], 0) / h.length;
  const cy = h.reduce((s, q) => s + q[1], 0) / h.length;
  return h.map(([x, y]) => {
    const d = Math.hypot(x - cx, y - cy) || 1;
    return [x + ((x - cx) / d) * m, y + ((y - cy) / d) * m] as Pt;
  });
}

const started = Date.now();
const outline = await municipality();
const ring = hull(outline, 100);
summary(
  `Municipality outline: ${outline.length} points; search area: hull of ${ring.length} points.`,
);

// The zoning service searches at most 99 km² at a time: the area is cut into 4 × 4 km squares,
// each clipped to the hull, and the answers merged (plans and objects counted once).
function clipConvex(subject: Pt[], clip: Pt[]): Pt[] {
  let out = subject;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    const inside = (p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
    const cut = (p: Pt, q: Pt): Pt => {
      const a1 = b[1] - a[1];
      const b1 = a[0] - b[0];
      const c1 = a1 * a[0] + b1 * a[1];
      const a2 = q[1] - p[1];
      const b2 = p[0] - q[0];
      const c2 = a2 * p[0] + b2 * p[1];
      const det = a1 * b2 - a2 * b1;
      return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
    };
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j]!;
      const q = input[(j + 1) % input.length]!;
      if (inside(q)) {
        if (!inside(p)) out.push(cut(p, q));
        out.push(q);
      } else if (inside(p)) out.push(cut(p, q));
    }
    if (!out.length) break;
  }
  return out;
}
const areaOf = (r: Pt[]) =>
  Math.abs(
    r.reduce(
      (s, p, i) => s + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1],
      0,
    ),
  ) / 2;
// The hull from monotone chain runs counter-clockwise, as the clip expects.
const SQ = 4000;
const xs = ring.map((p) => p[0]);
const ys = ring.map((p) => p[1]);
const tiles: Pt[][] = [];
for (let x = Math.floor(Math.min(...xs) / SQ) * SQ; x < Math.max(...xs); x += SQ)
  for (let y = Math.floor(Math.min(...ys) / SQ) * SQ; y < Math.max(...ys); y += SQ) {
    const t = clipConvex(
      [
        [x, y],
        [x + SQ, y],
        [x + SQ, y + SQ],
        [x, y + SQ],
      ],
      ring,
    );
    if (t.length >= 3 && areaOf(t) > 1) tiles.push(t);
  }
summary(`Searching ${tiles.length} squares of at most ${SQ / 1000} × ${SQ / 1000} km.`);

const rp = createRp({ key, maxPages: 400, concurrency: 4, timeoutMs: 60_000 });
type Answer = {
  complete: boolean;
  plans: { id: string; name: string; authority: string | null }[];
  objects: { planId: string; id: string; kind: string; geometry: unknown }[];
  errors?: unknown[];
};
const answer: Answer = { complete: true, plans: [], objects: [] };
const seenPlans = new Set<string>();
const seenObjects = new Set<string>();
for (const [i, t] of tiles.entries()) {
  const a = (await rp.zoningForPlot(t)) as Answer;
  if (!a.complete) {
    answer.complete = false;
    (answer.errors ??= []).push(...(a.errors ?? [`square ${i} incomplete`]));
  }
  for (const p of a.plans)
    if (!seenPlans.has(p.id)) {
      seenPlans.add(p.id);
      answer.plans.push(p);
    }
  for (const o of a.objects) {
    const k = `${o.planId}|${o.kind}|${o.id}`;
    if (!seenObjects.has(k)) {
      seenObjects.add(k);
      answer.objects.push(o);
    }
  }
  console.log(
    `square ${i + 1}/${tiles.length}: ${a.plans.length} plans, ${a.objects.length} objects`,
  );
}

// --- Tiles -------------------------------------------------------------------------------------
type Geo = { type: string; coordinates: unknown } | null;
/** The parts of a (Multi)Polygon, each as open outer ring and holes. */
const partsOf = (g: Geo): { o: Pt[]; h: Pt[][] }[] => {
  const open = (r: Pt[]) => r.slice(0, -1);
  const polys = !g
    ? []
    : g.type === "Polygon"
      ? [g.coordinates as Pt[][]]
      : g.type === "MultiPolygon"
        ? (g.coordinates as Pt[][][])
        : [];
  return polys
    .filter((p) => (p[0]?.length ?? 0) >= 4)
    .map((p) => ({ o: open(p[0]!), h: p.slice(1).map(open) }));
};
const allCoords = (v: unknown): Pt[] =>
  Array.isArray(v) && typeof v[0] === "number"
    ? [v as Pt]
    : Array.isArray(v)
      ? v.flatMap(allCoords)
      : [];
const r2 = (v: number) => Math.round(v * 100) / 100;
const T = ZONING_TILE_M;
const tileObjects = new Map<string, ZoningTileObject[]>();
// Only tiles that reach into the searched area: a lookup outside it asks the service anyway.
const usable = new Set<string>();
{
  const hx = ring.map((p) => p[0]);
  const hy = ring.map((p) => p[1]);
  for (const key of tilesForBox(
    [Math.min(...hx), Math.min(...hy), Math.max(...hx), Math.max(...hy)],
    T,
  )) {
    const [tx, ty] = key.split("_").map(Number) as [number, number];
    const sq: Pt[] = [
      [tx * T, ty * T],
      [(tx + 1) * T, ty * T],
      [(tx + 1) * T, (ty + 1) * T],
      [tx * T, (ty + 1) * T],
    ];
    if (clipConvex(sq, ring).length >= 3) usable.add(key);
  }
}
const planById = new Map(
  answer.plans.map((p) => [
    p.id,
    { id: p.id, name: p.name, date: (p as { date?: string | null }).date ?? null },
  ]),
);
// Each plan's own area: the service answers for plans whose area reaches the plot, also when
// none of their objects do (an umbrella plan with rules only). Stored as objects of kind "_plan".
const planAreas: {
  planId: string;
  id: string;
  kind: string;
  type: null;
  name: string;
  mainGroup: null;
  geometry: Geo;
}[] = [];
{
  const BASE = "https://ruimte.omgevingswet.overheid.nl/ruimtelijke-plannen/api/opvragen/v4";
  let failed = 0;
  for (const p of answer.plans) {
    const res = await fetch(`${BASE}/plannen/${encodeURIComponent(p.id)}?expand=geometrie`, {
      headers: {
        "x-api-key": key!,
        accept: "application/hal+json, application/json",
        "accept-crs": "epsg:28992",
      },
      signal: AbortSignal.timeout(60_000),
    }).catch(() => null);
    const body = res?.ok
      ? ((await res.json().catch(() => null)) as { geometrie?: Geo } | null)
      : null;
    if (body?.geometrie)
      planAreas.push({
        planId: p.id,
        id: p.id,
        kind: "_plan",
        type: null,
        name: p.name,
        mainGroup: null,
        geometry: body.geometrie,
      });
    else failed++;
  }
  summary(
    `Plan areas: ${planAreas.length} of ${answer.plans.length}${failed ? ` (${failed} without an area)` : ""}.`,
  );
}
for (const o of [
  ...(answer.objects as unknown as {
    planId: string;
    id: string;
    kind: string;
    type: string | null;
    name: string;
    mainGroup: string | null;
    geometry: Geo;
  }[]),
  ...planAreas,
]) {
  const pts = allCoords(o.geometry?.coordinates);
  if (!pts.length) continue;
  const bx = [
    Math.min(...pts.map((p) => p[0])),
    Math.min(...pts.map((p) => p[1])),
    Math.max(...pts.map((p) => p[0])),
    Math.max(...pts.map((p) => p[1])),
  ] as [number, number, number, number];
  const parts = partsOf(o.geometry);
  for (const key of tilesForBox(bx, T)) {
    if (!usable.has(key)) continue;
    const [tx, ty] = key.split("_").map(Number) as [number, number];
    const sq: Region = regionOf([
      [tx * T, ty * T],
      [(tx + 1) * T, ty * T],
      [(tx + 1) * T, (ty + 1) * T],
      [tx * T, (ty + 1) * T],
    ]);
    const r: ZoningTileObject["r"] = [];
    const rr = (ring: readonly (readonly [number, number])[]) =>
      ring.map((q) => [r2(q[0]), r2(q[1])] as [number, number]);
    if (parts.length) {
      for (const [j, part] of parts.entries()) {
        const shape: Region = [
          {
            outer: part.o.map((q) => [q[0], q[1]] as const),
            holes: part.h.map((h) => h.map((q) => [q[0], q[1]] as const)),
          },
        ];
        for (const piece of safeClip(shape, sq, "intersection")) {
          if (piece.outer.length < 3) continue;
          r.push({
            j,
            o: rr(piece.outer),
            ...(piece.holes.length ? { h: piece.holes.map(rr) } : {}),
          });
        }
      }
      if (!r.length) continue; // the bounding box reaches the tile, the shape does not
    }
    const list = tileObjects.get(key) ?? [];
    list.push({ p: o.planId, i: o.id, k: o.kind, t: o.type, n: o.name, m: o.mainGroup, r });
    tileObjects.set(key, list);
  }
}
const plansWithZones = new Set(
  (answer.objects as unknown as { planId: string; kind: string }[])
    .filter((o) => o.kind === "bestemmingsvlakken")
    .map((o) => o.planId),
);
const tileFiles = new Map<string, ZoningTile>();
for (const [key, objects] of tileObjects) {
  const plans = [...new Set(objects.map((o) => o.p))].map((id) => ({
    ...(planById.get(id) ?? { id, name: id, date: null }),
    ...(plansWithZones.has(id) ? { z: true } : {}),
  }));
  tileFiles.set(key, { plans, objects });
}
const sizes = [...tileFiles.values()].map((t) => JSON.stringify(t).length).sort((a, b) => a - b);
const kb = (n: number) => `${Math.round(n / 1024)} KB`;
summary("");
summary(`## Tiles of ${T} m`);
summary(`- ${tileFiles.size} tiles, ${mb(sizes.reduce((a, b) => a + b, 0))} in all`);
summary(
  `- per tile: median ${kb(sizes[Math.floor(sizes.length / 2)] ?? 0)}, 90% under ${kb(sizes[Math.floor(sizes.length * 0.9)] ?? 0)}, largest ${kb(sizes.at(-1) ?? 0)}`,
);
summary(
  `- largest gzipped: ${kb(gzipSync(JSON.stringify([...tileFiles.values()].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)[0] ?? {})).length)}`,
);

// --- Same answer as the live service? The 60 recorded homes ----------------------------------------
{
  const dir = "apps/web/public/validation";
  let n = 0;
  let same = 0;
  let planDiffs = 0;
  const diffs: string[] = [];
  for (const run of readdirSync(dir).filter((d) => !d.endsWith(".json")))
    for (const f of readdirSync(`${dir}/${run}`).filter((x) => x.endsWith(".json.gz.bin"))) {
      const rec = JSON.parse(gunzipSync(readFileSync(`${dir}/${run}/${f}`)).toString()) as Record<
        string,
        unknown
      >;
      for (const b of Object.values(rec))
        if (b && typeof b === "object") (b as { links?: unknown }).links = [];
      const doc = (rec.locatieserver as { response: { docs: Record<string, unknown>[] } }).response
        .docs[0]!;
      const fetchFn = fixtureFetch(rec as never);
      const t = new Tracer();
      try {
        const address = await t.step("address", "Address", (c) =>
          findAddress(
            { postcode: String(doc.postcode), number: Number(doc.huisnummer) },
            c,
            fetchFn,
          ),
        );
        const ctx = await buildPlotContext(address, t, fetchFn);
        if (ctx.legal.zoning.status !== "complete") continue;
        const xs = ctx.plot.outline.map((p) => p[0]);
        const ys = ctx.plot.outline.map((p) => p[1]);
        const m = ZONING_MARGIN_M;
        const box: [number, number, number, number] = [
          Math.min(...xs) - m,
          Math.min(...ys) - m,
          Math.max(...xs) + m,
          Math.max(...ys) + m,
        ];
        const tiles = tilesForBox(box, T).flatMap((k) =>
          tileFiles.has(k) ? [tileFiles.get(k)!] : [],
        );
        const z = zoningFromTiles(box, tiles);
        const fromFile = assessExclusions(ctx.plot.outline, { ...ctx.legal, zoning: z });
        const live = ctx.legal.exclusions;
        const atPlot = (zz: typeof z) =>
          [
            ...new Set(
              zz.objects
                .filter((o) => zoningOnPlot(o, ctx.plot.outline).length > 0)
                .map((o) => `${o.kind}:${o.name}`),
            ),
          ]
            .sort()
            .join(", ");
        n++;
        const a = live.map((e) => `${e.ruleId}=${e.state}`).join(" ");
        const b = fromFile.map((e) => `${e.ruleId}=${e.state}`).join(" ");
        const plansOf = (zz: typeof z) =>
          zz.plans
            .map((p) => p.id)
            .sort()
            .join(",");
        if (plansOf(z) !== plansOf(ctx.legal.zoning)) planDiffs++;
        if (a === b && atPlot(z) === atPlot(ctx.legal.zoning)) same++;
        else
          diffs.push(
            `${f.replace(".json.gz.bin", "")}: exclusions ${a === b ? "same" : `live [${a}] file [${b}]`}; on plot ${atPlot(ctx.legal.zoning) === atPlot(z) ? "same" : `live [${atPlot(ctx.legal.zoning)}] file [${atPlot(z)}]`}`,
          );
      } catch (e) {
        diffs.push(`${f}: ${String(e).slice(0, 120)}`);
      }
    }
  summary("");
  summary(`## Check against the recorded answers`);
  summary(`- ${same} of ${n} homes: the same exclusions and the same plan objects on the plot`);
  summary(`- ${n - planDiffs} of ${n} homes: the same list of binding plans`);
  for (const d of diffs.slice(0, 15)) summary(`  - ${d}`);
}

// Coordinates to the centimetre: the check works in metres and plot maps are not more exact.
const round = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(round) : typeof v === "number" ? Math.round(v * 100) / 100 : v;
for (const o of answer.objects) {
  const g = o.geometry as { coordinates?: unknown } | null;
  if (g?.coordinates) g.coordinates = round(g.coordinates);
}
const file = {
  municipality: "Woensdrecht",
  builtAt: new Date().toISOString(),
  source: "Ruimtelijke Plannen API v4 (binding plans in force)",
  searchArea: ring.map((q) => round(q)),
  ...answer,
};
const json = JSON.stringify(file);
const gz = gzipSync(json, { level: 9 });
const byKind: Record<string, number> = {};
for (const o of answer.objects) byKind[o.kind] = (byKind[o.kind] ?? 0) + 1;
const byAuthority: Record<string, number> = {};
for (const p of answer.plans)
  byAuthority[p.authority ?? "?"] = (byAuthority[p.authority ?? "?"] ?? 0) + 1;
summary("");
summary(`## Zoning file for Woensdrecht`);
summary(
  `- complete: ${answer.complete}${answer.errors ? ` (${answer.errors.length} errors)` : ""}`,
);
summary(
  `- binding plans: ${answer.plans.length} (${Object.entries(byAuthority)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ")})`,
);
summary(
  `- plan objects: ${answer.objects.length} (${Object.entries(byKind)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ")})`,
);
summary(`- size: ${mb(json.length)} as JSON, ${mb(gz.length)} gzipped (what a browser downloads)`);
if (answer.errors) summary(`- first error: ${JSON.stringify(answer.errors[0]).slice(0, 600)}`);
summary(`- built in ${Math.round((Date.now() - started) / 1000)} s`);
if (write) {
  const out = "apps/web/public/zoning/woensdrecht";
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const [key, t] of tileFiles) writeFileSync(`${out}/${key}.json`, JSON.stringify(t));
  const index: ZoningIndex = {
    municipality: "Woensdrecht",
    builtAt: file.builtAt,
    tileM: T,
    area: ring.map(([x, y]) => [r2(x), r2(y)]),
    tiles: [...tileFiles.keys()].sort(),
  };
  writeFileSync(`${out}/index.json`, JSON.stringify(index));
  summary(`- written: ${out}/ (${tileFiles.size} tiles and index.json)`);
}

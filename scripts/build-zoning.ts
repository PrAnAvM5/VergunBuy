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
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createRp } from "../apps/api/src/rp.ts";

const key = process.env.RP_API_KEY;
if (!key) throw new Error("RP_API_KEY is not set");
const write = process.argv.includes("--write");
const summary = (line: string) => {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
};

type Pt = [number, number];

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
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`;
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
  mkdirSync("apps/web/public/zoning", { recursive: true });
  writeFileSync("apps/web/public/zoning/woensdrecht.json", json);
  summary(`- written to apps/web/public/zoning/woensdrecht.json`);
}

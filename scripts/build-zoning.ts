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

const rp = createRp({ key, maxPages: 400, concurrency: 4, timeoutMs: 60_000 });
const answer = (await rp.zoningForPlot(ring)) as {
  complete: boolean;
  plans: { id: string; name: string; authority: string | null }[];
  objects: { planId: string; kind: string; geometry: unknown }[];
  errors?: unknown[];
};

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

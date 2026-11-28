/**
 * Back-yard study: the municipal back-yard rule (ruleBackYard) against the engine's own back yard
 * (backYard) on every recorded pilot home. Writes apps/web/public/pilot/backyard.json for the
 * pilot dashboard viewer. Same recordings in, same numbers out.
 *
 *   npx tsx scripts/backyard-study.ts
 */
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  legacyBackYard,
  CARPORT_PRESETS,
  safeClip,
  options,
  prepare,
  rectangle,
  regionArea,
  regionContains,
  ruleBackYard,
  RuleSet,
  Tracer,
  type Point,
  type Polygon,
  type Region,
} from "@vergunbuy/engine";
import { buildPlotContext, carportSite, findAddress, fixtureFetch } from "@vergunbuy/data";

type Json = Record<string, unknown>;
const rules = RuleSet.parse(
  JSON.parse(readFileSync("rulesets/woensdrecht/carport/2026-11-24.json", "utf8")),
);
const freshness = {
  current: { inForce: [], drafts: [] },
  checkedAt: new Date().toISOString(),
  source: "snapshot" as const,
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const pt = (p: Point) => [r2(p[0]), r2(p[1])];
const ring = (p: Polygon) => p.map(pt);
const reg = (r: Region) => r.map((x) => ({ o: ring(x.outer), h: x.holes.map(ring) }));
const area = (r: Region) => Math.round(regionArea(r) * 10) / 10;
const slug = (d: Json) =>
  String(d.weergavenaam)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Sample points inside a rectangle (its own frame), as the engine's back-yard check does. */
function inside(r: Polygon, region: Region, house: Polygon[]): boolean {
  const [p0, p1, , p3] = r as [Point, Point, Point, Point];
  for (let j = 0; j <= 10; j++)
    for (let i = 0; i <= 6; i++) {
      const a = Math.min(0.995, Math.max(0.005, i / 6));
      const b = Math.min(0.995, Math.max(0.005, j / 10));
      const p: Point = [
        p0[0] + (p1[0] - p0[0]) * a + (p3[0] - p0[0]) * b,
        p0[1] + (p1[1] - p0[1]) * a + (p3[1] - p0[1]) * b,
      ];
      if (
        !regionContains(region, p) &&
        !house.some((h) => regionContains([{ outer: h, holes: [] }], p))
      )
        return false;
    }
  return true;
}

/**
 * What lies beyond each 0.5 m of the plot boundary, looking up to 2 m outward (strict: a road
 * found within 2 m counts, so a misaligned street still makes a front or side).
 */

async function study(rec: Json, file: string): Promise<Json> {
  for (const b of Object.values(rec)) if (b && typeof b === "object") (b as Json).links = [];
  const docs = (rec.locatieserver as { response: { docs: Json[] } }).response.docs;
  const doc = docs.find((x) => slug(x) === file) ?? docs[0]!;
  const addition = `${String(doc.huisletter ?? "")}${String(doc.huisnummertoevoeging ?? "")}`;
  const fetchFn = fixtureFetch(rec as never);
  const t = new Tracer();
  const address = await t.step("address", "Address", (c) =>
    findAddress(
      {
        postcode: String(doc.postcode),
        number: Number(doc.huisnummer),
        ...(addition ? { addition } : {}),
      },
      c,
      fetchFn,
    ),
  );
  const ctx = await buildPlotContext(address, t, fetchFn);
  const { site, gate } = carportSite(ctx, rules, freshness);
  if (!site) return { address: String(doc.weergavenaam), gate };
  // The same edges the engine now uses (2 m probe, ditch rule).
  const wide = site.edges ?? [];
  // "engine" = the old construction the model replaces, kept for comparison.
  const engine = legacyBackYard(site);
  const model = ruleBackYard({
    plot: site.plot,
    house: site.house.map((h) => h.outline),
    edges: wide,
    ...(ctx.frame && ctx.frame.method !== "none" ? {} : { addressDir: null }),
  });
  const engineOnly = model.back.length
    ? safeClip(engine.region, model.back, "difference")
    : engine.region;
  const modelOnly = safeClip(model.back, engine.region, "difference");
  const prep = prepare(site);
  const houses = site.house.map((h) => h.outline);
  const spots = (["single", "double"] as const).flatMap((size) =>
    options(prep, CARPORT_PRESETS[size], 3).map((o, i) => {
      const r = rectangle(o.placement);
      return {
        size,
        n: i + 1,
        rect: ring(r),
        colour: o.verdict.colour,
        engineCheck: o.verdict.checks.find((c) => c.id === "back-yard")?.outcome ?? null,
        inEngine: inside(r, engine.region, houses),
        inModel: model.back.length ? inside(r, model.back, houses) : false,
        inReadings: model.readings.map((rd) => inside(r, rd.back, houses)),
      };
    }),
  );
  return {
    address: String(doc.weergavenaam),
    front: { method: ctx.frame?.method ?? "none", site: site.front },
    buildingsQuality: site.quality?.buildings ?? null,
    plot: ring(site.plot),
    house: houses.map(ring),
    others: site.buildings.filter((b) => b.onPlot).map((b) => ring(b.outline)),
    edges: wide.map((e) => {
      const n = site.plot.length;
      const a = site.plot[e.edge]!;
      const b = site.plot[(e.edge + 1) % n]!;
      const p = (f: number): Point => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      return { a: pt(p(e.from)), b: pt(p(e.to)), kind: e.kind };
    }),
    engine: {
      back: reg(engine.region),
      lineY: engine.frontLineY === null ? null : r2(engine.frontLineY),
      method: engine.method,
      area: area(engine.region),
    },
    model: {
      status: model.status,
      notes: model.notes,
      back: reg(model.back),
      area: area(model.back),
      readings: model.readings.map((rd) => ({
        basis: rd.basis,
        wall: rd.wall.map(pt),
        angleDeg: rd.angleDeg,
        line: rd.line.map(pt),
        exits: rd.exits.map(pt),
        sideLines: rd.sideLines.map((l) => l.map(pt)),
        back: reg(rd.back),
        area: area(rd.back),
        pieces: rd.pieces
          .filter((p) => p.role)
          .map((p) => ({ pts: p.pts.map(pt), role: p.role, kind: p.kind, lengthM: r2(p.lengthM) })),
        notes: rd.notes,
      })),
    },
    probe: (() => {
      const m = (es: { edge: number; from: number; to: number; kind: string }[]) => {
        const o: Record<string, number> = {};
        for (const e of es) {
          const a = ctx.plot.outline[e.edge]!;
          const b = ctx.plot.outline[(e.edge + 1) % ctx.plot.outline.length]!;
          o[e.kind] = r2((o[e.kind] ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]) * (e.to - e.from));
        }
        return o;
      };
      return { narrow: m(ctx.edges), wide: m(wide), publicSides: site.publicSides };
    })(),
    diff: {
      modelOnly: reg(modelOnly),
      engineOnly: reg(engineOnly),
      modelOnlyM2: area(modelOnly),
      engineOnlyM2: area(engineOnly),
    },
    spots,
  };
}

const dir = process.env.PILOT_RECORDINGS ?? "apps/web/public/validation";
const homes: Record<string, Json> = {};
for (const run of readdirSync(dir)
  .filter((d) => !d.endsWith(".json"))
  .sort())
  for (const f of readdirSync(`${dir}/${run}`)
    .filter((x) => x.endsWith(".json.gz.bin"))
    .sort()) {
    const id = f.replace(/\.json\.gz\.bin$/, "");
    const rec = JSON.parse(gunzipSync(readFileSync(`${dir}/${run}/${f}`)).toString()) as Json;
    try {
      homes[id] = await study(rec, id);
    } catch (e) {
      homes[id] = { error: String(e instanceof Error ? e.message : e).slice(0, 200) };
    }
    process.stdout.write(".");
  }
let sha = "unknown";
try {
  sha = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
} catch {
  // not a git checkout
}
const out = process.env.BACKYARD_OUT ?? "apps/web/public/pilot/backyard.json";
writeFileSync(out, JSON.stringify({ commit: sha, at: new Date().toISOString(), homes }));
console.log(`\n${Object.keys(homes).length} homes → ${out}`);

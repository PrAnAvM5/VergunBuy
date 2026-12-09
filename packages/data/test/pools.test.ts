/**
 * Registered pools and basins are in the way: no offered carport stands on one, and the car's
 * route does not drive through one (recorded homes with a pool in the BGT).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CARPORT_PRESETS,
  DEFAULT_VEHICLE,
  RuleSet,
  Tracer,
  carCorners,
  carOf,
  contains,
  options,
  intersectionArea,
  prepare,
  rectangle,
} from "@vergunbuy/engine";
import { describe, expect, it } from "vitest";
import { buildPlotContext, carportSite, findAddress, fixtureFetch } from "../src/index.ts";

const root = join(import.meta.dirname, "../../..");
const rules = RuleSet.parse(
  JSON.parse(readFileSync(join(root, "rulesets/woensdrecht/carport/2026-11-24.json"), "utf8")),
);
const snap = JSON.parse(
  readFileSync(join(root, "apps/web/public/rules/dso-snapshot.json"), "utf8"),
);
const freshness = {
  current: {
    inForce: snap.points.flatMap((p: { documents: unknown[] }) => p.documents),
    drafts: snap.points.flatMap((p: { drafts: unknown[] }) => p.drafts),
  },
  // Checked "now": these tests are about carports, not about the 7-day freshness limit.
  checkedAt: new Date().toISOString(),
  source: "snapshot" as const,
};

describe("pools block carports and car routes", () => {
  for (const name of [
    "ossendrecht-don-boscostraat-7",
    "putte-berkenlaan-1",
    "putte-koppelstraat-11",
    "woensdrecht-rijzendeweg-26",
  ])
    it(name, async () => {
      const dir = join(root, "fixtures", name);
      const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
      const f = fixtureFetch(JSON.parse(readFileSync(join(dir, "responses.json"), "utf8")));
      const t = new Tracer();
      const a = await t.step("a", "a", (c) => findAddress(meta.query, c, f));
      const ctx = await buildPlotContext(a, t, f);
      const site = carportSite(ctx, rules, freshness).site;
      if (!site) return;
      const pools = site.structures.filter((s) => !s.roofed);
      if (!pools.length) return;
      const car = carOf(DEFAULT_VEHICLE);
      for (const o of options(prepare(site, DEFAULT_VEHICLE), { ...CARPORT_PRESETS.single })) {
        const r = rectangle(o.placement);
        for (const p of pools) expect(intersectionArea(p.outline, r)).toBeLessThanOrEqual(0.05);
        for (const b of o.verdict.access.bays)
          for (const ps of b.route?.poses ?? []) {
            const c = carCorners(car, ps.x, ps.y, ps.a);
            const body = [0, 2, 4, 6].map((k) => [c[k]!, c[k + 1]!] as [number, number]);
            for (const p of pools) {
              // No pool corner inside the car, no car corner inside the pool.
              expect(p.outline.some((q) => contains(body, q))).toBe(false);
              expect(body.some((q) => contains(p.outline, q))).toBe(false);
            }
          }
      }
    });

  it("a pool where spot #1 was moves the spot and the route", async () => {
    const dir = join(root, "fixtures", "woensdrecht-rijzendeweg-26");
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    const f = fixtureFetch(JSON.parse(readFileSync(join(dir, "responses.json"), "utf8")));
    const t = new Tracer();
    const a = await t.step("a", "a", (c) => findAddress(meta.query, c, f));
    const ctx = await buildPlotContext(a, t, f);
    const site = carportSite(ctx, rules, freshness).site!;
    const before = options(prepare(site, DEFAULT_VEHICLE), { ...CARPORT_PRESETS.single });
    const pool = rectangle(before[0]!.placement);
    const withPool = {
      ...site,
      structures: [
        ...site.structures,
        { id: "test-pool", outline: pool, label: "a pool or basin", roofed: false },
      ],
    };
    const after = options(prepare(withPool, DEFAULT_VEHICLE), { ...CARPORT_PRESETS.single });
    for (const o of after)
      expect(intersectionArea(pool, rectangle(o.placement))).toBeLessThanOrEqual(0.05);
    // A roofed canopy in the same place does not block (a carport there replaces it).
    const withCanopy = {
      ...site,
      structures: [
        ...site.structures,
        { id: "test-canopy", outline: pool, label: "a canopy", roofed: true },
      ],
    };
    const c = options(prepare(withCanopy, DEFAULT_VEHICLE), { ...CARPORT_PRESETS.single });
    expect(c[0]!.verdict.warnings.some((w) => w.id === "structure")).toBe(true);
  }, 30_000);
});

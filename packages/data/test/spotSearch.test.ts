/**
 * The spot search on a recorded home (Zonnedauw 8, Huijbergen): with the garden objects removed,
 * the green spot behind the house is found for a hatchback as well as for a longer car. It used
 * to stop at the first amber spot with an existing way in, and to spend its looks nudging one
 * spot along a strip.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CARPORT_PRESETS,
  DEFAULT_VEHICLE,
  RuleSet,
  Tracer,
  options,
  prepare,
  contains,
  type CarportSite,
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

async function siteOf(name: string) {
  const dir = join(root, "fixtures", name);
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  const fetchFn = fixtureFetch(JSON.parse(readFileSync(join(dir, "responses.json"), "utf8")));
  const t = new Tracer();
  const a = await t.step("a", "a", (c) => findAddress(meta.query, c, fetchFn));
  const ctx = await buildPlotContext(a, t, fetchFn);
  return { ctx, site: carportSite(ctx, rules, freshness).site! };
}

describe("back yard", () => {
  it("Berkenlaan 21: the strip beside the house in front of the back-yard line is front yard", async () => {
    const { site } = await siteOf("putte-berkenlaan-21");
    const yard = prepare(site).yard.region;
    // Local frame: street at the bottom; house front at y ≈ -6.9, plot front at y = -19.5.
    const inYard = (p: [number, number]) => yard.some((r) => contains(r.outer, p));
    expect(inYard([11, -15])).toBe(false);
    expect(inYard([11, 10])).toBe(true);
  }, 60_000);
});

describe("spot search", () => {
  it("finds the green spot at Zonnedauw 8 with the objects removed, for a hatchback", async () => {
    const dir = join(root, "fixtures/huijbergen-zonnedauw-8");
    const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
    const fetchFn = fixtureFetch(JSON.parse(readFileSync(join(dir, "responses.json"), "utf8")));
    const t = new Tracer();
    const a = await t.step("a", "a", (c) => findAddress(meta.query, c, fetchFn));
    const ctx = await buildPlotContext(a, t, fetchFn);
    const site = carportSite(ctx, rules, freshness).site!;
    const ids = new Set(
      (ctx.obstacles?.obstacles ?? [])
        .filter((o) => o.kind === "medium" || (o.kind !== "overhang" && o.material === "solid"))
        .map((o) => o.id),
    );
    const cleared: CarportSite = {
      ...site,
      obstacles: {
        ...site.obstacles!,
        cells: site.obstacles!.cells.filter((c) => !(c.id && ids.has(c.id))),
      },
    };
    for (const car of [DEFAULT_VEHICLE, { ...DEFAULT_VEHICLE, lengthM: 4.8, widthM: 1.83 }]) {
      const o = options(prepare(cleared, car), CARPORT_PRESETS.single, 6, { cleared: ids });
      expect(o[0]?.verdict.colour).toBe("green");
    }
  }, 60_000);
});

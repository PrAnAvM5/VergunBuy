/**
 * No invented road behind a back garden: a plot whose back edge borders a footpath (Molenstraat 50,
 * Ossendrecht) or a public green strip with a field behind it (Oostlaan 91, Hoogerheide) gets no
 * carport spot reached through the back. Both used to, from a straight strip assumed behind the
 * gate where no road is.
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

describe("no car route through the back garden without a road behind it", () => {
  for (const name of [
    "ossendrecht-molenstraat-50",
    "hoogerheide-oostlaan-91",
    // Their spots all used to come in over the back edge (footpath, green), none over the front.
    "woensdrecht-nederheide-31",
    "putte-hogebergdreef-71",
  ])
    it(
      name,
      async () => {
        const dir = join(root, "fixtures", name);
        const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
        const f = fixtureFetch(JSON.parse(readFileSync(join(dir, "responses.json"), "utf8")));
        const t = new Tracer();
        const a = await t.step("a", "a", (c) => findAddress(meta.query, c, f));
        const ctx = await buildPlotContext(a, t, f);
        const site = carportSite(ctx, rules, freshness).site!;
        // In the plot's frame the street is at the bottom: the back edge is the highest one.
        const ys = site.plot.map((p) => p[1]);
        const back = Math.max(...ys);
        for (const size of [CARPORT_PRESETS.single, CARPORT_PRESETS.double])
          for (const o of options(prepare(site, DEFAULT_VEHICLE), { ...size }))
            for (const b of o.verdict.access.bays)
              for (const p of b.route?.poses ?? [])
                // Every pose on the way in stays below the back edge (no car comes from behind).
                expect(p.y).toBeLessThan(back);
      },
      60_000,
    );
});

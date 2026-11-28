/** Dev check: every drive-out leaves where the car came in (all recorded pilot homes).
 *   npx tsx scripts/check-exits.ts [home-id-prefix] */
import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  CARPORT_PRESETS,
  contains,
  driveOut,
  options,
  prepare,
  RuleSet,
  Tracer,
} from "@vergunbuy/engine";
import { buildPlotContext, carportSite, findAddress, fixtureFetch } from "@vergunbuy/data";
const rules = RuleSet.parse(
  JSON.parse(readFileSync("rulesets/woensdrecht/carport/2026-11-24.json", "utf8")),
);
const fr = {
  current: { inForce: [], drafts: [] },
  checkedAt: new Date().toISOString(),
  source: "snapshot" as const,
};
type Doc = {
  weergavenaam: string;
  postcode: string;
  huisnummer: number;
  huisletter?: string;
  huisnummertoevoeging?: string;
};
const slug = (d: Doc) =>
  String(d.weergavenaam)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const dir = "apps/web/public/validation";
let total = 0,
  bad = 0;
const list: string[] = [];
for (const run of readdirSync(dir).filter((d) => !d.endsWith(".json")))
  for (const f of readdirSync(`${dir}/${run}`).filter((x) => x.endsWith(".json.gz.bin"))) {
    const id = f.replace(/\.json\.gz\.bin$/, "");
    if (process.argv[2] && !id.startsWith(process.argv[2])) continue;
    const rec = JSON.parse(gunzipSync(readFileSync(`${dir}/${run}/${f}`)).toString());
    for (const b of Object.values(rec))
      if (b && typeof b === "object") (b as { links?: unknown }).links = [];
    const docs = rec.locatieserver.response.docs as Doc[];
    const doc = docs.find((x: Doc) => slug(x) === id) ?? docs[0];
    const add = `${doc.huisletter ?? ""}${doc.huisnummertoevoeging ?? ""}`;
    const fetchFn = fixtureFetch(rec);
    const t = new Tracer();
    try {
      const address = await t.step("a", "a", (c) =>
        findAddress(
          {
            postcode: doc.postcode,
            number: Number(doc.huisnummer),
            ...(add ? { addition: add } : {}),
          },
          c,
          fetchFn,
        ),
      );
      const ctx = await buildPlotContext(address, t, fetchFn);
      const { site } = carportSite(ctx, rules, fr);
      if (!site) continue;
      const prep = prepare(site);
      for (const size of ["single", "double"] as const)
        for (const o of options(prep, CARPORT_PRESETS[size], 3)) {
          const acc = o.verdict.access;
          acc.bays.forEach((bay, bi) => {
            if (!bay.route) return;
            const out = driveOut(acc, bi);
            if (!out) return;
            total++;
            const cin = bay.route.crossing;
            if (!cin.length) return;
            const ci = cin.reduce(
              (s, p) => [s[0] + p[0] / cin.length, s[1] + p[1] / cin.length],
              [0, 0],
            );
            const ps = out.poses;
            const k = ps.findIndex(
              (p, i) =>
                i > 0 &&
                !contains(site.plot, [p.x, p.y]) &&
                contains(site.plot, [ps[i - 1]!.x, ps[i - 1]!.y]),
            );
            if (k < 0) return;
            const d = Math.hypot(ps[k]!.x - ci[0], ps[k]!.y - ci[1]);
            if (d > 6) {
              bad++;
              list.push(
                `${id.slice(0, 30)} ${size}#${o.n} bay${bi} via=${acc.via} leaves ${d.toFixed(1)} m from where it came in`,
              );
            }
          });
        }
    } catch (e) {
      list.push(`${id} ERR ${(e as Error).message}`);
    }
  }
console.log(list.join("\n"));
console.log(`routes ${total}, leaving elsewhere ${bad}`);

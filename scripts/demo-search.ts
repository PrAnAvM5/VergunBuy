/**
 * Demo search: draws random Woensdrecht homes, runs the live pipeline and the carport planner on each,
 * and tries four variants of the single carport: as scanned, objects removed (not trees), kerb ticked,
 * and both. Writes reports/demo-search-<seed>/results.json and README.md, ranked for a live demo.
 * Usage: tsx scripts/demo-search.ts [perVillage=40] [seed=1]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  buildPlotContext,
  carportSite,
  findAddress,
  LOCATIESERVER_FIELDS,
  useZoningTiles,
  type PlotContext,
  type ZoningIndex,
  type ZoningTile,
} from "@vergunbuy/data";
import {
  CARPORT_PRESETS,
  DEFAULT_VEHICLE,
  options,
  prepare,
  RuleSet,
  Tracer,
  type CarportSite,
} from "@vergunbuy/engine";

const VILLAGES = ["Hoogerheide", "Huijbergen", "Ossendrecht", "Putte", "Woensdrecht"];
const perVillage = Number(process.argv[2] ?? 40);
const seed = Number(process.argv[3] ?? 1);
const LS = "https://api.pdok.nl/bzk/locatieserver/search/v3_1/free";

// Same zoning tiles as the site, when the workflow downloaded them.
const tileDir = "apps/web/public/zoning/woensdrecht";
if (existsSync(`${tileDir}/index.json`)) {
  useZoningTiles({
    index: async () => JSON.parse(readFileSync(`${tileDir}/index.json`, "utf8")) as ZoningIndex,
    tile: async (k) => JSON.parse(readFileSync(`${tileDir}/${k}.json`, "utf8")) as ZoningTile,
  });
  console.log("zoning tiles: on");
}

const rules = RuleSet.parse(
  JSON.parse(readFileSync("rulesets/woensdrecht/carport/2026-11-24.json", "utf8")),
);
const snap = JSON.parse(readFileSync("apps/web/public/rules/dso-snapshot.json", "utf8")) as {
  takenAt: string;
  points: {
    documents: { workId: string; expressionId: string }[];
    drafts: { workId: string; expressionId: string }[];
  }[];
};
const freshness = {
  current: {
    inForce: snap.points.flatMap((p) => p.documents),
    drafts: snap.points.flatMap((p) => p.drafts),
  },
  checkedAt: snap.takenAt,
  source: "snapshot" as const,
};

function rng(s: number) {
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(seed);

interface Doc {
  postcode?: string;
  huisnummer: number;
  huisletter?: string;
  huisnummertoevoeging?: string;
}
async function lsQuery(village: string, start: number, rows: number) {
  const url = new URL(LS);
  url.searchParams.set("q", "*:*");
  url.searchParams.append("fq", "type:adres");
  url.searchParams.append("fq", "gemeentenaam:Woensdrecht");
  url.searchParams.append("fq", `woonplaatsnaam:"${village}"`);
  url.searchParams.set("rows", String(rows));
  url.searchParams.set("start", String(start));
  url.searchParams.set("sort", "id asc");
  url.searchParams.set("fl", LOCATIESERVER_FIELDS);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Locatieserver ${res.status}`);
  return (await res.json()) as { response: { numFound: number; docs: Doc[] } };
}

interface Variant {
  best: string;
  greens: number;
  ambers: number;
  zones: string;
  notPass: string[];
}
interface Row {
  village: string;
  address: string;
  postcode: string;
  number: number;
  addition?: string;
  pipelineMs: number;
  planMs?: number;
  access?: string;
  houseType?: string;
  plotM2?: number;
  gate?: string | null;
  clearable?: number;
  variants?: Record<"asIs" | "cleared" | "kerb" | "both", Variant>;
  failedSteps?: string[];
  error?: string;
}

function run(site: CarportSite, opts: Parameters<typeof options>[3]): Variant {
  const prep = prepare(site, DEFAULT_VEHICLE);
  const o = options(prep, { ...CARPORT_PRESETS.single }, 6, opts);
  const v = o[0]?.verdict;
  return {
    best: v?.colour ?? "none",
    greens: o.filter((x) => x.verdict.colour === "green").length,
    ambers: o.filter((x) => x.verdict.colour === "amber").length,
    zones: o.map((x) => `${x.verdict.colour[0]}${x.zone[0]}`).join(" "),
    notPass: v ? v.checks.filter((c) => c.outcome !== "pass").map((c) => c.id) : ["no spot"],
  };
}

function clearableIds(ctx: PlotContext): string[] {
  return (ctx.obstacles?.obstacles ?? [])
    .filter((o) => o.kind === "medium" || (o.kind !== "overhang" && o.material === "solid"))
    .map((o) => o.id);
}

const outDir = `reports/demo-search-s${seed}`;
mkdirSync(outDir, { recursive: true });
const rows: Row[] = [];
const seen = new Set<string>();

for (const village of VILLAGES) {
  const total = (await lsQuery(village, 0, 1)).response.numFound;
  let done = 0;
  let tries = 0;
  while (done < perVillage && tries < perVillage * 4) {
    tries++;
    const start = Math.floor(rand() * total);
    const doc = (await lsQuery(village, start, 1)).response.docs[0];
    if (!doc?.postcode) continue;
    const addition = `${doc.huisletter ?? ""}${doc.huisnummertoevoeging ?? ""}`;
    const key = `${doc.postcode}-${doc.huisnummer}-${addition}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = `${doc.postcode} ${doc.huisnummer}${addition}`;
    const base: Row = {
      village,
      address: label,
      postcode: doc.postcode,
      number: doc.huisnummer,
      ...(addition ? { addition } : {}),
      pipelineMs: 0,
    };
    const tracer = new Tracer();
    const t0 = performance.now();
    try {
      const address = await tracer.step("address", "Find the address", (c) =>
        findAddress(
          { postcode: doc.postcode!, number: doc.huisnummer, ...(addition ? { addition } : {}) },
          c,
          fetch,
        ),
      );
      const ctx = await buildPlotContext(address, tracer, fetch);
      const pipelineMs = Math.round(performance.now() - t0);
      if (!/woonfunctie/.test(ctx.house[0]?.use ?? "")) {
        console.log(`skip  ${label} (not a home)`);
        continue;
      }
      done++;
      const row: Row = {
        ...base,
        address: ctx.address.label,
        pipelineMs,
        access: ctx.access.level,
        houseType: ctx.houseType,
        plotM2: Math.round(ctx.plot.areaM2),
        failedSteps: tracer.steps
          .filter((s) => s.status !== "ok")
          .map((s) => `${s.status} ${s.id}`),
      };
      const { site, gate } = carportSite(ctx, rules, freshness);
      row.gate = gate ?? null;
      if (site) {
        const t1 = performance.now();
        const ids = clearableIds(ctx);
        row.clearable = ids.length;
        const cleared = new Set(ids);
        const without: CarportSite = site.obstacles
          ? {
              ...site,
              obstacles: {
                ...site.obstacles,
                cells: site.obstacles.cells.filter((c) => !(c.id && cleared.has(c.id))),
              },
            }
          : site;
        row.variants = {
          asIs: run(site, {}),
          cleared: ids.length ? run(without, { cleared }) : run(site, {}),
          kerb: run(site, { kerbConfirmed: true }),
          both: ids.length
            ? run(without, { cleared, kerbConfirmed: true })
            : run(site, { kerbConfirmed: true }),
        };
        row.planMs = Math.round(performance.now() - t1);
      }
      rows.push(row);
      const v = row.variants;
      console.log(
        `ok    ${row.address}: ${row.access}, ${pipelineMs} ms, ` +
          (v
            ? `asIs ${v.asIs.best}/${v.asIs.greens} cleared ${v.cleared.best}/${v.cleared.greens} kerb ${v.kerb.best}/${v.kerb.greens} both ${v.both.best}/${v.both.greens}`
            : `gate: ${row.gate}`),
      );
    } catch (e) {
      if ((e as { code?: string }).code === "ADDRESS_AMBIGUOUS") continue;
      rows.push({
        ...base,
        pipelineMs: Math.round(performance.now() - t0),
        error: String((e as Error).message ?? e),
      });
      console.log(`error ${label}: ${(e as Error).message}`);
    }
  }
}

writeFileSync(`${outDir}/results.json`, JSON.stringify({ seed, perVillage, rows }, null, 2));

// Candidates: registered with a green as scanned; possible that turns green with clearing and/or kerb.
const ok = rows.filter((r) => r.variants && !r.failedSteps?.length);
const regs = ok
  .filter((r) => r.access === "registered" && r.variants!.asIs.best === "green")
  .sort((a, b) => a.pipelineMs - b.pipelineMs);
const poss = ok
  .filter(
    (r) =>
      r.access === "possible" &&
      r.variants!.asIs.best !== "green" &&
      (r.variants!.cleared.best === "green" ||
        r.variants!.kerb.best === "green" ||
        r.variants!.both.best === "green"),
  )
  .sort((a, b) => a.pipelineMs - b.pipelineMs);
const v = (x: Variant) => `${x.best[0]}${x.greens}`;
const table = (list: Row[]) => [
  "| Address | Village | Type | Plot | Pipeline | Plan | As is | Cleared | Kerb | Both | Removable |",
  "|---|---|---|---|---|---|---|---|---|---|---|",
  ...list.map(
    (r) =>
      `| ${r.address} | ${r.village} | ${r.houseType} | ${r.plotM2} m² | ${r.pipelineMs} ms | ${r.planMs} ms | ${v(r.variants!.asIs)} | ${v(r.variants!.cleared)} | ${v(r.variants!.kerb)} | ${v(r.variants!.both)} | ${r.clearable} |`,
  ),
];
const md = [
  `# Demo search, seed ${seed}`,
  "",
  `${rows.length} homes, ${rows.filter((r) => r.error).length} errors. Variant cells: best colour (g/a/r/n) + number of green options.`,
  "",
  `## Registered driveway, green as scanned (${regs.length})`,
  "",
  ...table(regs),
  "",
  `## Possible, green after clearing and/or the kerb tick (${poss.length})`,
  "",
  ...table(poss),
  "",
].join("\n");
writeFileSync(`${outDir}/README.md`, md);
console.log(md);

/**
 * Legal facts about a plot from public registers:
 *  - old zoning plans (Ruimtelijke Plannen v4, through our server, which holds the key);
 *  - national monuments and protected town/village views (RCE, via PDOK);
 *  - municipal monuments (the municipality's register, kept as versioned data in this repo).
 */
import {
  contains,
  distanceBetween,
  type LegalFacts,
  type MonumentFact,
  type Point,
  type Polygon,
  type StepContext,
  type ZoningObjectFact,
} from "@vergunbuy/engine";
import { z } from "zod";
import { getJson, VERGUNBUY_API, type FetchFn } from "../http.ts";
import { MUNICIPAL_MONUMENTS } from "../registers/municipalMonuments.ts";
import { ogcItems, outerRings, type Bbox } from "./ogc.ts";
import {
  boxInside,
  tilesForBox,
  zoningFromTiles,
  type ZoningIndex,
  type ZoningTile,
} from "./zoningTiles.ts";

/** Zoning is read this far around the plot: the largest Bal safety distance (22.39 c). */
export const ZONING_MARGIN_M = 120;

const RCE = "https://api.pdok.nl/rce/beschermde-gebieden-cultuurhistorie/ogc/v1";

const ZoningAnswer = z.object({
  data: z.object({
    complete: z.boolean(),
    plans: z.array(
      z.object({ id: z.string(), name: z.string(), date: z.string().nullable() }).passthrough(),
    ),
    objects: z.array(
      z
        .object({
          planId: z.string(),
          kind: z.string(),
          type: z.string().nullable(),
          name: z.string(),
          mainGroup: z.string().nullable(),
          geometry: z.unknown(),
        })
        .passthrough(),
    ),
  }),
});

const GeoJson = z.object({
  type: z.enum(["Point", "Polygon", "MultiPolygon", "LineString", "MultiLineString"]),
  coordinates: z.unknown(),
});

/** Where pre-built zoning tiles come from (the site), or null to always ask the service. */
export interface ZoningTileSource {
  index(): Promise<ZoningIndex | null>;
  tile(key: string): Promise<ZoningTile>;
}
let tileSource: ZoningTileSource | null = null;
/** Use pre-built zoning tiles where they cover the plot (the web app, live mode). */
export function useZoningTiles(source: ZoningTileSource | null): void {
  tileSource = source;
}

/** The zoning answer from the pre-built tiles, or null when they do not cover this box. */
async function zoningFromFile(
  box: [number, number, number, number],
  ctx: StepContext,
): Promise<LegalFacts["zoning"] | null> {
  if (!tileSource) return null;
  const started = performance.now();
  try {
    const index = await tileSource.index();
    if (!index || !boxInside(box, index.area)) return null;
    const have = new Set(index.tiles);
    const keys = tilesForBox(box, index.tileM).filter((k) => have.has(k));
    const tiles = await Promise.all(keys.map((k) => tileSource!.tile(k)));
    ctx.recordCall({
      host: "zoning file",
      path: `/zoning/${index.municipality.toLowerCase()} (${keys.length} tiles, built ${index.builtAt.slice(0, 10)})`,
      httpStatus: 200,
      ms: Math.round(performance.now() - started),
    });
    return zoningFromTiles(box, tiles);
  } catch {
    return null; // fall back to the live service
  }
}

/** Holes of each part of a (Multi)Polygon, in the order outerRings gives the parts. */
function holesOf(g: { type: string; coordinates?: unknown }): Polygon[][] {
  const ring = (r: number[][]): Polygon =>
    r.slice(0, -1).map((p) => [Number(p[0]), Number(p[1])] as const);
  const polys =
    g.type === "Polygon"
      ? [g.coordinates as number[][][]]
      : g.type === "MultiPolygon"
        ? (g.coordinates as number[][][][])
        : [];
  return polys.filter((p) => p[0]).map((p) => p.slice(1).map(ring));
}

export async function fetchZoning(
  plot: Polygon,
  ctx: StepContext,
  fetchFn?: FetchFn,
): Promise<LegalFacts["zoning"]> {
  const xs = plot.map((p) => p[0]);
  const ys = plot.map((p) => p[1]);
  const m = ZONING_MARGIN_M;
  const ring: [number, number][] = [
    [Math.min(...xs) - m, Math.min(...ys) - m],
    [Math.max(...xs) + m, Math.min(...ys) - m],
    [Math.max(...xs) + m, Math.max(...ys) + m],
    [Math.min(...xs) - m, Math.max(...ys) + m],
  ];
  const fromFile = await zoningFromFile([ring[0]![0], ring[0]![1], ring[2]![0], ring[2]![1]], ctx);
  if (fromFile) return fromFile;
  const answer = await getJson({
    url: new URL(`${VERGUNBUY_API}/api/rp/zoning`),
    schema: ZoningAnswer,
    ctx,
    ...(fetchFn ? { fetchFn } : {}),
    timeoutMs: 45000,
    serviceName: "the zoning plan service",
    postBody: { ring },
  });
  const names = new Map(answer.data.plans.map((p) => [p.id, p.name]));
  const objects: ZoningObjectFact[] = answer.data.objects.map((o) => {
    const g = GeoJson.safeParse(o.geometry);
    return {
      planId: o.planId,
      planName: names.get(o.planId) ?? o.planId,
      kind: o.kind,
      type: o.type,
      name: o.name,
      mainGroup: o.mainGroup,
      outlines: g.success ? outerRings(g.data) : [],
      holes: g.success ? holesOf(g.data) : [],
    };
  });
  // An object without any geometry cannot be placed: the answer is then incomplete. (Lines,
  // such as "figuren", have a geometry but no outline; they carry no area rules.)
  const missingGeometry = answer.data.objects.some((o) => o.geometry == null);
  return {
    status: answer.data.complete && !missingGeometry ? "complete" : "incomplete",
    plans: answer.data.plans.map((p) => ({ id: p.id, name: p.name, date: p.date })),
    objects,
  };
}

/** National monuments (points) and protected views (polygons) around the plot. */
export async function fetchHeritage(
  plot: Polygon,
  neighbourParcels: Polygon[],
  ctx: StepContext,
  fetchFn?: FetchFn,
): Promise<{ monuments: MonumentFact[]; views: string[]; complete: boolean }> {
  const xs = plot.map((p) => p[0]);
  const ys = plot.map((p) => p[1]);
  const bbox: Bbox = [
    Math.min(...xs) - 60,
    Math.min(...ys) - 60,
    Math.max(...xs) + 60,
    Math.max(...ys) + 60,
  ];
  const points = await ogcItems(RCE, "rce_inspire_points", bbox, ctx, fetchFn);
  const polygons = await ogcItems(RCE, "rce_inspire_polygons", bbox, ctx, fetchFn);
  const monuments: MonumentFact[] = [];
  const views: string[] = [];
  const relationOf = (at: Point): MonumentFact["relation"] =>
    contains(plot, at)
      ? "on-plot"
      : neighbourParcels.some((p) => contains(p, at) && distanceBetween(p, plot) < 0.5)
        ? "adjacent-parcel"
        : "nearby";
  for (const f of points.features) {
    const ns = String(f.properties.namespace ?? "");
    const g = f.geometry;
    if (!g || g.type !== "Point") continue;
    const at = g.coordinates as [number, number];
    if (/gezicht/i.test(ns)) continue;
    monuments.push({
      register: "national",
      id: String(f.properties.localid ?? f.id),
      name: String(f.properties.text ?? `rijksmonument ${String(f.properties.localid ?? "")}`),
      url: String(f.properties.ci_citation ?? ""),
      at: [at[0], at[1]],
      relation: relationOf([at[0], at[1]]),
    });
  }
  for (const f of polygons.features) {
    const ns = String(f.properties.namespace ?? "");
    const rings = outerRings(f.geometry);
    const touches = rings.some((r) => distanceBetween(r, plot) < 0.01);
    if (!touches) continue;
    if (/gezicht/i.test(ns)) views.push(String(f.properties.text ?? "protected view"));
    else
      monuments.push({
        register: "national",
        id: String(f.properties.localid ?? f.id),
        name: String(f.properties.text ?? "rijksmonument"),
        url: String(f.properties.ci_citation ?? ""),
        relation: "on-plot",
      });
  }
  return { monuments, views, complete: points.complete && polygons.complete };
}

/** Municipal monuments by address (the plot's own addresses). Null: no register for this municipality. */
export function municipalMonumentsAt(
  municipality: string,
  addresses: { street: string; number: number; town: string }[],
): { items: MonumentFact[]; checkedOn: string } | null {
  const register = MUNICIPAL_MONUMENTS[municipality];
  if (!register) return null;
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const items = register.items
    .filter((m) =>
      addresses.some(
        (a) =>
          norm(a.street) === norm(m.street) &&
          a.number === m.houseNumber &&
          norm(a.town) === norm(m.city),
      ),
    )
    .map((m) => ({
      register: "municipal" as const,
      id: `${m.street} ${m.houseNumber}`,
      name: m.name,
      url: m.source,
      relation: "on-plot" as const,
    }));
  return { items, checkedOn: register.checkedOn };
}

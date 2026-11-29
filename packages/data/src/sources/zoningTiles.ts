/**
 * The old zoning plans of a municipality, pre-built into square tiles on the site (see
 * scripts/build-zoning.ts), so a check reads one to four small files instead of asking the
 * zoning service plan by plan. Each tile holds every plan object that reaches into it, with the
 * part of its outline inside the tile; a lookup joins the parts again.
 *
 * Each object keeps its true shape per part (holes too), so a lookup includes exactly the objects
 * the service would (it tests the true shape); the outlines it gives are outer rings, as the live
 * answer is used (outerRings ignores holes).
 */
import {
  regionArea,
  regionOf,
  safeClip,
  type LegalFacts,
  type Point,
  type Polygon,
  type Region,
  type ZoningObjectFact,
} from "@vergunbuy/engine";

export const ZONING_TILE_M = 500;

export interface ZoningTileObject {
  /** plan id, object id, kind, type, name, main group */
  p: string;
  i: string;
  k: string;
  t: string | null;
  n: string;
  m: string | null;
  /** The object's shape clipped to the tile, per part j of the original (empty for lines and
   *  points): outer ring and holes. */
  r: { j: number; o: [number, number][]; h?: [number, number][][] }[];
}

export interface ZoningTile {
  /** z: the plan has zoning areas (bestemmingsvlakken), which together make up its area. */
  plans: { id: string; name: string; date: string | null; z?: boolean }[];
  objects: ZoningTileObject[];
}

export interface ZoningIndex {
  municipality: string;
  builtAt: string;
  tileM: number;
  /** The searched area (convex, counter-clockwise): a lookup wholly inside it can use the tiles. */
  area: [number, number][];
  /** Tiles with something in them ("tx_ty", tx = floor(x / tileM)); the rest are empty. */
  tiles: string[];
}

export const tileKey = (tx: number, ty: number) => `${tx}_${ty}`;

/** The tiles a box touches. */
export function tilesForBox(
  box: [number, number, number, number],
  tileM = ZONING_TILE_M,
): string[] {
  const out: string[] = [];
  for (let tx = Math.floor(box[0] / tileM); tx * tileM < box[2]; tx++)
    for (let ty = Math.floor(box[1] / tileM); ty * tileM < box[3]; ty++) out.push(tileKey(tx, ty));
  return out;
}

/** True when the box lies wholly inside the convex area. */
export function boxInside(
  box: [number, number, number, number],
  area: [number, number][],
): boolean {
  const corners: Point[] = [
    [box[0], box[1]],
    [box[2], box[1]],
    [box[2], box[3]],
    [box[0], box[3]],
  ];
  return corners.every((c) =>
    area.every((a, i) => {
      const b = area[(i + 1) % area.length]!;
      return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= 0;
    }),
  );
}

/**
 * The zoning answer for a box from its tiles: the same shape fetchZoning gives from the live
 * service. Objects whose outline overlaps the box (or, for lines and points, that reach the
 * tiles), with their parts from neighbouring tiles joined.
 */
export function zoningFromTiles(
  box: [number, number, number, number],
  tiles: ZoningTile[],
): LegalFacts["zoning"] {
  const ring: Polygon = [
    [box[0], box[1]],
    [box[2], box[1]],
    [box[2], box[3]],
    [box[0], box[3]],
  ];
  const planNames = new Map<string, { id: string; name: string; date: string | null }>();
  for (const t of tiles) for (const p of t.plans) planNames.set(p.id, p);
  const pts = (r: [number, number][]): Polygon => r.map((q) => [q[0], q[1]] as const);
  const byObject = new Map<string, { o: ZoningTileObject; parts: Map<number, Region> }>();
  for (const t of tiles)
    for (const o of t.objects) {
      const k = `${o.p}|${o.k}|${o.i}`;
      const e = byObject.get(k) ?? { o, parts: new Map<number, Region>() };
      for (const piece of o.r) {
        const reg: Region = [{ outer: pts(piece.o), holes: (piece.h ?? []).map(pts) }];
        const had = e.parts.get(piece.j);
        e.parts.set(piece.j, had ? safeClip(had, reg, "union") : reg);
      }
      byObject.set(k, e);
    }
  const boxShape: Region = regionOf(ring);
  const objects: ZoningObjectFact[] = [];
  const used = new Set<string>();
  // The service only answers for plans whose area reaches the box. A plan's area is the sum of
  // its zoning areas; small plans (one street) repeat municipality-wide designations such as the
  // airfield zones, which reach everywhere but do not make the plan apply here.
  const hasZones = new Set<string>();
  for (const t of tiles) for (const p of t.plans) if (p.z) hasZones.add(p.id);
  const reaching = (r: Region) => regionArea(safeClip(r, boxShape, "intersection")) > 1e-6;
  // Best: the plans' own areas (objects of kind "_plan"), exactly what the service tests. Older
  // tiles without them: a plan's zoning areas stand in for its area.
  const withAreas = new Set<string>();
  const planHere = new Set<string>();
  for (const { o, parts } of byObject.values())
    if (o.k === "_plan") {
      withAreas.add(o.p);
      if ([...parts.values()].some(reaching)) planHere.add(o.p);
    }
  for (const { o, parts } of byObject.values())
    if (!withAreas.has(o.p) && o.k === "bestemmingsvlakken" && [...parts.values()].some(reaching))
      planHere.add(o.p);
  for (const p of planHere) used.add(p);
  for (const { o, parts } of byObject.values()) {
    if (o.k === "_plan") continue;
    if ((withAreas.has(o.p) || hasZones.has(o.p)) && !planHere.has(o.p)) continue;
    const shapes = [...parts.values()];
    // The true shape (with holes) decides whether the object is in the answer, as the service's
    // search does; the outlines handed on are the outer rings, as from the service.
    const hits = shapes.length ? shapes.some(reaching) : true;
    const outlines: Polygon[] = shapes.flatMap((r) => r.map((x) => x.outer));
    const holes: Polygon[][] = shapes.flatMap((r) => r.map((x) => x.holes));
    if (!hits) continue;
    used.add(o.p);
    objects.push({
      planId: o.p,
      planName: planNames.get(o.p)?.name ?? o.p,
      kind: o.k,
      type: o.t,
      name: o.n,
      mainGroup: o.m,
      outlines,
      holes,
    });
  }
  return {
    status: "complete",
    plans: [...used].map((id) => planNames.get(id) ?? { id, name: id, date: null }),
    objects,
  };
}

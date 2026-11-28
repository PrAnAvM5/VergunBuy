/**
 * The old zoning plans of a municipality, pre-built into square tiles on the site (see
 * scripts/build-zoning.ts), so a check reads one to four small files instead of asking the
 * zoning service plan by plan. Each tile holds every plan object that reaches into it, with the
 * part of its outline inside the tile; a lookup joins the parts again.
 *
 * Outlines are outer rings only, as the live answer is used (outerRings ignores holes).
 */
import {
  intersectionArea,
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
  /** Outer rings of the object clipped to the tile (empty for lines and points). */
  r: [number, number][][];
}

export interface ZoningTile {
  plans: { id: string; name: string; date: string | null }[];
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
  const byObject = new Map<string, { o: ZoningTileObject; parts: Polygon[] }>();
  for (const t of tiles)
    for (const o of t.objects) {
      const k = `${o.p}|${o.k}|${o.i}`;
      const e = byObject.get(k) ?? { o, parts: [] };
      for (const r of o.r) e.parts.push(r.map((q) => [q[0], q[1]] as const));
      byObject.set(k, e);
    }
  const objects: ZoningObjectFact[] = [];
  const used = new Set<string>();
  for (const { o, parts } of byObject.values()) {
    let outlines: Polygon[] = parts;
    if (parts.length > 1) {
      let u: Region = [];
      for (const p of parts) u = u.length ? safeClip(u, regionOf(p), "union") : regionOf(p);
      outlines = u.map((x) => x.outer);
    }
    const hits = outlines.length ? outlines.some((p) => intersectionArea(p, ring) > 1e-6) : true;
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
    });
  }
  return {
    status: "complete",
    plans: [...used].map((id) => planNames.get(id) ?? { id, name: id, date: null }),
    objects,
  };
}

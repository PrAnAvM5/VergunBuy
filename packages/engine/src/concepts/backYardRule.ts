/**
 * Back-yard area (achtererfgebied) drawn the way the municipal guidance describes it.
 * Independent of the carport checks: used to compare against the engine's own back yard
 * (backYard() in carport.ts) before it replaces it.
 *
 * Sources (Bbl annex I; Bor explanatory note as reproduced by IPLO and municipal brochures;
 * Raad van State 2016:761, 2019:1725, 2023:818, 2024:957, 2024:3220):
 *  1. Main house only: attached garages, sheds and lower extensions do not decide the front.
 *  2. Front: the main-house wall facing public area. When two walls compete, the entrance
 *     decides; without door data both candidates are drawn (the address-street side and the
 *     main wall nearest public area) and the back yard is what both agree on.
 *  3. The line runs through the house 1 m behind the front wall, kinking 1 m behind each main
 *     front part (bay windows and porches excepted); it leaves the side walls 1 m behind the
 *     front corners (exit points).
 *  4. From there it runs parallel to the public area in front: front yard is the part closer to
 *     that public area than the exit point, along its stretch; beyond it, straight on.
 *  5. A side bordering public area: front yard is the strip between it and a line parallel to it
 *     through the exit point, only along that stretch (2023:818).
 *  6. The yard straight behind the house, between its side walls extended, is always back yard;
 *     the line never crosses the house again.
 *  7. Public area behind the house does not move the line.
 * Data gaps lean strict: water (navigable or not is unknown) and unknown edges count as public.
 */
import polygonClipping from "polygon-clipping";
import type { EdgeKind } from "./edges.ts";
import { contains, outwardNormal, type Point, type Polygon, type Region } from "../geometry.ts";

type Ring = [number, number][];
type MP = Ring[][];

export const BACK_YARD_RULE = {
  /** Consecutive boundary bits of the same kind stay one piece unless the boundary turns more. */
  pieceTurnDeg: 35,
  /** Boundary jogs shorter than this never split a piece (land-registry noise). */
  jogM: 0.6,
  /** Public contact shorter than this is ignored (measurement noise at plot corners). */
  minPublicM: 1,
  /** A wall faces public area when turned at most this far from it. */
  facingDeg: 60,
  /** How far outward we look for what lies beyond the plot line (BRK and BGT do not line up). */
  probeM: 2,
  /** Water narrower than this on average is a ditch (sloot), not public water. */
  ditchWidthM: 6,
  /** Walls shorter than this are not candidate fronts. */
  minWallM: 1.5,
  /** Bay window / porch: sticks out at most this far … */
  bayDepthM: 1.5,
  /** … and covers at most this share of the front width. */
  bayShare: 0.4,
} as const;

export interface RuleInput {
  /** Plot in the local frame (address street at the bottom, -y). */
  plot: Polygon;
  /** Main-house outlines (register parts; merged). */
  house: Polygon[];
  /** What lies beyond each stretch of the plot boundary (edge i runs from point i to i+1). */
  edges: RuleEdge[];
  /** Direction from the house towards the address street; default straight down (-y); null
   *  when the front street is not known (then only the nearest-public reading is drawn). */
  addressDir?: Point | null;
}

/** A stretch of plot boundary and what lies beyond it; "ditch": narrow water, not public. */
export interface RuleEdge {
  edge: number;
  from: number;
  to: number;
  kind: EdgeKind | "ditch";
}

export interface Piece {
  pts: Point[];
  lengthM: number;
  public: boolean;
  kind: RuleEdge["kind"];
  role?: "front" | "side" | "rear";
}

export interface Reading {
  basis: "address-street" | "nearest-public";
  /** The wall taken as the front. */
  wall: [Point, Point];
  /** Its angle to the public area it faces (degrees). */
  angleDeg: number;
  /** Back-yard line through the house (with kinks). */
  line: Point[];
  exits: [Point, Point];
  /** Lines parallel to public side stretches through the exit point. */
  sideLines: Point[][];
  /** Area that is always back yard (straight behind the house). */
  behind: Region;
  back: Region;
  pieces: Piece[];
  notes: string[];
}

export interface RuleResult {
  status: "one-front" | "two-fronts" | "no-public" | "no-house";
  readings: Reading[];
  /** Back yard both readings agree on (the only one when there is one front). */
  back: Region;
  notes: string[];
}

// --- small vector helpers -------------------------------------------------------------------
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const len = (a: Point) => Math.hypot(a[0], a[1]);
const norm = (a: Point): Point => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};
const perpL = (d: Point): Point => [-d[1], d[0]];
const angDeg = (u: Point, v: Point) =>
  (Math.acos(Math.max(-1, Math.min(1, dot(u, v)))) * 180) / Math.PI;
const segDist = (p: Point, a: Point, b: Point) => {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return len(sub(p, add(a, mul(ab, t))));
};
const segSegDist = (a: Point, b: Point, c: Point, d: Point) =>
  Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
const signedArea = (r: Polygon) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
};
const ccw = (r: Polygon): Polygon => (signedArea(r) < 0 ? [...r].reverse() : r);

// --- robust clipping (snap and retry: polygon-clipping can fail on near-touching edges) -----
const ringOf = (p: Polygon): Ring => p.map((q) => [q[0], q[1]] as [number, number]);
const poly = (p: Polygon): MP => [[ringOf(p)]];
const snapTo = (g: MP, k: number): MP =>
  g.map((pl) =>
    pl.map((r) => r.map((p) => [Math.round(p[0] * k) / k, Math.round(p[1] * k) / k])),
  ) as MP;
const snap = (g: MP): MP => snapTo(g, 1000);
/** Float noise (edges off straight by ~1e-13 m) can make polygon-clipping return an empty or
 *  wrong answer without an error (a whole front-yard strip went missing that way). Snapping to
 *  a nanometre first removes the noise and changes nothing that can be measured. */
const clean = (g: MP): MP => snapTo(g, 1e9);
function op(kind: "union" | "intersection" | "difference", a: MP, bs: MP[]): MP {
  const rest = bs.filter((b) => b.length);
  if (!a.length) return kind === "union" && rest.length ? op("union", rest[0]!, rest.slice(1)) : [];
  if (!rest.length) return kind === "intersection" ? [] : a;
  for (let t = 0; t < 3; t++) {
    try {
      const A = t ? snap(a) : clean(a);
      const B = rest.map((b) =>
        t === 2
          ? (snap(b).map((pl) => pl.map((r) => r.map((p) => [p[0] + 7e-4, p[1] + 5e-4]))) as MP)
          : t
            ? snap(b)
            : clean(b),
      );
      return polygonClipping[kind](A as never, ...(B as never[])) as unknown as MP;
    } catch {
      // retry snapped
    }
  }
  throw new Error("back-yard geometry could not be computed");
}
const U = (...gs: MP[]) => {
  const xs = gs.filter((g) => g.length);
  return xs.length ? op("union", xs[0]!, xs.slice(1)) : [];
};
const I = (a: MP, b: MP) => op("intersection", a, [b]);
const D = (a: MP, ...bs: MP[]) => op("difference", a, bs);
const toRegion = (g: MP): Region =>
  g.map((pl) => ({
    outer: pl[0]!.slice(0, -1) as unknown as Polygon,
    holes: pl.slice(1).map((r) => r.slice(0, -1) as unknown as Polygon),
  }));

const BIG = 200;
/** Beyond this turn of the address side, the front is in doubt (two readings). */
const DOUBT_DEG = 45;

/** Boundary bits → pieces (same kind, gradual direction; short jogs never split). */
function piecesOf(input: RuleInput): Piece[] {
  const plot = input.plot;
  const n = plot.length;
  const bits = [...input.edges]
    .sort((p, q) => p.edge - q.edge || p.from - q.from)
    .map((r) => {
      const a = plot[r.edge]!;
      const b = plot[(r.edge + 1) % n]!;
      const p0 = add(a, mul(sub(b, a), r.from));
      const p1 = add(a, mul(sub(b, a), r.to));
      const pub = r.kind === "public" || r.kind === "water" || r.kind === "unknown";
      return { a: p0, b: p1, kind: r.kind, pub, l: len(sub(p1, p0)), d: norm(sub(p1, p0)) };
    })
    .filter((x) => x.l > 1e-3);
  if (!bits.length) return [];
  // Start where a piece certainly begins, so the walk does not split a piece at index 0.
  const starts = (i: number) => {
    const p = bits[(i - 1 + bits.length) % bits.length]!;
    const e = bits[i]!;
    return (
      p.pub !== e.pub ||
      (angDeg(p.d, e.d) > BACK_YARD_RULE.pieceTurnDeg &&
        p.l >= BACK_YARD_RULE.jogM &&
        e.l >= BACK_YARD_RULE.jogM)
    );
  };
  let k = bits.findIndex((_, i) => starts(i));
  if (k < 0) k = 0;
  const out: (Piece & { ref: Point | null })[] = [];
  for (let j = 0; j < bits.length; j++) {
    const e = bits[(k + j) % bits.length]!;
    const cur = out[out.length - 1];
    const fresh =
      !cur ||
      cur.public !== e.pub ||
      (e.l >= BACK_YARD_RULE.jogM &&
        cur.ref !== null &&
        angDeg(cur.ref, e.d) > BACK_YARD_RULE.pieceTurnDeg);
    if (fresh) out.push({ pts: [e.a, e.b], lengthM: e.l, public: e.pub, kind: e.kind, ref: null });
    else {
      cur.pts.push(e.b);
      cur.lengthM += e.l;
      if (cur.kind !== e.kind && e.pub) cur.kind = e.kind;
    }
    const last = out[out.length - 1]!;
    // Turn is measured from where the piece starts, so a curve splits every pieceTurnDeg.
    if (e.l >= BACK_YARD_RULE.jogM && last.ref === null) last.ref = e.d;
  }
  return out.map(({ ref: _r, ...p }) => p);
}

const segsOf = (p: Piece): [Point, Point][] =>
  p.pts.slice(1).map((q, i) => [p.pts[i]!, q] as [Point, Point]);
const chordNormal = (p: Piece, inwardSign: number): Point => {
  const d = norm(sub(p.pts[p.pts.length - 1]!, p.pts[0]!));
  return mul(perpL(d), inwardSign);
};
const pieceDist = (x: Point, p: Piece) => Math.min(...segsOf(p).map(([a, b]) => segDist(x, a, b)));
/** Perpendicular distance from x to the line of the piece's segment nearest to x. */
function offsetFrom(x: Point, p: Piece): number {
  let best: [Point, Point] = segsOf(p)[0]!;
  let bd = Infinity;
  for (const s of segsOf(p)) {
    const d = segDist(x, s[0], s[1]);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  const dir = norm(sub(best[1], best[0]));
  return Math.abs(cross(dir, sub(x, best[0])));
}
function circle(c: Point, r: number): Ring {
  const o: Ring = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    o.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  }
  return o;
}
/** Everything within d of the piece, with flat ends (only alongside its stretch). */
function buffer(p: Piece, d: number): MP {
  const parts: MP[] = segsOf(p).map(([a, b]) => {
    const n = perpL(norm(sub(b, a)));
    return poly([add(a, mul(n, d)), add(b, mul(n, d)), sub(b, mul(n, d)), sub(a, mul(n, d))]);
  });
  for (let k = 1; k < p.pts.length - 1; k++) parts.push([[circle(p.pts[k]!, d)]]);
  return U(...parts);
}
function slabs(p: Piece): MP {
  return U(
    ...segsOf(p).map(([a, b]) => {
      const n = perpL(norm(sub(b, a)));
      return poly([
        add(a, mul(n, BIG)),
        add(b, mul(n, BIG)),
        sub(b, mul(n, BIG)),
        sub(a, mul(n, BIG)),
      ]);
    }),
  );
}

interface Wall {
  i: number;
  a: Point;
  b: Point;
  o: Point;
  len: number;
}

function reading(
  f: Point,
  basis: Reading["basis"],
  angleDeg: number,
  frontWall: Wall,
  house: Polygon,
  walls: Wall[],
  pieces: Piece[],
  inward: number,
  plot: Polygon,
  allHouse: Polygon[],
): Reading {
  const notes: string[] = [];
  const pp: Point = [-f[1], f[0]];
  const ref = frontWall.a;
  const sOf = (p: Point) => dot(sub(p, ref), pp);
  const tOf = (p: Point) => -dot(sub(p, ref), f);
  const wd = (s: number, t: number): Point => add(ref, sub(mul(pp, s), mul(f, t)));
  const hS = house.map((p) => [sOf(p), tOf(p)] as Point);
  const visible = (w: Wall) => {
    const sm = (sOf(w.a) + sOf(w.b)) / 2;
    const tm = tOf(w.a);
    return !hS.some((c, j) => {
      if (j === w.i) return false;
      const d = hS[(j + 1) % hS.length]!;
      if (Math.max(c[1], d[1]) >= tm - 0.05) return false;
      return sm > Math.min(c[0], d[0]) + 1e-6 && sm < Math.max(c[0], d[0]) - 1e-6;
    });
  };
  const parts = walls
    .filter((w) => dot(w.o, f) > 0.985 && visible(w))
    .map((w) => {
      const s1 = sOf(w.a);
      const s2 = sOf(w.b);
      return { w, s0: Math.min(s1, s2), s1: Math.max(s1, s2), t: (tOf(w.a) + tOf(w.b)) / 2 };
    })
    .sort((p, q) => p.s0 - q.s0);
  const width = (p: { s0: number; s1: number }) => p.s1 - p.s0;
  const main = parts.reduce((x, p) => (width(p) > width(x) + 1e-6 ? p : x), parts[0]!);
  const total = parts.reduce((t, p) => t + width(p), 0);
  const kept = parts.filter(
    (p) =>
      p === main ||
      !(
        p.t < main.t - 0.01 &&
        main.t - p.t <= BACK_YARD_RULE.bayDepthM &&
        width(p) <= BACK_YARD_RULE.bayShare * total
      ),
  );
  if (kept.length < parts.length) notes.push("A bay window or porch was ignored for the front.");
  if (kept.some((p) => p.t > main.t + 0.01))
    notes.push(
      "A set-back front part is treated as main house (strict: heights per part are not known).",
    );
  const line: Point[] = [];
  kept.forEach((p, k) => {
    if (k > 0) {
      const q = kept[k - 1]!;
      if (p.s0 > q.s1 + 0.01) line.push(wd(q.s1, main.t + 1), wd(p.s0, main.t + 1));
    }
    line.push(wd(p.s0, p.t + 1), wd(p.s1, p.t + 1));
  });
  const A = line[0]!;
  const B = line[line.length - 1]!;
  const sA = sOf(A);
  const sB = sOf(B);

  const pcs: Piece[] = pieces.map((p): Piece => {
    if (!p.public || p.lengthM < BACK_YARD_RULE.minPublicM) return { ...p };
    const k = dot(chordNormal(p, inward), f);
    const role: NonNullable<Piece["role"]> = k < -0.5 ? "front" : k <= 0.5 ? "side" : "rear";
    return { ...p, role };
  });
  const front = pcs.filter((p) => p.role === "front");
  const side = pcs.filter((p) => p.role === "side");
  const hp = (lo: number, hi: number) =>
    poly([wd(lo, -BIG), wd(hi, -BIG), wd(hi, BIG), wd(lo, BIG)]);

  // Always back yard: between the side walls extended backwards.
  const sideWall = (sign: number) => {
    const cands = walls.filter((w) => Math.abs(dot(w.o, f)) < 0.7 && dot(w.o, pp) * sign > 0);
    if (!cands.length) return null;
    const rearEnd = (w: Wall) => (tOf(w.a) > tOf(w.b) ? w.a : w.b);
    const w = cands.reduce((x, c) => (tOf(rearEnd(c)) > tOf(rearEnd(x)) ? c : x));
    const end = rearEnd(w);
    const other = end === w.a ? w.b : w.a;
    let dir = norm(sub(end, other));
    if (-dot(dir, f) < 0.2) dir = mul(f, -1); // a side wall running sideways: straight back
    return { end, dir };
  };
  const tTop = Math.max(...line.map(tOf));
  const sMin = Math.min(...hS.map((p) => p[0]));
  const sMax = Math.max(...hS.map((p) => p[0]));
  const L = sideWall(-1) ?? { end: wd(sMin, tTop), dir: mul(f, -1) };
  const R = sideWall(1) ?? { end: wd(sMax, tTop), dir: mul(f, -1) };
  let behindPoly: Polygon = [
    L.end,
    add(L.end, mul(L.dir, BIG)),
    add(R.end, mul(R.dir, BIG)),
    R.end,
  ];
  const den = cross(L.dir, R.dir);
  if (Math.abs(den) > 1e-9) {
    const w0 = sub(R.end, L.end);
    const t1 = cross(w0, R.dir) / den;
    const t2 = cross(w0, L.dir) / den;
    if (t1 > 0 && t2 > 0 && t1 < BIG && t2 < BIG)
      behindPoly = [L.end, add(L.end, mul(L.dir, t1)), R.end];
  }
  if (Math.abs(signedArea(behindPoly)) < 1e-6) behindPoly = [];
  const behind: MP = behindPoly.length ? U(poly(ccw(behindPoly)), poly(house)) : poly(house);

  const middle = poly([A, ...line, B, add(B, mul(f, BIG)), add(A, mul(f, BIG))]);
  const sl = front.length ? U(...front.map(slabs)) : [];
  const beside = (X: Point, lo: number, hi: number, away: Point) => {
    let r: MP = [];
    for (const p of front) {
      const d = offsetFrom(X, p);
      if (d > 0.05) r = U(r, buffer(p, d));
    }
    let dir = away;
    let bd = Infinity;
    for (const p of front)
      for (const [a, b] of segsOf(p)) {
        const d = segDist(X, a, b);
        if (d < bd) {
          bd = d;
          dir = norm(sub(b, a));
        }
      }
    if (dot(dir, away) < 0) dir = mul(dir, -1);
    const ext = D(
      poly([
        X,
        add(X, mul(dir, BIG)),
        add(add(X, mul(dir, BIG)), mul(f, BIG)),
        add(X, mul(f, BIG)),
      ]),
      sl,
    );
    return I(U(r, ext), hp(lo, hi));
  };
  const strips: MP[] = [];
  const sideLines: Point[][] = [];
  for (const p of side) {
    const X = pieceDist(A, p) <= pieceDist(B, p) ? A : B;
    const d = offsetFrom(X, p);
    if (d > 0.05) {
      strips.push(I(buffer(p, d), X === A ? hp(-BIG, sA) : hp(sB, BIG)));
      const n = chordNormal(p, inward);
      sideLines.push(p.pts.map((q) => add(q, mul(n, d))));
    }
  }
  const frontYard = U(
    middle,
    D(U(beside(A, -BIG, sA, mul(pp, -1)), beside(B, sB, BIG, pp), ...strips), behind),
  );
  const back = D(poly(plot), frontYard, ...allHouse.map(poly));
  if (pcs.some((p) => p.role === "rear"))
    notes.push(
      "Public area behind the house does not move the line (the 1 m distance is a separate check).",
    );
  if (pcs.some((p) => p.public && p.kind === "water"))
    notes.push("Water beside the plot is treated as public (navigable or not is unknown: strict).");
  return {
    basis,
    wall: [frontWall.a, frontWall.b],
    angleDeg: Math.round(angleDeg),
    line,
    exits: [A, B],
    sideLines,
    behind: toRegion(behind),
    back: toRegion(back),
    pieces: pcs,
    notes,
  };
}

export function ruleBackYard(input: RuleInput): RuleResult {
  const notes: string[] = [];
  if (!input.house.length)
    return { status: "no-house", readings: [], back: [], notes: ["No house outline."] };
  const merged = U(...input.house.map((h) => poly(ccw(h))));
  const biggest = merged.reduce(
    (x, pl) =>
      Math.abs(signedArea(pl[0]! as never)) > Math.abs(signedArea(x[0]! as never)) ? pl : x,
    merged[0]!,
  );
  if (merged.length > 1)
    notes.push("The house register outline has separate parts; the largest is the main house.");
  // Rings from the clipping library are closed (first point repeated); ours are not.
  const ring0 = biggest[0]! as unknown as Polygon;
  const closed =
    ring0.length > 3 &&
    ring0[0]![0] === ring0[ring0.length - 1]![0] &&
    ring0[0]![1] === ring0[ring0.length - 1]![1];
  const house = ccw(closed ? ring0.slice(0, -1) : ring0);
  const inward = signedArea(input.plot) >= 0 ? 1 : -1;
  const pieces = piecesOf(input);
  const pub = pieces.filter((p) => p.public && p.lengthM >= BACK_YARD_RULE.minPublicM);
  const tiny = pieces.filter((p) => p.public && p.lengthM < BACK_YARD_RULE.minPublicM);
  if (tiny.length)
    notes.push(`Public contact under ${BACK_YARD_RULE.minPublicM} m ignored (${tiny.length}×).`);

  const walls: Wall[] = house.map((a, i) => {
    const b = house[(i + 1) % house.length]!;
    const v = sub(b, a);
    return { i, a, b, o: norm([v[1], -v[0]]), len: len(v) };
  });
  // Which public area a wall faces, judged on the stretch of boundary in front of it (a rounded
  // street corner is judged by its part in front of the wall, not by its overall direction).
  const faces = (w: Wall) => {
    let best: { a: number; d: number } | null = null;
    const m = mul(add(w.a, w.b), 0.5);
    for (const p of pub)
      for (const [c, e] of segsOf(p)) {
        // In front: the nearest point of that stretch lies ahead of the wall (half a metre of
        // slack: houses built on the boundary, plot and building maps not lining up exactly).
        const ce = sub(e, c);
        const tt = Math.max(0, Math.min(1, dot(sub(m, c), ce) / (dot(ce, ce) || 1)));
        if (dot(sub(add(c, mul(ce, tt)), m), w.o) <= -0.5) continue;
        const n = mul(perpL(norm(sub(e, c))), inward);
        const a = angDeg(mul(n, -1), w.o);
        if (a > BACK_YARD_RULE.facingDeg) continue;
        const d = segSegDist(w.a, w.b, c, e);
        if (!best || d < best.d - 1e-6) best = { a, d };
      }
    return best;
  };
  // A front made of several short register pieces still counts: length per wall direction.
  const dirLen = (w: Wall) =>
    walls.filter((v) => dot(v.o, w.o) > 0.999).reduce((t, v) => t + v.len, 0);
  const big = walls.filter((w) => w.len >= 0.3 && dirLen(w) >= BACK_YARD_RULE.minWallM);
  if (!pub.length) {
    // No public area along the plot (IPLO: then the line runs on to the neighbours' boundaries).
    notes.push("No public area along the plot: the line runs straight on to the boundaries.");
    if (input.addressDir === null)
      return {
        status: "no-public",
        readings: [],
        back: [],
        notes: [...notes, "And the front street is not known."],
      };
  }
  const addr = norm(input.addressDir ?? [0, -1]);
  // A: the wall facing the address street most squarely (house-number clue).
  const wA = big.reduce((x, w) => (dot(w.o, addr) > dot(x.o, addr) ? w : x), big[0] ?? walls[0]!);
  // B: the main wall nearest to public area (IPLO: the main front nearest public area).
  let wB: Wall | null = null;
  let bd = Infinity;
  for (const w of big) {
    const r = faces(w);
    if (r && (r.d < bd - 0.05 || (Math.abs(r.d - bd) <= 0.05 && wB && w.len > wB.len))) {
      bd = r.d;
      wB = w;
    }
  }
  // The address side is the front when it clearly faces public area (Raad van State 2024:957:
  // when the front is obvious, no tie-breakers are needed). Turned more than 60°: it cannot be
  // the front, the main wall nearest public area is. Turned 45–60°: doubtful, draw both.
  const fA = faces(wA);
  if (!fA || fA.a > BACK_YARD_RULE.facingDeg) {
    if (!wB) {
      const r = reading(
        wA.o,
        "address-street",
        angDeg(wA.o, addr),
        wA,
        house,
        walls,
        pieces,
        inward,
        input.plot,
        input.house,
      );
      return { status: "one-front", readings: [r], back: r.back, notes };
    }
    notes.push(
      "The address side does not face public area, so the main wall nearest public area is the front.",
    );
    const r = reading(
      wB.o,
      "nearest-public",
      faces(wB)!.a,
      wB,
      house,
      walls,
      pieces,
      inward,
      input.plot,
      input.house,
    );
    return { status: "one-front", readings: [r], back: r.back, notes };
  }
  const rA = reading(
    wA.o,
    "address-street",
    fA.a,
    wA,
    house,
    walls,
    pieces,
    inward,
    input.plot,
    input.house,
  );
  if (!wB || dot(wB.o, wA.o) > 0.985 || fA.a <= DOUBT_DEG)
    return { status: "one-front", readings: [rA], back: rA.back, notes };
  const rB = reading(
    wB.o,
    "nearest-public",
    faces(wB)!.a,
    wB,
    house,
    walls,
    pieces,
    inward,
    input.plot,
    input.house,
  );
  const toMP = (r: Region): MP =>
    r.map(
      (p) => [ringOf(p.outer), ...p.holes.map(ringOf)].map((ring) => [...ring, ring[0]!]) as Ring[],
    );
  const both = I(toMP(rA.back), toMP(rB.back));
  notes.push(
    `The address side is turned ${Math.round(fA.a)}° from the street it faces, so the front is in doubt: both it and the main wall nearest public area are drawn, and the back yard is what both agree on until the entrance is known.`,
  );
  return { status: "two-fronts", readings: [rA, rB], back: toRegion(both), notes };
}

/** Region boolean with the snap-and-retry fallback (clipRegions has none). */
export function safeClip(
  a: Region,
  b: Region,
  kind: "union" | "intersection" | "difference",
): Region {
  const toMP = (r: Region): MP =>
    r.map(
      (p) => [ringOf(p.outer), ...p.holes.map(ringOf)].map((ring) => [...ring, ring[0]!]) as Ring[],
    );
  return toRegion(op(kind, toMP(a), [toMP(b)]));
}

/**
 * What lies beyond each 0.5 m of the plot line, looking outward in steps up to probeM and taking
 * the first area found (plot boundaries and the topographic map do not line up exactly, so a
 * street can start a little beyond the line). Water narrower than ditchWidthM on average is a
 * ditch (sloot): not public area (Bbl; IPLO example 4).
 */
export function probeEdges(
  plot: Polygon,
  areas: { kind: string; outline: Polygon }[] | null,
): RuleEdge[] {
  const out: RuleEdge[] = [];
  const width = (p: Polygon) => {
    let per = 0;
    for (let i = 0; i < p.length; i++) per += len(sub(p[(i + 1) % p.length]!, p[i]!));
    return per > 0 ? (2 * Math.abs(signedArea(p))) / per : 0;
  };
  const steps = [0.5, 1, 1.5, BACK_YARD_RULE.probeM];
  for (let e = 0; e < plot.length; e++) {
    const a = plot[e]!;
    const b = plot[(e + 1) % plot.length]!;
    const L = len(sub(b, a));
    if (L < 1e-3) continue;
    const n = outwardNormal(plot, a, b);
    const k = Math.max(1, Math.round(L / 0.5));
    for (let i = 0; i < k; i++) {
      const f0 = i / k;
      const f1 = (i + 1) / k;
      const m = add(a, mul(sub(b, a), (f0 + f1) / 2));
      let kind: RuleEdge["kind"] = areas === null ? "unknown" : "neighbour";
      for (const d of steps) {
        const q = add(m, mul(n, d));
        const hit = areas?.find((x) => contains(x.outline, q));
        if (hit) {
          kind =
            hit.kind === "water"
              ? width(hit.outline) < BACK_YARD_RULE.ditchWidthM
                ? "ditch"
                : "water"
              : hit.kind === "rear-path"
                ? "rear-path"
                : "public";
          break;
        }
      }
      const last = out[out.length - 1];
      if (last && last.edge === e && last.kind === kind && Math.abs(last.to - f0) < 1e-9)
        last.to = f1;
      else out.push({ edge: e, from: f0, to: f1, kind });
    }
  }
  return out;
}

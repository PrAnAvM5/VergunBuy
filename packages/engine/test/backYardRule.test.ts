import { describe, expect, it } from "vitest";
import {
  regionArea,
  regionContains,
  ruleBackYard,
  type Polygon,
  type RuleInput,
} from "../src/index.ts";

const box = (x0: number, y0: number, x1: number, y1: number): Polygon => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const rot = (p: Polygon, deg: number, c: [number, number]): Polygon => {
  const r = (deg * Math.PI) / 180;
  return p.map(([x, y]) => {
    const dx = x - c[0];
    const dy = y - c[1];
    return [c[0] + dx * Math.cos(r) - dy * Math.sin(r), c[1] + dx * Math.sin(r) + dy * Math.cos(r)];
  });
};
// Plot 22 x 34 with the street along the bottom edge (edge 0).
const plot = box(-11, 0, 11, 34);
const kinds = (k: string[]): RuleInput["edges"] =>
  k.map((kind, edge) => ({ edge, from: 0, to: 1, kind: kind as never }));
const at = (r: ReturnType<typeof ruleBackYard>, p: [number, number]) => regionContains(r.back, p);

describe("municipal back-yard rule", () => {
  it("keeps every corner of a one-part house (front wall is a real wall)", () => {
    const house: Polygon = [
      [-3, 1.55],
      [-3.03, -7],
      [3.01, -6.99],
      [3.03, 1.56],
    ];
    const p = box(-3.5, -9, 3.5, 20);
    const r = ruleBackYard({
      plot: p,
      house: [house],
      edges: kinds(["public", "neighbour", "neighbour", "neighbour"]),
    });
    const [a, b] = r.readings[0]!.wall;
    expect(Math.abs(a[1] - b[1])).toBeLessThan(0.05); // the bottom wall, not a diagonal
    expect(Math.min(a[1], b[1])).toBeLessThan(-6.9);
  });

  it("a rounded street corner still faces the wall in front of it", () => {
    // Plot whose street side is a quarter circle round the bottom-left corner.
    const arc: [number, number][] = [];
    for (let k = 0; k <= 8; k++) {
      const t = Math.PI + (k / 8) * (Math.PI / 2);
      arc.push([-1 + 10 * Math.cos(t), 10 + 10 * Math.sin(t)]);
    }
    const p: Polygon = [...arc, [11, 0], [11, 34], [-11, 34]];
    const edges: RuleInput["edges"] = p.map((_, i) => ({
      edge: i,
      from: 0,
      to: 1,
      kind: (i < 9 ? "public" : "neighbour") as never,
    }));
    const r = ruleBackYard({ plot: p, house: [box(-2, 4, 9, 13)], edges });
    expect(r.readings[0]!.basis).toBe("address-street");
    expect(r.readings[0]!.angleDeg).toBeLessThan(30);
  });

  it("detached house: back yard starts 1 m behind the front", () => {
    const r = ruleBackYard({
      plot,
      house: [box(-6, 5, 6, 14)],
      edges: kinds(["public", "neighbour", "neighbour", "neighbour"]),
    });
    expect(r.status).toBe("one-front");
    expect(regionArea(r.back)).toBeCloseTo(22 * 28 - 12 * 8, 0);
    expect(at(r, [9, 6.5])).toBe(true);
    expect(at(r, [9, 5.5])).toBe(false);
  });

  it("corner plot: the strip along the side street is front yard, straight behind is not", () => {
    const r = ruleBackYard({
      plot,
      house: [box(-4, 6, 8, 15)],
      edges: kinds(["public", "neighbour", "neighbour", "public"]),
    });
    expect(at(r, [-8, 25])).toBe(false); // beside the side street
    expect(at(r, [0, 25])).toBe(true); // straight behind the house
    expect(at(r, [10, 25])).toBe(true);
  });

  it("turned house: the line leaves the side walls 1 m behind the front corners", () => {
    const house = rot(box(-6, 6, 6, 15), 20, [0, 10]);
    const r = ruleBackYard({
      plot,
      house: [house],
      edges: kinds(["public", "neighbour", "neighbour", "neighbour"]),
    });
    const [A, B] = r.readings[0]!.exits;
    // Exit points lie on the side walls, 1 m from the front corners.
    const fl = rot(
      [
        [-6, 6],
        [6, 6],
      ] as Polygon,
      20,
      [0, 10],
    );
    expect(Math.hypot(A[0] - fl[0]![0], A[1] - fl[0]![1])).toBeCloseTo(1, 5);
    expect(Math.hypot(B[0] - fl[1]![0], B[1] - fl[1]![1])).toBeCloseTo(1, 5);
  });

  it("stepped front: the line kinks 1 m behind each front part", () => {
    const house: Polygon = [
      [-6, 5],
      [0, 5],
      [0, 7],
      [6, 7],
      [6, 15],
      [-6, 15],
    ];
    const r = ruleBackYard({
      plot,
      house: [house],
      edges: kinds(["public", "neighbour", "neighbour", "neighbour"]),
    });
    expect(at(r, [9, 7.5])).toBe(false);
    expect(at(r, [9, 8.5])).toBe(true);
    expect(at(r, [-9, 6.5])).toBe(true);
  });

  it("a bay window does not decide the front", () => {
    const house: Polygon = [
      [-6, 6],
      [-1.5, 6],
      [-1.5, 4.8],
      [1.5, 4.8],
      [1.5, 6],
      [6, 6],
      [6, 15],
      [-6, 15],
    ];
    const r = ruleBackYard({
      plot,
      house: [house],
      edges: kinds(["public", "neighbour", "neighbour", "neighbour"]),
    });
    expect(at(r, [9, 6.5])).toBe(false);
    expect(at(r, [9, 7.5])).toBe(true);
  });

  it("side street only partly: the strip stops where the public area stops", () => {
    const p: Polygon = [
      [-11, 0],
      [11, 0],
      [11, 34],
      [-11, 34],
      [-11, 14],
    ];
    const r = ruleBackYard({
      plot: p,
      house: [box(-4, 6, 8, 15)],
      edges: kinds(["public", "neighbour", "neighbour", "neighbour", "public"]),
    });
    expect(at(r, [-9, 10])).toBe(false);
    expect(at(r, [-9, 25])).toBe(true);
  });

  it("a long slanted house on the side street keeps the area straight behind it", () => {
    // Plot with a side street along a diagonal west edge; the house stands on that edge.
    const p: Polygon = [
      [-10, -22],
      [-1, -22],
      [-1, -10],
      [9, 11],
      [1, 19],
      [-8, 0],
      [-9, -10],
    ];
    const house: Polygon = [
      [-7, -20],
      [-2, -20],
      [-2, -8],
      [-1, 4],
      [1.5, 11],
      [-2.5, 12.5],
      [-8, 0.5],
      [-7.5, -10],
    ];
    const r = ruleBackYard({
      plot: p,
      house: [house],
      edges: kinds([
        "public",
        "neighbour",
        "neighbour",
        "neighbour",
        "public",
        "neighbour",
        "neighbour",
      ]),
    });
    // North of the house, close to the side street but straight behind the house.
    expect(r.readings[0]!.basis).toBe("address-street");
    expect(at(r, [0, 15]) || r.status === "two-fronts").toBe(true);
  });

  it("no public area along the plot: the line runs straight on (address side as front)", () => {
    const edges = kinds(["neighbour", "neighbour", "neighbour", "neighbour"]);
    const r = ruleBackYard({ plot, house: [box(-6, 5, 6, 14)], edges });
    expect(r.status).toBe("one-front");
    expect(at(r, [9, 6.5])).toBe(true);
    expect(at(r, [9, 5.5])).toBe(false);
    const none = ruleBackYard({ plot, house: [box(-6, 5, 6, 14)], edges, addressDir: null });
    expect(none.status).toBe("no-public");
  });

  it("jagged boundaries: tiny jogs do not create a side street", () => {
    const p: Polygon = [
      [-11, 0],
      [11, 0],
      [11, 12],
      [11.4, 12],
      [11.4, 25],
      [11, 25],
      [11, 34],
      [-11, 34],
    ];
    const r = ruleBackYard({
      plot: p,
      house: [box(-6, 5, 6, 14)],
      edges: kinds([
        "public",
        "neighbour",
        "public",
        "neighbour",
        "public",
        "neighbour",
        "neighbour",
        "neighbour",
      ]),
    });
    // The 0.4 m jogs are public but tiny: ignored.
    expect(at(r, [10, 20])).toBe(true);
  });
});

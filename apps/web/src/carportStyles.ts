/**
 * Carport styles for the 3D view. The check is the same for every style: the same footprint and
 * at most 2.5 m high (curved and pitched roofs stay under that at the top). No three.js here.
 */
export type CarportStyle =
  "flat-4" | "cantilever-2" | "arch-4" | "wave-2" | "gable-4" | "lean-4" | "solar-4";

export const CARPORT_STYLES: Record<CarportStyle, { label: string; note: string }> = {
  "flat-4": {
    label: "Classic flat roof · 4 posts",
    note: "Aluminium frame with an opal polycarbonate roof.",
  },
  "cantilever-2": {
    label: "Cantilever · 2 posts",
    note: "Posts on one side only (the side nearest the house or plot line); the roof hangs free over the car.",
  },
  "arch-4": {
    label: "Arched roof · 4 posts",
    note: "Curved polycarbonate roof on four slim posts.",
  },
  "wave-2": {
    label: "Curved cantilever · 2 posts",
    note: "Two posts on one side with curved arms sweeping over the car.",
  },
  "gable-4": {
    label: "Gable roof · 4 posts (timber)",
    note: "Timber posts and beams with a pitched roof, like a small house roof.",
  },
  "lean-4": {
    label: "Mono-pitch (sloped) · 4 posts",
    note: "A single sloping roof, high on one side, for rain run-off.",
  },
  "solar-4": {
    label: "Solar roof · 4 posts",
    note: "Flat steel frame carrying solar panels.",
  },
};

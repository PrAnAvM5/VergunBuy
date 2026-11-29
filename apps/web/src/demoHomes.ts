/**
 * Homes for the live demo: always looked up live (never a recording). Picked by
 * scripts/demo-search.ts from 450 random Woensdrecht homes, then checked in a laptop browser
 * (29 Nov 2026): each loads in about 1–4 s and turns green as the hint says.
 */
export interface DemoHome {
  street: string;
  village: string;
  postcode: string;
  number: string;
  addition?: string;
  access: "registered" | "possible";
  /** What to do in Carport 2D to get a permit-free (green) spot. */
  hint: string;
}

export const DEMO_HOMES: DemoHome[] = [
  {
    street: "Rijzendeweg 36",
    village: "Woensdrecht",
    postcode: "4634TZ",
    number: "36",
    access: "registered",
    hint: "Green straight away",
  },
  {
    street: "Bakkerstraat 10",
    village: "Huijbergen",
    postcode: "4635EB",
    number: "10",
    access: "registered",
    hint: "Green straight away (2 spots)",
  },
  {
    street: "Sint Dionysiusstraat 43",
    village: "Putte",
    postcode: "4645HJ",
    number: "43",
    access: "registered",
    hint: "Remove objects → 5 green spots",
  },
  {
    street: "Bergsestraat 46",
    village: "Huijbergen",
    postcode: "4635RD",
    number: "46",
    access: "registered",
    hint: "Remove objects → 3 green",
  },
  {
    street: "Nederheide 25",
    village: "Woensdrecht",
    postcode: "4634TH",
    number: "25",
    access: "registered",
    hint: "Remove objects → 2 green",
  },
  {
    street: "Rijzendeweg 40",
    village: "Woensdrecht",
    postcode: "4634TZ",
    number: "40",
    access: "registered",
    hint: "Remove objects → 2 green",
  },
  {
    street: "Sint Dionysiusstraat 5",
    village: "Putte",
    postcode: "4645HH",
    number: "5",
    access: "registered",
    hint: "Remove objects → 1 green",
  },
  {
    street: "Tuinstraat 1",
    village: "Woensdrecht",
    postcode: "4634VR",
    number: "1",
    access: "possible",
    hint: "Tick the kerb → 5 green",
  },
  {
    street: "Dorpsstraat 28",
    village: "Woensdrecht",
    postcode: "4634TR",
    number: "28",
    access: "possible",
    hint: "Kerb → 1 green; kerb + remove objects → 6",
  },
  {
    street: "Nederheide 2d",
    village: "Woensdrecht",
    postcode: "4634TJ",
    number: "2",
    addition: "d",
    access: "possible",
    hint: "Needs both: kerb + remove objects → 2 green",
  },
];

export function demoHref(h: DemoHome): string {
  return `#/check/${h.postcode}/${h.number}${h.addition ? `/${h.addition}` : ""}`;
}

/**
 * Homes for the live demo: always looked up live (never a recording). Picked by
 * scripts/demo-search.ts from 450 random Woensdrecht homes, then checked in a laptop browser
 * (29 Nov 2026): each loads in a few seconds and has a permit-free spot, as scanned or after
 * removing garden objects and/or ticking the kerb.
 */
export interface DemoHome {
  street: string;
  village: string;
  postcode: string;
  number: string;
  addition?: string;
  access: "registered" | "possible";
}

export const DEMO_HOMES: DemoHome[] = [
  {
    street: "Rijzendeweg 36",
    village: "Woensdrecht",
    postcode: "4634TZ",
    number: "36",
    access: "registered",
  },
  {
    street: "Bakkerstraat 10",
    village: "Huijbergen",
    postcode: "4635EB",
    number: "10",
    access: "registered",
  },
  {
    street: "Dennenlaan 37",
    village: "Hoogerheide",
    postcode: "4631BE",
    number: "37",
    access: "registered",
  },
  {
    street: "Bergsestraat 46",
    village: "Huijbergen",
    postcode: "4635RD",
    number: "46",
    access: "registered",
  },
  {
    street: "Nederheide 25",
    village: "Woensdrecht",
    postcode: "4634TH",
    number: "25",
    access: "registered",
  },
  {
    street: "Rijzendeweg 40",
    village: "Woensdrecht",
    postcode: "4634TZ",
    number: "40",
    access: "registered",
  },
  {
    street: "Sint Dionysiusstraat 5",
    village: "Putte",
    postcode: "4645HH",
    number: "5",
    access: "registered",
  },
  {
    street: "Tuinstraat 1",
    village: "Woensdrecht",
    postcode: "4634VR",
    number: "1",
    access: "possible",
  },
  {
    street: "Dorpsstraat 28",
    village: "Woensdrecht",
    postcode: "4634TR",
    number: "28",
    access: "possible",
  },
  {
    street: "Nederheide 2d",
    village: "Woensdrecht",
    postcode: "4634TJ",
    number: "2",
    addition: "d",
    access: "possible",
  },
];

export function demoHref(h: DemoHome): string {
  return `#/check/${h.postcode}/${h.number}${h.addition ? `/${h.addition}` : ""}`;
}

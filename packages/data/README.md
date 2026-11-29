# @vergunbuy/data

Data adapters and the lookup pipeline. Turns an address into a validated _plot context_: the plot,
house, neighbours, public space, garden objects, zoning and permits, each with its source and
data quality, plus a full trace of every step.

## Usage

```ts
import { findAddress, buildPlotContext, carportSite } from "@vergunbuy/data";
import { Tracer } from "@vergunbuy/engine";

const tracer = new Tracer();
const address = await tracer.step("find-address", "Find the address", (ctx) =>
  findAddress({ postcode: "4635RD", number: 46 }, ctx, fetch),
);
const context = await buildPlotContext(address, tracer, fetch);
const { site, gate } = carportSite(context, ruleset, freshness); // input for @vergunbuy/engine
```

Pass any `fetch`-compatible function: the browser's `fetch` live, or `fixtureFetch(recording)` to
replay a recorded home offline.

## Modules

| Module                                       | Role                                                                                                                             |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `plotContext.ts`                             | The pipeline: 17 traced steps from address to plot context.                                                                      |
| `prefetch.ts`                                | Starts every plot-only request as soon as the plot is known; buffers answers; resends a hung PDOK or 3D BAG request after 2.5 s. |
| `http.ts`                                    | Fetch with timeouts, schema validation and trace reporting.                                                                      |
| `carportSite.ts`                             | Builds the engine's carport site from a plot context, and decides when no check is offered (flats, shared plots).                |
| `fixtureFetch.ts`                            | Replays recorded responses for tests and recorded example homes.                                                                 |
| `sources/locatieserver.ts`                   | Address search (PDOK Locatieserver).                                                                                             |
| `sources/ogc.ts`                             | PDOK OGC API features: BAG, BRK, BGT, NWB, RCE.                                                                                  |
| `sources/threedbag.ts`                       | Building heights and roofs (3D BAG).                                                                                             |
| `sources/ahn.ts`, `sources/boundary.ts`      | AHN height grid, laser echoes and the infrared photo.                                                                            |
| `sources/legal.ts`, `sources/zoningTiles.ts` | Zoning plans: the prebuilt tiles file first, the API as fallback.                                                                |
| `sources/permits.ts`                         | Permit history from the municipal publications.                                                                                  |
| `registers/municipalMonuments.ts`            | Woensdrecht's own monument list.                                                                                                 |

## Design rules

- Every response is validated before use. Bad or missing data degrades a quality domain to
  _partial_ or _missing_; it never becomes a pass.
- Only the address and the plot are critical: any other failure affects its own part.
- Every call is recorded in the trace with its host, path, status and time.

## Tests

```sh
pnpm vitest run packages/data
```

The tests run the full pipeline offline on the recorded homes in [`fixtures/`](../../fixtures).

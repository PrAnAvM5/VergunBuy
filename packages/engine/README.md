# @vergunbuy/engine

The rules engine: pure, deterministic, browser-safe TypeScript. Data goes in, a verdict comes out,
with no network calls, no randomness and no AI. The same engine runs in the web app, the tests and
the offline scripts.

## Usage

```ts
import { prepare, options, evaluate, CARPORT_PRESETS } from "@vergunbuy/engine";

const prep = prepare(site); // site model for one plot (from @vergunbuy/data)
const spots = options(prep, CARPORT_PRESETS.single); // up to six numbered spots, best first
const verdict = evaluate(prep, spots[0].placement); // every check for one placement
```

Each `verdict` has a colour (`green`, `amber`, `red`), a headline, the car route, and every check
with its outcome (`pass`, `fail`, `unknown`), reason, rule id and article.

## Modules

| Module                                                        | Role                                                                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `facts.ts`, `confidence.ts`                                   | Facts with a certainty label: measured, derived, assumed, user-answered or unknown.        |
| `quality.ts`                                                  | Data completeness per domain; a check can only pass on complete data.                      |
| `trace.ts`                                                    | The pipeline trace: every step, its calls, timing and status.                              |
| `geometry.ts`, `rd.ts`                                        | 2D geometry in metres (RD New) and coordinate helpers.                                     |
| `ruleset.ts`                                                  | Schema and loader for the versioned rule files in `rulesets/`.                             |
| `concepts/edges.ts`, `concepts/sides.ts`, `concepts/frame.ts` | Plot edges (street, neighbour, ditch, open), sides and the front of the plot.              |
| `concepts/backYardRule.ts`                                    | The back yard (achtererfgebied) as the municipality draws it.                              |
| `concepts/obstacles.ts`, `concepts/boundary.ts`               | Garden objects from the laser scan; what stands on the plot line.                          |
| `concepts/access.ts`, `concepts/kerb.ts`                      | Ways in: registered exits, roads along the plot, pavement crossings.                       |
| `concepts/legal.ts`                                           | Zoning areas on the plot, monuments, protected views, safety distances.                    |
| `rules/areaLimit.ts`                                          | The back-yard area limit of art. 22.36.                                                    |
| `vehicle.ts`                                                  | Car sizes, turning circles and route planning.                                             |
| `carport.ts`                                                  | The carport model: preparation, spot search (`options`), checks (`evaluate`) and verdicts. |

## Verdict logic

- **Red**: the carport does not fit, or no car can reach it.
- **Green**: every group passes on complete data: fit and access, permit-free (22.27), allowed by
  law (22.36), exceptions clear, building rules, and rules up to date.
- **Amber**: everything else, with a headline that names what stands in the way.

## Tests

```sh
pnpm vitest run packages/engine
```

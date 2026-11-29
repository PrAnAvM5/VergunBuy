# VergunBuy web app

The browser app at https://pranavm5.github.io/VergunBuy/. It runs the whole lookup and the rules
engine in the browser, using [`@vergunbuy/data`](../../packages/data) and
[`@vergunbuy/engine`](../../packages/engine), and calls the [API](../api) only for requests that
need a key or heavy processing.

Built with Vite and TypeScript, OpenLayers for the map and Three.js for 3D. No UI framework.

## Pages

| Route                                      | Page                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------- |
| `#/`                                       | Home: the address form and a short explanation.                                     |
| `#/check/<postcode>/<number>[/<addition>]` | The check: summary cards and the tabs below. Add `?view=` to open a tab directly.   |
| `#/check/...?rec=<batch>/<home>`           | A recorded example home, replayed offline exactly as recorded.                      |
| `#/examples`                               | The 60 recorded example homes from the validation runs.                             |
| `#/system`                                 | System view of the last check: pipeline, timing, data completeness, sources, flags. |
| `#/about`                                  | How it works: the animated data-flow diagram for the last check.                    |

### Tabs on the check page

| Tab (`?view=`)                       | What it shows                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------- |
| Map and aerial photo (`map`)         | OpenLayers map with the aerial photo, plot, buildings and layers.                     |
| 2D plan (`2d`)                       | Plot, house, buildings, vegetation, kerb, measured front yard and garden.             |
| 3D view (`3d`)                       | 3D BAG buildings, laser-scanned trees and hedges, street, kerb, footpath, lamp posts. |
| Street View and 3D photos (`street`) | Links to Street View and 3D photos at the address.                                    |
| Carport 2D (`carport2d`)             | The carport planner: numbered spots, car route, manual toggles, rule checks.          |
| Carport 3D (`carport3d`)             | The same spot in 3D, with carport styles, car types and an animated drive in/out.     |

![System view](../../docs/images/system-view.png)

## Source layout

| File                                              | Role                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/main.ts`                                     | Router and page switching.                                                          |
| `src/run.ts`                                      | Runs a lookup (live or recorded) and keeps the last result for the other pages.     |
| `src/views/`                                      | Pages: `home`, `check`, `examples`, `system`, `about`.                              |
| `src/carportSession.ts`                           | Carport planner state: options, selection, cleared objects, kerb and front choices. |
| `src/carport2d.ts`, `src/carport3d.ts`            | The two carport views.                                                              |
| `src/carportStyles.ts`, `src/carportModels.ts`    | Carport styles and their 3D models.                                                 |
| `src/carShapes.ts`, `src/car3d.ts`                | Car types and their 3D models.                                                      |
| `src/plan.ts`, `src/plan2d.ts`, `src/plotLine.ts` | The 2D plan and its layers.                                                         |
| `src/scene3d.ts`                                  | The 3D scene: terrain, buildings, vegetation, street furniture.                     |
| `src/map.ts`                                      | The OpenLayers map.                                                                 |
| `src/inspector.ts`                                | Developer details: every object's facts, source and derivation.                     |
| `src/format.ts`                                   | Shared formatting and the data-quality card.                                        |
| `src/style.css`                                   | All styles, on one type scale (`--fs-xs` to `--fs-lg`).                             |
| `legacy/`                                         | The first MVP prototype, kept unchanged for reference.                              |

## Development

```sh
pnpm --filter @vergunbuy/web dev       # http://localhost:5173
pnpm --filter @vergunbuy/web build     # production build in dist/
pnpm --filter @vergunbuy/web preview   # serve the build on http://localhost:4173
```

`dev` and `build` first run `scripts/validation-index.ts`, which copies the validation runs from
`reports/` into `public/validation/` so the recorded example homes can be opened in the app.

The prebuilt Woensdrecht zoning tiles are not in the repository. The deploy workflow downloads them
from the `zoning-woensdrecht` release into `public/zoning/woensdrecht/`. Without them, the app
asks the zoning service through the API instead.

## Deployment

Every push to `main` builds the app and publishes it to GitHub Pages
(`.github/workflows/pages.yml`).

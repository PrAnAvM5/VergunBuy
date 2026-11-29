# VergunBuy API

A small HTTP API built with [Hono](https://hono.dev). It does only what a browser cannot:
calls APIs that need a key, reads the national laser point cloud, and searches the municipal
publications. Everything else runs in the browser.

Runs as Vercel Functions in production (region `fra1`, Frankfurt, close to the Dutch data
services) and as a Node server locally.

## Endpoints

All routes are served under `/api`.

| Method | Route                                 | Purpose                                                                                                      |
| ------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/health`                             | Status and version.                                                                                          |
| `GET`  | `/search?postcode=&number=&addition=` | Address search with BAG ids and RD coordinates.                                                              |
| `POST` | `/ahn/echoes`                         | Laser echoes per 0.5 m cell near the plot, used to tell plants from solid objects.                           |
| `POST` | `/ahn/ground`                         | Ground-classified laser points in narrow strips. Not used by the app since the kerb measurement was removed. |
| `POST` | `/permits`                            | Permits published for an address in the municipal gazette.                                                   |
| `POST` | `/rp/zoning`                          | Zoning objects from Ruimtelijke Plannen (fallback when the prebuilt zoning file has no tile).                |
| `GET`  | `/dso/status`                         | Whether the DSO keys are configured (never the keys themselves).                                             |
| `GET`  | `/dso/spec`                           | A reduced description of the DSO API.                                                                        |
| `GET`  | `/dso/regelingen`                     | Rule documents that apply at a point, valid today or on a given date.                                        |

Responses carry `{ data?, error?, trace, requestId }`. Errors have a stable `code`
(for example `ADDRESS_NOT_FOUND`, `OUTSIDE_PILOT`, `UPSTREAM_TIMEOUT`) and a message that is safe
to show to users.

## Configuration

| Variable          | Required         | Purpose                                                                    |
| ----------------- | ---------------- | -------------------------------------------------------------------------- |
| `DSO_API_KEY`     | For `/dso/*`     | DSO (Omgevingsloket) API key.                                              |
| `DSO_API_KEY_PRE` | No               | DSO pre-production key.                                                    |
| `RP_API_KEY`      | For `/rp/zoning` | Ruimtelijke Plannen v4 API key.                                            |
| `ALLOWED_ORIGINS` | No               | Comma-separated CORS allowlist; defaults to the live site and local ports. |
| `APP_VERSION`     | No               | Version reported by `/health`.                                             |
| `PORT`            | No               | Local port, default `8787`.                                                |

The environment is validated at startup. Keys live only in the Vercel project settings and GitHub
secrets; they never appear in code, logs or responses.

## Protection

- A fixed list of operations: no pass-through to arbitrary URLs.
- Input validated with zod on every route.
- Per-IP rate limits on the expensive routes (`/ahn/*`, `/permits`, `/rp/*`).
- Timeouts and caching on every upstream call.
- CORS limited to the allowed origins.

## Development

```sh
pnpm dev:api                                  # http://localhost:8787/api/health
pnpm --filter @vergunbuy/api run build:vercel # bundle for Vercel
```

Deployment is automatic: Vercel rebuilds when `apps/api`, `packages`, the lockfile or `vercel.json`
change (see `vercel.json`), and `.github/workflows/deploy-check.yml` smoke-tests each deployment.

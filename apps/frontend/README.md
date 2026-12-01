# ZImage static frontend

Run `pnpm dev:split` from the repository root to start Vite and the local Next.js API. The launcher checks the backend identity and configures the same-origin `/api` proxy. [Local development](../../README.md#本地开发)

## Runtime

The frontend reuses the workspace, account forms, credits, commerce UI and HTTP gateways under `apps/web`. Browser navigation, authentication, captcha and asset URLs are adapted in `src/platform/`. Vite refreshes account data over HTTP. The workspace keeps private state scoped to its owner across navigation and discards late responses after an account switch. [Platform aliases](build/aliases.ts) · [Browser dependency checks](build/client-boundary.ts)

The public homepage can render before the private runtime loads. The build prerenders `/`, `/home`, `/create`, `/terms` and `/privacy`. Known private routes use a noindex shell. Nginx supplies HTTP redirects and status codes. [Public render entry](src/prerender.tsx) · [Route policy](src/route-policy.ts) · [Nginx configuration](../../ops/aliyun/split.nginx.conf)

## Build and check

Run `pnpm --filter @zimage/frontend test:run` for the frontend suite. Run `pnpm build:frontend` with both build inputs set. The paired build script contains the exact descriptor used for releases. [Build script](../../ops/aliyun/production/build.sh)

| Input | Purpose |
| --- | --- |
| `ZIMAGE_ASSET_NAMESPACE` | Namespaces the browser bundle under `/frontend-assets/<namespace>/`. |
| `ZIMAGE_FRONTEND_COMPATIBILITY` | JSON containing `apiRequirements` and `allowedBackendReleases`. The runtime checks the backend's API version, capabilities and release identity. |

The browser and server-render builds, public asset copy, prerender and final resource check verify the same source snapshot. The build writes candidate metadata in `dist/.release/candidate.json`. Packaging verifies candidate identity and release evidence separately. [Package scripts](package.json) · [Release procedure](../../doc/merge-to-release.md)

Public examples use `publicAssetUrl()` and a pinned path and digest manifest. The copy and build checks validate reviewed images and license notices. User uploads use private storage. [Image manifest](../../ops/aliyun/public-images.json) · [Shared paths](../web/features/commerce/public-image-paths.json) · [Frontend allowlist](build/public-asset-allowlist.json) · [Local image preview](EXTERNAL-IMAGE-PREVIEW.md)

The October frontend handoff and API gap notes record the migration as it stood then. The project ledger records subsequent acceptance and release results. [Historical handoff](HANDOFF.md) · [Historical API notes](BACKEND-GAPS.md) · [Project progress](../../doc/project-progress.md)

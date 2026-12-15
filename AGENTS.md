# ZImage

电商图片工作台。生产环境由 Nginx 在同一域名下提供 Vite 页面和 Next.js API。

保留用户已有改动。操作生产、迁移数据库、部署 Edge 或真实扣费前，确认本次授权。

清理缓存时保留 `.design-qa/2026-09-16-real-acceptance/`，其中有付费验收凭证和待核对记录。禁止对整个仓库清理忽略文件。

## 修改入口

- **共享 UI** 优先在 `apps/web/features/` 修改，Vite 和 Next.js 共用这套组件。Vite 页面和平台适配分别在 `apps/frontend/src/pages/` 和 `apps/frontend/src/platform/`。
- **工作区路由**变更要同时核对 `apps/frontend/src/route-policy.ts`、`apps/web/features/workspace/workspace-route.ts` 和 `ops/aliyun/split.nginx.conf`。
- **API** 先查 `packages/domain/src/` 的 Zod 契约，再沿 `apps/web/gateways/` → `apps/web/app/api/` → `apps/web/server/` 核对调用链。对外契约变化时同步更新 `apps/web/server/openapi.ts`。
- **生成与积分**问题先查 `supabase/functions/` 和 `supabase/migrations/`。供应商结果为 `unknown` 时核对原请求，禁止自动重提或退款。补发和对账见[积分操作](doc/credits-operations.md)。

## 本地开发

按 `.node-version` 和 `package.json` 的 `packageManager` 选择 Node 和 pnpm。在仓库根目录运行 `pnpm install --frozen-lockfile`。

- `pnpm dev` 启动 Next.js，`pnpm dev:split` 联调 Vite 和 Next.js。两者都可能连接真实服务。配置参考 `apps/web/.env.example`，测试优先用模拟响应，勿输出密钥。
- `pnpm build` 只构建 Next.js。`pnpm build:frontend` 所需的资源命名空间和兼容配置见 `ops/aliyun/production/build.sh`。

## 验证与交付

- 修复缺陷时用回归测试复现。按包运行相关测试，例如 `pnpm --filter @zimage/web test:run tests/openapi.test.ts`。共享 UI 同时验证 `@zimage/web` 和 `@zimage/frontend`。
- 跨包改动加跑 `pnpm lint`、`pnpm typecheck` 和 `pnpm test:contracts`。完整检查见 `.github/workflows/pr-build.yml` 和 `ops/aliyun/pr-checks.sh`。
- 交付时说明已验证和未验证的范围。若修改了 `ops/aliyun/production/kit.py` 的 `FILES` 清单或所列文件，报告 `KIT_ID` 变化，合并前按[接收器手册](ops/aliyun/production/README.md)核验。

# ZImage

ZImage 是电商图片工作台，支持会话、商品图方案、生成与资产查看。首页在 `/`，创作入口在 `/workspace`，电商工具在 `/create`。

## 第一次运行

1. 按 [.node-version](.node-version) 和 [package.json](package.json) 中的 `packageManager` 准备 Node 和 pnpm。在仓库根目录运行 `pnpm install --frozen-lockfile`。
2. 参考 [Web 环境模板](apps/web/.env.example) 配置本机的 `apps/web/.env.local`。保留已有配置，核对 Supabase 目标。两个开发入口都连接真实服务，聊天、生图和文案优化可能扣费。只检查代码时可直接运行离线单测。
3. 按需要选择一个入口。通过同一页面域名访问 `/api`，不要把服务端密钥放入 Vite 配置。

| 用途                         | 根目录命令       | 默认地址              |
| ---------------------------- | ---------------- | --------------------- |
| Next.js 页面与 API           | `pnpm dev`       | http://127.0.0.1:7788 |
| Vite 页面与 Next.js API 联调 | `pnpm dev:split` | http://127.0.0.1:5173 |

若已有后端或端口被占用，先看 `pnpm dev:split --help`。复用后端时核对其实际 SHA 和允许的前端来源。开发服务运行中需要单独验证 Next 构建时，在 Bash 中用 `NEXT_DIST_DIR=.next-build-qa pnpm build`，避免覆盖运行中的产物。

**保留验收凭证。** `.design-qa/2026-09-16-real-acceptance/` 内有费用记录和待核对请求，Git 不跟踪这些文件。清理前确认进程归属，只选择已停止使用的构建目录，切勿对仓库整体执行忽略文件清理。

## 按任务查阅

| 任务                                 | 入口                                            |
| ------------------------------------ | ----------------------------------------------- |
| 理解产品范围、界面取舍和前后端分工   | [开发与验收](doc/development.md)                |
| 管理积分、核对未知结果、评估模型启用 | [积分操作](doc/credits-operations.md)           |
| PR、成对发布、接收器和异常恢复       | [生产核验手册](ops/aliyun/production/README.md) |
| 检查工具链、契约和凭证完整性         | `pnpm test:contracts`                           |
| 核对开发启动流程                     | `pnpm test:dev-split`                           |

完整检查见 [PR 工作流](.github/workflows/pr-build.yml) 和[分项回归](ops/aliyun/pr-checks.sh)。本地通过的检查只代表对应的环境和输入。

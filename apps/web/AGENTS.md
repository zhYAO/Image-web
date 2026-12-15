# Web

- 改 Next.js API 前，在 `apps/web/node_modules/next/dist/docs/` 查安装版本的对应章节。共享组件也由 Vite 加载，框架差异先核对 [Vite 别名](../frontend/build/aliases.ts)。
- 工作区的会话和时间线以账号网关为准。保留聊天与生图的独立草稿，切换账号时丢弃旧账号的迟到响应。改交互前核对[产品与界面取舍](../../doc/development.md)。
- 涉及付费验收时从根目录运行 `pnpm --filter @zimage/web test:acceptance-budget`。未经明确要求不重新引入浏览器自动化或截图基线。交付时区分模拟、游客、登录和付费验收。

# V2.1 四工具开发与验收

[设计稿](https://www.figma.com/design/UhuJceVw3CZMfIIcy4qlll/?node-id=181-7406) · [开发计划](https://docs.google.com/document/d/1Fum-VitgiSkBBoByKWJbV8wt3ZG3dGAMG2eJKQ_R74E/edit) · [开发约定](development.md)

以 `main` 的 `5c58f3b` 为起点，沿用包含套图、订单和素材复用实现的 `6a0cdcf`。四个工具共用[工作台](../apps/web/features/commerce/workbench/)，同一版本交付。按最新产品要求统一浅色，系统偏好深色时也保持浅色。该要求覆盖原计划 D10、T23 的双主题部分。

## 入口与收费边界

| 工具 | 入口 | 核对重点 |
| --- | --- | --- |
| 商品套图 | `/create/product-set` | 默认上架 5 张。`?mode=compact` 为 3 张。`?mode=custom` 为 1–4 张，提交场景为 `product-main`。商品描述可空。 |
| 爆款图复刻 | `/create/clone` | 1–20 张复刻参考图，0–6 张商品原图。每个输出只使用对应的复刻参考图及商品原图。 |
| A+ 详情页 | `/create/detail` | 商品和风格图合计最多 10 张。普通版每个模块 1 张，高级版每个模块 2 张。按张和整套报价互斥。 |
| 服装商品图 | `/create/apparel-catalog` | 最多 10 张照片，透明 PNG Logo 占 1 个名额。4 个 AI 模块可选，尺码与面料信息图在浏览器免费排版。 |

`/workspace?view=tasks` 负责草稿、异常和进度。`/assets` 负责找图与导出，`?task=<uuid>` 直接定位作品。仅用户点击后才下载。完成后的跨工具入口只带原图去 A+。调整方案、复用配置、单张作参考各自保留不同的资料。

- 价格取自账号可用模型和实时报价。只有点击确认才允许受理付费请求。整套 A+ 另需启用 `ZIMAGE_COMMERCE_PACKAGES_ENABLED`。
- `ZIMAGE_COMMERCE_SUBMIT_ENABLED=false` 暂停普通电商生成、补生、整套付费操作和文案优化。原任务和订单仍可查询。自由生图、对话有各自的控制项。
- 未知回执、存储待确认和供应商待核对均保留原请求。只查原任务或原订单。禁止自动重提、补生或退款。可下载已成功的部分。参见[积分操作](credits-operations.md)。
- 原生服装任务使用 [V2.1 增量迁移](../supabase/migrations/20261219155000_commerce_v21.sql)。本次仅在新的本机隔离库运行。`ZIMAGE_COMMERCE_LEGACY_STORAGE=true` 仅用于获准的旧库兼容验收，在旧库使用 `product-set` 承载服装槽位，保存原模块顺序和尺码快照，最多 6 张服装照片。该选项默认关闭。
- 历史固定排版服装按 `plan.engine` 识别。新任务与其同名，不能按 `scene` 清理数据。旧四项入口退回目录。没有进行历史清理、线上迁移、Edge 发布或生产切换。

## 验收记录

2026 年 12 月 19–20 日，北京时间。使用 Google Chrome 159 的独立配置，访问本机 Vite 与 Next.js。游客回跳在两端分别实测。登录后的生成走本机分离式服务与获准使用的在线账号，使用真实积分。临时会话已单独注销。账号、订单、请求及素材标识只保留在本机验收记录中。

| 范围 | Chrome 实测 | 另行验证 |
| --- | --- | --- |
| 套图 | 上架 5、精简 3、自定义 2，全部出图。手动下载单张与 ZIP，调整后恢复模式。 | 独立指令、切换背景、空描述、报价变化和丢失响应。 |
| 复刻 | 2 张输出，查看对比和下载。验证调序、替换、手动上传及链接失败保留输入。 | 20 张上限与绑定关系。公开域名在本机解析为保留网段，真实 HTTPS 成功导入未验证。直链和网页提取成功用例由本地网络夹具覆盖。 |
| A+ | 普通 4 张，高级 2 组共 4 张，整套订单 2 张。订单可恢复，按规格拼接和打包。 | 验证最多 16 个模块、32 张高级成图，素材组合上限及订单异常。 |
| 服装 | 首单 4 张 AI 图中 2 张成功，整套首屏、面料与工艺微距待核对。可下载 2 张成功图与免费尺码图。另一件商品独立选择 1 个 AI 模块成功。 | 隔离库验证原生任务、10 张照片上限、9 张加 Logo、超限拒绝、按 AI 槽位计费及未决状态。 |
| 工作台 | 对话、自由生图、文案润色与还原。9 组电商作品、自由生图会话、资产定位、草稿恢复、手动转 A+。 | 访客深链、账户切换、图片签名刷新、存储不可用和暂停提交。 |

## 计划用例与代码

| 计划编号 | 核对方法 |
| --- | --- |
| T01–T04 | [付费请求与选图](../apps/web/tests/commerce-recovery.test.ts)、[结果与补生](../apps/web/tests/workbench-results.test.tsx)覆盖未决只查、部分成功、明确失败和旧选图。 |
| T05–T07 | [访问与素材](../apps/web/tests/commerce-access-v21.test.ts)、[原生数据库测试](../supabase/tests/database/commerce_v21.test.sql)、[浏览器排版与导出](../apps/web/tests/workbench-rendering.test.ts)检查照片归属、Logo 像素、付费数量和部分交付。 |
| T08–T11 | [编辑器](../apps/web/tests/workbench-editor.test.tsx)、[方案快照](../apps/web/tests/workbench-plans.test.ts)、[场景契约](../packages/domain/tests/commerce-v21.test.ts)核对空描述、模式、有效原图和复用白名单。 |
| T12–T14 | [资产与任务](../apps/web/tests/workbench-library-ui.test.tsx)、[混合会话](../apps/web/tests/workbench-library.test.ts)、[Web 路由](../apps/web/tests/route-policy.test.ts)、[Vite 路由](../apps/frontend/tests/route-policy.test.ts)核对分组、过期、手动下载、登录回跳和作品定位。 |
| T15–T18 | [编辑器](../apps/web/tests/workbench-editor.test.tsx)、[账号隔离](../apps/web/tests/pending-credits.test.ts)、[链接导入](../apps/web/tests/commerce-link-import.test.ts)核对拒绝原因、存储、上传竞态和复刻绑定。 |
| T19–T22 | [订单恢复](../apps/web/tests/workbench-resume.test.tsx)、[结果页](../apps/web/tests/workbench-results.test.tsx)、[素材访问](../apps/web/tests/commerce-access-v21.test.ts)核对按张与整套、尺寸与拼接、草稿保护、旧数据隔离。 |
| T23 | 桌面 Chrome 测试 1440、1280、1024 和 390 CSS 像素宽度、200% 缩放、深色系统偏好下的浅色界面、键盘与焦点。未使用实体手机。 |
| T24 | [普通电商](../apps/web/tests/commerce-service.test.ts)、[整套订单](../apps/web/tests/commerce-package-route.test.ts)、[文字优化](../apps/web/tests/creative-text-route.test.ts)覆盖旧页面在暂停时的提交。生产切换与回退未执行。 |

隔离库还从旧数据夹具升级，核对已有额度预留及并发锁。完整数据库回归中，两份旧测试在 `6a0cdcf` 和当前版本均未通过。`doubao_edge_relay.test.sql` 遇到旧模型价格不可用，`openai_text_relay.test.sql` 预期删除的两个旧 relay 仍存在。保留现有断言和迁移，单独核对旧模型兼容要求。

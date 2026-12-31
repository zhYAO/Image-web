# 开发与验收

## 产品与界面

- `/` 与 `/home` 是品牌首页。`/workspace` 保留自由生图、对话和四个固定电商工具，`/create` 复用相同顺序。V2.1 统一使用浅色。专用批量入口已退役。参见[路由用例](../apps/web/tests/route-policy.test.ts)、[退役用例](../apps/web/tests/batch-retirement.test.tsx)和[四工具验收清单](v21-acceptance.md)。
- 商品套图提供上架 5 张、精简 3 张和自定义 1–4 张。商品描述与单张修改可跳过。复刻按参考图逐张生成。普通 A+ 支持长图，高级 A+ 的桌面与移动规格分别导出。所有下载均由用户手动触发。
- 服装商品图通过通用电商任务提交，服装照片与可选透明 PNG Logo 共用 10 个名额。只按选中的 AI 模块计费，尺码与面料图由浏览器免费排版。仅导出信息图时不创建付费任务。原生合同见[参考图上限迁移](../supabase/migrations/20261217023000_apparel_reference_limit.sql)和[V2.1 迁移](../supabase/migrations/20261219155000_commerce_v21.sql)。
- 服装成图预览、单张、ZIP 和长图每次都核对归属、版本、导出授权和资源有效期。仅当前选中且成功的图按账号、任务、成图与对象路径短时复用原始字节，最多 90 秒、12 项、合计 20 MiB。另选历史结果仍走原导出授权并重新读取。服装原图连续 20 秒没有数据或整次请求读取用满 90 秒时中止，留出时间渲染。多笔请求同时使用同一次传输时，每笔只等待自己剩余的时间。等待方超时不会中止原传输。超时可在原任务重新载入，不重新生图。普通商品的读取时限不变。
- 服装视图中的侧前方、侧后方都属于侧面，按照片标注。微距选区以原图校正旋转后的坐标为准。扩框保留全部已选像素，原片空间不足时保持现有选区。添加实拍局部要由用户明确点击，占一个参考图名额。微距和其他 AI 镜头一起选时，可用“仅补充参考”追加另一处实拍，保留当前微距位置。新选区与当前标记完全一致时，上传该局部即会绑定微距，不提供单独追加选项。仅标位置不上传裁片，生成结果可能超出选区。工艺细节请对照实拍局部核验。
- 服装原图对比中，实拍和成图可分别点按放大 3 倍。可拖动或按方向键移动。再点一次或在放大区域按 Esc 即可还原。不改变下载画幅，不发起生成。可对比的服装照片超过两张时用下拉框切换。换照片时复位，局部的下载仍取自原片。
- 第 13 版起指定选区的微距成图默认完整适配，未锁定且无 Logo 时仍可手动选微距适配，单边最多裁去 6%。第 14 版起在明确要求取下围巾时，沿袖窿与衣边核对格纹、条纹，保留真实的拼接和贴边。单独拍侧面裤装版型时可平铺侧展，搭配首图时保留挂拍层次。锁定机位、指定支撑、重叠及高低差以实际要求为准。第 15 版起，侧展时在两道裤脚间留出空白，单腿款、连脚款或指定遮挡按原样处理。微距沿框内左右边界核对实际可见的收口，局部不能证明另一侧也存在。第 16 版起，微距选区与已附实拍局部的原图和坐标都匹配时，该镜头的商品参考只发这张局部，可选 Logo 排在其后。整组原图仍用于其他镜头和原图对比。移框或只标位置时使用整组参考。第 16 版已框选的微距在完整适配时仅延展平滑的边缘。若某边在 4 像素内出现超过 24 级的通道差异，该侧留白，避免把线头或轮廓扩散到补边。透明图仍保留透明区域。
- 第 17 版起，对明确去掉围巾或披肩的格纹、条纹穿搭，区分“扣上下的主料”等位置描述和“扣上外套”等开合动作。单张明确的穿法优先，未要求敞开时不自动敞开。背面和侧面不补正面。旧订单继续使用原拍摄版本，手动升级后重新报价。见[拍摄约束与回放](../apps/web/tests/garment-evidence.test.ts)及[原图取景](../apps/web/tests/garment-detail.test.ts)。
- 第 18 版把穿搭状态、可见面与印花清晰度分开记录。需要全貌时先排除明确缺失的证据。保留实拍侧向和衣片前后关系，整理垂坠与投影。对照图可从实拍原件另取局部。旧单恢复、新建升级、同面证据与重绘边界见[原片标注](../apps/web/tests/garment-source.test.ts)和[还原规则](../apps/web/tests/garment-restoration.test.ts)。
- 选技能、讨论、保存草稿都不表示同意生成。确认时清楚展示选中的方案版本、张数、模型与费用。结果保留部分完成和待核对状态。
- 商品图片和方案是视觉主体。导航和短浮层可使用玻璃材质，复杂照片上对比不足时用实色。输入区、费用确认、登录和图片检查保持实色。除[主题对比度](../apps/web/tests/theme-material.test.ts)外，人工核对实际背景上的可读性、键盘焦点和减少动态效果。

## 为什么要验证两端

Vite 通过[别名](../apps/frontend/build/aliases.ts)复用 Web 组件和网关。平台差异由浏览器适配层处理，Next.js API 持有服务端依赖。Nginx 负责真实 HTTP 状态、重定向和静态资源。浏览器路由单测不能验证入口配置。改动深链时，在仓库根目录同时检查两端路由和入口配置。

```sh
pnpm --filter @zimage/frontend --filter @zimage/web test:run tests/route-policy.test.ts
python3 -B -m unittest ops.aliyun.test_split_ingress
```

- **公共示例图**　同时核对[锁定清单](../ops/aliyun/public-images.json)、[共享路径](../apps/web/features/commerce/public-image-paths.json)和[Vite 白名单](../apps/frontend/build/public-asset-allowlist.json)。修改构建期公共地址要重建两端。`external-preview` 产物不能充当正式验收，用户上传留在私有存储。
- **制品**　[成对构建](../ops/aliyun/production/build.sh)记录源码、兼容描述和迁移树。跨机交接用 [Linux 交接工具](../ops/aliyun/linux-handoff.py)核验源身份，按[字体准备脚本](../ops/aliyun/prepare-candidate-fonts.mjs)和[回归脚本](../ops/aliyun/pr-checks.sh)准备字体。独立资源须保留许可和来源。框架升级分别检查依赖版本、[已审查源码](../ops/aliyun/backend/next-source-profiles.json)和实际加载版本。
- **开发内存**　Linux 上运行 [reproduce.mjs](../scripts/dev-memory/reproduce.mjs) 需要仓库外全新的绝对输出路径。比较静态元素和渲染时创建的对照组，`retained` 表示观测到存留，`untracked` 表示未捕获目标。需断言回收时使用 `--assert-collected`。

## 本地联调链接导入

代理若将公开站点解析为 `198.18.0.0/15`，导入会按保留地址拒绝。首选让代理返回真实 DNS 结果。也可以先通过可信解析器核对目标公网 IPv4，仅在本机启动命令中设置 `ZIMAGE_DEV_IMPORT_ADDRESSES`。例如 `ZIMAGE_DEV_IMPORT_ADDRESSES='{"shop.example.com":"<已核实的公网 IPv4>"}' pnpm dev:split`，使用时替换域名和地址。

此项只在 Node 和部署环境均为 `development`、系统返回的全部地址都在上述网段时生效。域名须逐一精确配置，包括跳转和提取到的图片域名。地址仍需经过公网检查和原域名 TLS 校验。不要把测试地址写进发布配置，测试结束后退出联调进程。

## 交付证据

在 PR 或验收记录中注明提交、环境、时间、身份范围、操作、结果和未验证项。区分模拟、游客、登录和真实付费路径。已有标签页跨版本保留草稿、账号切换和未决请求恢复需单独核验。使用[浏览器只读核验工具](../ops/aliyun/backend/browser-readonly-verifier.mjs)前确认授权和允许访问的范围，只保存脱敏回执。

[积分与诊断](credits-operations.md)和[生产核验](../ops/aliyun/production/README.md)各自按需查阅。[M7 说明](separation/20261106-m7-readiness/README.md)是历史哈希清单的一部分，不代表当前价格、环境状态或授权。

如需追溯当时的需求批准范围，可用 `git show 1c5a2ad1a955:doc/requirements.md`。其他原件按[历史清单](context-audit/inventory.json)的 `revision` 和文件路径查阅。

历史上下文实验用 `node doc/context-audit/verify.mjs` 复核，需要保有原实验提交的 Git 历史。原任务已指定修改路径，评分无法判断导航指引的价值。验证当前代码单独运行 `node doc/context-audit/verify.mjs --probes-only`。

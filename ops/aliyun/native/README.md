# 阿里云独立后端

本目录用于全新部署。现有站点、域名和 Supabase 仍由原发布流程管理。这里的命令不会导入旧账户、积分、订单或历史图片。切换网站需要单独确认。

| 环境 | 单元前缀 | 监听 | 数据库 |
|---|---|---|---|
| 隔离验收 | `zimage-native-qa` | `127.0.0.1:17982` | `zimage_native_qa` |
| 空库预发布 | `zimage-native` | `127.0.0.1:17981` | `zimage_native` |

每个环境有各自的 Linux 用户、PostgreSQL 容器、Unix 套接字、签名密钥和私有对象目录。系统服务分别运行 API 和 `-worker`。单个 worker 从 PostgreSQL 持久队列获取任务，处理生图、回收和过期清理。通知仅用于减少延迟。沿用仓库中的业务 SQL 和供应商请求代码，不需要托管 Supabase 运行时、Edge 定时器或远端 Storage。

## 构建

从不带任何 `.env*`、开发缓存和测试素材的干净工作树构建。使用仓库指定的 Node 与 pnpm 版本，先通过类型检查、契约和业务测试。只把发行包放到服务器。

```bash
pnpm install --frozen-lockfile
export ZIMAGE_BUILD_SHA="$(git rev-parse HEAD)"
export ZIMAGE_BACKEND=native ZIMAGE_BUILD_SLIM=1 ZIMAGE_BUILD_CPUS=1
export NEXT_PUBLIC_DATA_MODE=http NEXT_PUBLIC_PHASE2_AUTH=true
pnpm --filter @zimage/web exec next build --webpack
bash ops/aliyun/native/package.sh /private/tmp/zimage-native.tar.gz
```

默认包可用于两个环境。需要在隔离库内创建一次性账号、验证邮件验证码逻辑和对象权限时，在另一份包的命令末尾加 `--qa`。该包不能部署到预发布。`native-integration.mjs` 需要 `ZIMAGE_NATIVE_TESTS=1`，并会拒绝真实 SMTP 配置。内存中的测试信箱只能验证验证码流程，不能证明邮件可实际送达。

## 安装和验证

1. 核对主机身份、可用内存、磁盘余量、现有 ZImage 和同机 UAT 健康状态。检查本机可信 Node 工具链、Docker 本地 `postgres:18` 镜像和 `python3 -IB apps/web/scripts/native-raster.py --check`。在小内存共享主机上交替运行验收和预发布，切换前先确认没有进行中的订单。
2. 使用 root 在目标主机运行 `python3 -B ops/aliyun/native/prepare-host.py qa` 或 `stage`。脚本为该环境建立数据库和配置。保留 `/etc/<单元前缀>` 下的私有文件。`bootstrap.env` 仅供迁移使用，应用进程只加载运行配置。
3. 将包存为 `/opt/<单元前缀>/releases/<SHA256 前 16 位>.tar.gz`，归 root 所有。运行 `bash ops/aliyun/native/install.sh qa <完整 SHA256>` 或 `stage`。校验包摘要、目标库、历史迁移校验和及 API 版本。已有数据但缺少迁移记录、历史 SQL 被改写、数据库版本超前或包不适用时，先排查差异。
4. 核对 API 和 worker 的 `systemctl is-active`、`NRestarts`、`memory.events`、监听地址，以及 `/api/health/ready`、`/api/meta` 和 `/api/public-config`。在对应环境调用 `scripts/native-admin.mjs check`，预发布首次部署应返回零账号、零生成和零对象。
5. 建立仅本机可见的 QA 转发 `ssh -N -L 127.0.0.1:17982:127.0.0.1:17982 aliyun-lian`。从仓库根目录运行 `ZIMAGE_NATIVE_TESTS=1 node apps/web/scripts/native-http-check.mjs 17982`。这覆盖匿名请求、参数错误和退役路由。另行验证登录后的所有权、上传、样品选区、预览、提交、导出、签名撤销和余额变化。

## 连续导出检查

安装脚本将 API 的 `MemoryMax` 和图片准入预算统一设为 336 MiB，工作进程为 184 MiB。两个单元各自的 `CPUQuota` 为 65%。预发布和 QA 使用同一台小主机时，只启用一套。额度包含 Node、子进程、缓冲区和文件页，不能把 V8 堆上限当成进程总占用。放行解码前要给本单元留出超过 8 MiB，给整机保留至少 225 MiB。

验收时先读一轮原图与 ZIP，再访问不同 API、预览历史订单、取消传输并重读同一批文件，随后在大图上改选区触发实际解码。复测时不重启 API。检查每轮文件摘要、可用内存与进程重启次数。另测并发请求。渐进式 JPEG、旋转原片和 WebP 的峰值不同，文件字节数合规也可能超出单次处理预算。

小内存主机的 API 对每个下载请求先核实归属、选图和有效期。当前下载路由的原图与预览结果合计最多缓存 8 MiB。大于此限且不超过 20 MiB 的原图仍按原尺寸读取，同一批并发读取可共用一次传输。单张出图和 ZIP 中的单张绘制共用串行队列。

受管进程内，单任务与批量导出共用两个原图读取名额。未命中缓存且不能合并的独立读取最多再排队 6 个。排队计入原有传输时限，超时会移出队列。超过上限时，单任务返回可重试的 503。流式批量导出沿用包内的遗漏说明，检查说明后按需重下缺失图片。最后一段读取完成时会复核复制整张图所需的内存。

安装脚本只给 API 进程加 `--expose-gc`。单张绘制的预估内存不足时，如果主机仍能保留 225 MiB 且进程内差额不超过 64 MiB，可释放闲置缓存并请求一次回收。全进程两次回收间隔至少 2 秒。随后重新读取宿主和本单元实际占用，不扣减页缓存。如果仍放不下则返回可重试的 503。拼长图、上传解码和工作进程沿用各自的保护。回收不能保证任意尺寸可用。

API 关闭已校验的存储对象时，尝试释放该文件的干净缓存页。安装时检查系统自带的 [GNU dd](https://www.gnu.org/software/coreutils/manual/coreutils.pdf#page=131)，仅在支持 `iflag=nocache count=0` 时设置 `ZIMAGE_NATIVE_FILE_ADVICE=1`。子进程仅使用继承的文件描述符，不传用户路径、凭据或输出文件。此操作不会删除对象、改变文件内容或清理整机缓存。工作进程默认关闭该功能。

单个 API 进程同时最多运行一个回收任务，包含排队在内最多 16 个。子进程限时 160 毫秒，单个文件最多等待 200 毫秒。在工具不可用、队列满、统计异常、单元余量不足或宿主无法再留出 225 MiB 时跳过。关闭文件本身的错误仍正常传递。若实际运行环境无法回收文件页，连续读取多批图片后仍可能触发 503。排查时核对 `memory.current`、`memory.stat` 中的 `anon` 和 `file` 以及 `memory.events`，不要手动扣除文件页来放宽解码限制。

验收要在连续生图后从原任务重复打开首图、穿搭图和三图套系，校验浏览器预览、下载的 PNG 及 ZIP 内容和余额。若遇 503，先区分图片处理容量与原文件传输超时，再核对对应服务的 `memory.current`、`memory.stat`、`memory.events` 和 `NRestarts`。只重读已完成图片，不重新下单。

## 可选的大图观察工具

在小内存主机上，观察商品原片时先检查完整解码的资源预算。仅当完整路径无法获准且分段预算充足时，才用专用的 `djpeg` 逐带读取三分量、单扫描、8 位基线 JPEG。两条路径都按转正后的完整 RGBA 像素计算指纹。仅观察支持分段。上传校验、文案分析、生图原片和下载保持原有规则。渐进式、多扫描及其他格式在资源不足时仍返回可重试的 503。

- EXIF 方向 1、2 按行读取。方向 3 至 8 的分段上限为 1,600 万像素，额外预留 16 MiB 内存。仍受单元剩余内存、整机余量和 18 秒超时限制。
- 旋转时用 `PrivateTmp` 下无目录项的临时文件暂存 RGB 分块，限额 64 MiB。Linux 要求 `/var/tmp` 所在挂载为支持直接 I/O 的 ext4 或 XFS，预分配后仍应余 256 MiB。部署前在目标单元的隔离环境验证。只映射单块匿名缓冲区，文件随描述符关闭释放。挂载、容量、解码或读写检查失败均停止本次分段处理。

在部署前为需要此功能的环境单独准备 `/opt/<单元前缀>/tools/djpeg`。从该主机发行版的受信软件源取得与系统 libjpeg 匹配的 libjpeg-turbo 工具包，按签名索引核对包摘要。只提取可执行文件和版权说明，不替换系统库。程序及父目录须由 root 拥有，使用 0755 权限，不能是符号链接。需要系统的 `/usr/bin/setpriv` 和 `/usr/bin/prlimit`。请勿在应用环境文件中覆盖 `ZIMAGE_NATIVE_DJPEG`。

`install.sh` 在切换服务前以目标用户核对工具可运行性、直接读写、多条带拼接和全部 8 个方向的像素。没有这个文件仍能安装。检查未通过时先排查依赖或移走本环境的可选文件，再部署。运行中工具不可用、分段读取不完整或解码器报错均拒绝本次观察，不能自动改走更耗内存的整图解码。环境变量 `ZIMAGE_TEST_PYTHON` 和 `ZIMAGE_TEST_DJPEG` 可以在本地测试中启用实解码回归。

## 外部服务和扣费

- 使用主机已维护的出站网络。若需显式代理，使用私有的 `network.env` 配置 `HTTPS_PROXY`、`NODE_USE_ENV_PROXY=1` 和回环地址的 `NO_PROXY`。域名和证书校验保持启用。禁止把 VPN 订阅、供应商密钥、会话令牌或签名链接写入仓库、前端、命令参数和日志。
- 在主机上交互执行 `configure-openai.py`。已有配置时先输入 `REPLACE`，然后在隐藏提示下输入新密钥。使用独立服务运行身份、`network.env` 和 `provider.env` 运行 `probe.mjs`。此探针只查询模型目录。无密钥 HTTP 401 可证明 TLS 连通。带密钥的 `expired_secret_key` 需要替换密钥。状态 200 后仍要核对目录内的聊天模型、图像模型和实际调用权限。
- 保持 `ZIMAGE_OPENAI_ENABLED=false` 直到接口、模型、费用授权和测试账号都确认。真实验收只对 QA 启用供应商、数据库中相应的 `provider_runtime_config` 和 `generation_enabled`，按需配置服装预览白名单。重启同一环境的 API 和 worker 后核验生效范围。完成后先核对队列、供应商回执和账本，再恢复原开关并移除临时凭据挂载。
- 供应商结果未知时保留原请求号、订单和冻结记录，按[积分操作](../../../doc/credits-operations.md)核对。禁止自动重试生成或退款。开通注册或找回密码前配置真实的 `ZIMAGE_SMTP_URL`、`ZIMAGE_SMTP_FROM` 和验证码防护，再实测送达及过期流程。

## 回退和备份

部署失败时检查当前发布指针和两个单元的状态。安装脚本会尝试重新激活上个可用包。程序回退不会回退已提交的数据库事务。若存在不兼容的迁移，保留现场并在隔离环境验证恢复。

在需要保留真实数据前，准备一致性备份和恢复演练。先暂停写入并等待正在执行的订单完成，再同步保存目标库的数据库转储、角色、`/var/lib/<单元前缀>/objects`、对应配置和构建摘要。私有配置单独加密保存。恢复到隔离的同版本 PostgreSQL 后复查账号数、账本余额、未决任务、对象摘要和未授权访问。未通过恢复验证、公开入口安全检查或并发容量验收时保持回环访问。

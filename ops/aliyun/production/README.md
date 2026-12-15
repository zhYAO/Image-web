# 成对发布与接收器核验

日常入口是 [PR 检查](../../../.github/workflows/pr-build.yml)和[合并后工作流](../../../.github/workflows/production.yml)。生产变更、数据库迁移和 Edge 部署分别确认本次授权。本手册不代表某台主机已完成准备。

## 合并之前

1. 查看 PR 的 `zimage-release-pr-required` 结果。若[接收器清单](kit.py)中的文件变化，[影响检查](kit_impact.py)会发出告警，在 Actions 作业摘要列出测试合并提交、变更路径和候选 `KIT_ID`。告警不阻塞合并，也不探测主机。基准或分支更新后以新的检查为准。
2. 出现告警时，从干净的候选源码根目录核对 `git rev-parse HEAD` 与摘要中的提交，再运行 `python3 -I -B ops/aliyun/production/kit.py digest`。两项均须逐字匹配。Linux 下可将独立核对过的摘要赋给 `KIT_ID`，用 `EMPTY_PARENT=$(mktemp -d)` 和 `python3 -I -B ops/aliyun/production/kit.py stage "$KIT_ID" "$EMPTY_PARENT"` 预演。此步骤只组装文件。
3. 数据库负责人核对当前、候选和回滚版本所需的数据库与 Worker 契约。对照 `git rev-parse HEAD:supabase/migrations` 和 `/etc/zimage/production-target.json` 中的 `compatibleMigrationTrees`，记录实际兼容性依据。站点发布不会代为迁移或部署 Edge。

### 接收器变更时

由获授权的管理员在维护窗口处理，保留旧目录、服务配置和可恢复的前后端组合。未验证回退条件时暂缓合并。

- **安装文件**　核实实例、`/etc/zimage/production-trusted-root.jsonl`、专用 Node、验签工具和目录的所有权。由管理员在受信任的候选源码上用上述 `stage`，将父目录换成 root 管理的 `/usr/local/libexec/zimage-production/versions`。目标为其下的 `$KIT_ID` 目录，禁止覆盖已有版本。
- **入口配置**　发布账户的 SSH 强制命令、受限 sudo 入口和 `zimage.service` 的 `--require` 都要指向同一版本。前两者使用 `kit.py`，服务加载 `backend/http-admission.cjs`。核对有效配置和主机公钥，确保二进制输入不经过伪终端，不给发布账户通用命令权限。
- **运行状态**　先排空在途工作，再按主机维护流程切换。重载 SSH 配置并重启应用后，管理员在主机上使用独立审阅的[只读核验工具](verify_receiver.py)，执行 `/usr/bin/python3 -I -B verify_receiver.py "$KIT_ID" "$SOURCE_IP"`。`SOURCE_IP` 取自已确认的发布账户登录记录。工具按该来源检查 SSH 有效配置和 sudo 授权，再调用安装目录的 `kit.py check` 验证实际进程、preload、框架版本和准入状态。要求退出码为 0 且摘要匹配。核验失败时停止投递，保留现场并核对恢复条件。
- 交接记录写明候选提交、摘要、核验时间、核验人、旧版本和恢复条件。安装检查不覆盖签名投递、公网连通性或数据库业务兼容性。

## 合并后如何判断结果

工作流核对受保护的 `main` 推送来自本仓库已合并的 PR。只有 `ZIMAGE_PRODUCTION_DEPLOY_ENABLED=1` 且首次运行才进入发布流程，签名后还会核对分支最新提交。重跑只构建。仅文档变更可能跳过此工作流。

| 结果                          | 维护者核对事项                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `committed`                   | 将工作流编号 `GITHUB_RUN_NUMBER`、前后端版本和签名 `pair.tar` 的 SHA-256 与主机事务的 `run`、`new`、`pairSha256` 对齐，确认本机与公网的[版本和健康检查](check.py)。 |
| `restored`                    | 已切回旧组合，本次发布失败。核对旧版本和服务状态，修复后走新 PR。                                                                                                   |
| `not-sent` 或跳过             | 查看发送前检查、分支是否前移、部署开关及运行次数，勿据此宣布上线。                                                                                                  |
| `unconfirmed`、中断或缺少终态 | 暂停后续投递。先核对主机事务、前后端 current 指针、入口标记、运行进程与公网实际版本，再由管理员决定恢复方式。不要盲目重试。                                         |

事务文件是 `/opt/zimage/production-release.json`。保留 [发送端](send.py)、[接收端](receive.py) 和工作流三方证据，未知状态不要清理旧组合或手工改写日志。

## 维护交接

- 证书维护者核对实际证书、到期时间、续期定时器和 DNS 验证钩子的最近结果。旧部署使用 Certbot 与 `zimage-acme-hosts.py`、`zimage-acme-dns.py`，先核实主机现状。续期演练可能改写 DNS，须在授权范围内执行。
- [版本清理](retention.py) 独立于接收器。先预演，确认当前组合、回退目标与旧页面资源仍可用。未决事务期间不清理。
- [独立观察工具](../backend/observer.py) 的 `observe` 会临时关闭准入。仅在有恢复责任人和维护窗口时使用，异常退出可能需要显式取消。独立前后端切换和旧三层部署工具不属于日常成对发布步骤。

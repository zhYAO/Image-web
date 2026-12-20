# 积分操作与异常核对

使用 [credits-admin.mjs](../apps/web/scripts/credits-admin.mjs) 前确认目标项目和本次操作权限。预览也会访问数据库，输出可能包含用户资料和余额。只在授权环境运行，输入文件放在仓库外，不上传原始回执、密钥或确认值。

## 图片生成待核对

按原任务的 `requestId`、`runId` 和槽位查 `generationId`，再查该图的 `provider_request_id`、工作检查点、成品对象、用量凭证及积分流水。队列读取次数包含续租期间的查看，不能据此推算供应商调用次数。没有回执不能认定供应商拒绝了请求。

启用追踪后，生成服务在请求前记录 `image_dispatch_intent`，将 `generationId` 作为 [OpenAI 客户端请求编号](https://developers.openai.com/api/reference/overview/)（`X-Client-Request-Id`），并在读取图片前记录 `image_response_headers`。可在授权的 [Supabase 函数日志](https://supabase.com/docs/guides/observability/logs) 中按原时间段和单张编号精确过滤。前者只说明准备发出请求，后者只说明收到响应头。两者均不能单独证明生成成功或拒绝，也不能据此扣款、退款或重新生成。旧版本的调用没有这些标记。

## 先预览，核对后再执行

从 `apps/web` 运行。进程已有的同名环境变量优先于 `--env` 文件。将 `OPERATION_FILE` 指向仓库外的 JSON 文件。每笔操作使用新的 UUID 作为 `requestId`，填写 `action`、`actor`、`reason` 和对应操作字段。文件中不放 `apply` 或 `confirm`。各操作的输入示例见[离线用例](../apps/web/scripts/credits-admin.test.mjs)。

```sh
node scripts/credits-admin.mjs --env .env.local --file "$OPERATION_FILE"
```

写操作须核对返回的 `target`、`requestId`、`result.proposed`、目标账号、金额和理由。金额用整数 `minor` 表示，100 minor 为 1 积分。`audit` 按 `userId` 只读比较钱包、流水和待处理操作，不会签发确认值。预览仅检查输入格式、提案和当时状态，最终有效性由数据库检查。

得到明确写入授权后，使用上一步的 `confirm` 作为下方 `PREVIEW_CONFIRM`。项目、服务凭据或操作内容发生变化时重新预览。

```sh
node scripts/credits-admin.mjs --env .env.local --file "$OPERATION_FILE" --apply --confirm "$PREVIEW_CONFIRM"
```

确认值用于防止 CLI 误操作，不能替代数据库授权或锁定钱包状态。执行结果不明时先通过 `audit` 及原始流水核对。同一操作重试保持原请求编号和输入，切勿更换编号重复补发。

## 判断依据

- **补发与调价**　`grant` 核对用户和 `amountMinor`。`price` 使用新的版本号和完整价目表，区分已批准售价和供应商成本估值，记录依据与有效期。`activate` 改变数据库计费开关，单独核对 Web 配置及在途冻结任务。
- **异常结算**　供应商结果为 `unknown` 时保持冻结，按原请求核对，不自动重提或退款。`reconcile` 需要原 `operationId`、结论与可核验的 `evidence`。已保存的文本优先恢复完成，不能手工退款绕过成功结果。参见[对账测试](../supabase/tests/database/doubao_edge_relay.test.sql)。
- **模型与 Worker**　上线前分别确认模型映射、有效费率、用量凭证、托管资源限制与恢复路径。诊断调用也可能产生供应商费用，另行确认预算、调用次数和停止条件。历史配置、试算和本地故障测试均不构成本次启用授权。

本地只需执行 `node --test apps/web/scripts/credits-admin.test.mjs`（仓库根目录）。这些测试使用模拟 RPC，不需要真实凭据。

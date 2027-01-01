# OMM 07-A 至 07-E · 模型与推理

私人空间的账号设置中选择「模型与推理」进入 `/settings/models`。仅支持 OpenAI 兼容的 Chat Completions 文本协议。模型设置按空间归属读取，服务商连接与 Mira ID 生态服务授权分别管理。默认关闭，没有生产地址或通用密钥。

## 07-A · 复用边界

对照 Mira Desktop 的 `e13b7345`，从现有 [Pi AI 模型适配器](../../packages/omm-runtime/src/model.ts)扩展。两个终端保留各自的存储、出站网络和界面，未修改 Desktop 或另建智能体循环。

| Desktop 参考实现 | OMM 采用的行为 | 责任模块 |
| --- | --- | --- |
| `server/src/language-models/provider-operations.ts` | 按需列出模型，依次识别 context_window、context_length、limit.context 和输出上限。按模型 ID 去重，允许手工补录 | [目录](../../packages/omm-runtime/src/model-connection.ts) |
| `server/src/language-models/repository.ts` | 隔离服务商实例，配置响应只给密钥存在标记。改变地址必须重新提供密钥 | [仓储](../../apps/api/src/models/repository.ts) |
| `server/src/language-models/pi-runtime.ts` | 用 Pi AI 的 openai-completions 处理流式结构化文本。独立核对模型、停止原因、用量和完整结束标志 | [响应校验](../../packages/omm-runtime/src/model-stream.ts) |
| `ProviderSetting/ModelEditor.tsx` | 模型上限和费率可以编辑，模型移除时清理分配。沿用 MiraDesign 表单和对话框 | [设置页](../../apps/web/src/features/settings/models/page.tsx) |

## 07-B · 连接和保密

- 服务端显式设置 `OMM_MODEL_ENDPOINTS` 才挂载接口。要求 `OMM_IDENTITY=on`。与 [06 固定模型](omm-06-model.md)、旧隔离模式的固定模型互斥。留空字符串会报错，关闭时移除变量。
- 非生产隔离宿主使用 `OMM_HOST=isolated`，示例为 `OMM_MODEL_ENDPOINTS=http://127.0.0.1:8080/v1`。多个地址以英文逗号分隔。生产私有模式仅接受预置 HTTPS 公网域名和固定路径，按请求解析并固定目标 IP，拒绝重定向和私网。07-E 的[腾讯私有发布](../operations/omm-private-host.md)只配置 MIRA-AI，要求账号准入文件中恰好有一名已批准用户。演练和公开模式不开通。
- [连接策略](../../apps/api/src/models/endpoint.ts)最多允许 16 个地址。单空间最多 8 个服务商，每家 32 个模型。界面只能选择宿主提供的地址。API Key 仅随写入请求提交，按属主和版本绑定加密，空白编辑沿用原密钥。设置不会随浏览器存储、模型提示或 Pi 任务保存。
- [接口](../../apps/api/src/models/routes.ts)通过会话和空间确定属主。GET 和 POST `/api/v1/models` 读取和保存配置。并发写入同一版本，仅一个成功。另一个收到 409，重新读取后由用户决定是否覆盖。页面显示和保存均不请求服务商。

## 07-C · 发现和验证

POST `/api/v1/models/discover` 只调用选中服务商的 GET `/models`。目录最多返回 256 个有效条目。目录数据仅为服务商声明。用户选中条目或手工录入后，再主动选择测试连接。

POST `/api/v1/models/probe` 使用固定内容请求一次流式结构化文本，核对 JSON、模型 ID 和用量，不带私人材料。请求 ID 去重，测试计入月额度。测试通过只覆盖本次所用能力。工具、视觉、其他协议和静默重试均未开启。

## 07-D · 分配、授权和预算

- 默认、轻量和深度思考是三个可选位置。[私人对话](omm-08-conversation.md)、委托起草、晨报撰写分别指定位置、确认数据范围。位置名不代表服务商支持某种推理参数。没有备用服务商自动接管。常规检查和交付不调用模型。
- 起草和确认携带当前设置版本。Pi 只保存写稿目标摘要。更换服务商、模型、地址、密钥或撤销写稿许可会使原委托的写稿绑定失效，切回原选项也不会自动恢复。价格和预算调整沿用绑定，执行前重新读取。无法写稿仍可交付已有资料清单。
- [上下文分配](../../apps/api/src/models/dispatch.ts)按指令和材料的 UTF-8 字节数加余量估算，本机推理按需选 2,048 至 32,768 的窗口。远端网关可能把不可见的额外指令计入输入，调用前按所配置的完整上下文预留。测试、对话、起草、写稿最多分别输出 32、1,024、640、1,024 tokens。配置或剩余空间更小时再缩减。指令无法容纳则停止，不截断后执行。
- [账本](../../apps/api/src/host/model-budget.ts)按上海自然月统计。输入、输出单价均按人民币元每百万 tokens 配置，最多三位小数，远程单价必须为正。Token 和费用上限同时生效。调用前按允许窗口内最贵的组合预留，结束后按回报用量向上取整到微元。响应不确定时保留占用，禁止重复消费同一期次。界面金额为按填写费率估算的费用，实际账单需与服务商核对。
- 单进程最多两个并发模型操作，每个空间一个。停止新增调用可将 Token 额度设为零。关闭入口时移除宿主开关并重启，保留历史用量，已绑定的任务不得改走固定模型。

## 验收与恢复

先在独立库完成 0007、0008 迁移和[最小权限检查](../operations/omm-private-host.md)。[恢复规程](../operations/omm-recovery.md)排除全部连接设置及密钥，保留用量。恢复后重新配置和确认，核验旧任务不能把材料交给新连接。

Mac mini 的隔离验收使用两个合成账号和本机 Qwen2.5 1.5B。通过浏览器添加服务商、读取列表、测试、分配、起草及确认。关页后完成两次检查和一次带引用的写稿。第二账号读取同一报告返回 404，用量为零。此短周期验证不覆盖真实跨夜、外部服务商计费或正式账号。

07-E 实测网关对固定短句报告的输入超过 2,048 tokens。正式测试前核对模型别名、当前单价及密钥计数，以服务商用量增量为独立证据。共享密钥有同期流量时不能将总增量全部归给 OMM。历史账本按当次价格快照结算，汇率、缓存折扣和网关计费取整可能产生差异。

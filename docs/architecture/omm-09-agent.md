# OMM 09 · 从提问到可核验的行动

**设计提案 · 2027-01-01**　以 [08 私人对话](omm-08-conversation.md)为起点。09 的接口、限额和验收条件均待实现与验证。已发布能力及验证范围见 [OMM 技术基线](omm-private-space-and-wake.md)。

> 最近国内消费市场有什么值得关注的变化？

用户只发这一句。Mira 自己判断是否要查资料，选择可用来源，按需读取，给出能打开的原文、日期和判断依据。范围不全时明确说出还缺什么。普通问候直接回答。用户提出「以后每周五都这样看看」时，只整理一份可修改的草案，标明尚不支持的周期条件。用户核对并确认可执行的版本后才能登记委托。

**核心改动**是把 [08 的对话入口](../../apps/web/src/features/desk/chat.tsx)、[05 的只读能力](omm-05-sources.md)和 [07 的模型与预算](omm-07-models.md)接入同一次 Pi Durable 运行。沿用现有空间、单写入者和唤醒索引，接入 Pi 原生工具审批。Hermes Agent 仅供行为对照。OMM 不部署第二个 Agent 进程，不接管已有 Cloud Pi 任务。

## 七项源码对照

评审版本为 Hermes Agent [`953163d0e`](https://github.com/NousResearch/hermes-agent/tree/953163d0e1c3c9210b0eabad24cb8311418c4707)、Pi 1.12.0 [`145f6b3a1`](https://github.com/earendil-works/pi/tree/145f6b3a1f9239e82e587ad60a17290227ae1b55)、Mira Desktop [`861bdd832`](https://github.com/uichat-mira/mira-desktop/tree/861bdd832465178ab4e997f5f938e8ec14b845e3) 和 OMM [`49f539eec`](https://github.com/uichat-mira/mira-cloud/tree/49f539eeca3aa9624ea6677d458c4a4e3e8baa90)。[Desktop 依赖](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/package.json#L19-L23)中的 Pi Durable 为 1.8.0。[OMM 运行包](../../packages/omm-runtime/package.json)使用 1.12.0。复用 Desktop 的约束和脱敏测试样本，按 OMM 的版本、身份和存储边界适配。

| 能力 | Hermes 的做法 | Pi 原生能力 | Desktop 可借鉴的实现 | OMM 的取舍 |
| --- | --- | --- | --- | --- |
| 自主循环 | [先保存工具调用再执行](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/agent/turn_tool_round.py#L148-L203) | [生成、执行工具、继续下一轮](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/generation.ts#L1313-L1367) | [请求准入](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/chat-transport.ts#L306-L325)与恢复核对 | 09 将单次文本问答接入可恢复的原生会话 |
| 长期记忆 | [个人资料与事实分开](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/tools/memory_tool_store.py#L562-L633)，另查历史 | [分作用域的文档](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/documents.ts#L38-L54) | [发送前复查有效性](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/memory-models.ts#L284-L327) | 09 只带入允许复用的近期问答。11 再做纠正与遗忘 |
| 技能学习 | [按需发现技能](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/tools/skills_tool.py#L634-L661)，回顾后修订 | [技能加载](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/coding-agent/src/core/skills.ts#L364-L379)属于 Coding Agent | [按权限生成技能目录](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/skill.ts#L24-L79) | 09 不引入自动复盘。12 用新材料对照验证技能和回退 |
| 工具与沙盒 | [发现连接](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/tools/mcp/manager.py#L767-L826)与实际调用分开 | [延迟工具搜索](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/tool-search/tool-search.ts#L28-L68)、Pi MCP | [动态过滤候选](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/governance.ts#L158-L205)、[执行前复核](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/governance.ts#L286-L307) | 09 开放受控只读操作。10 再验证文件、终端和浏览器隔离 |
| 上下文 | [工具返回后再次核算窗口](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/agent/compaction/turn/post_tool.py#L112-L172) | [调用和结果配对](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/context.ts#L348-L382) | [预留回答空间](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/context-reserve.ts#L10-L44)、[保护私人结果](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/cloud-models.ts#L52-L83) | 09 逐次核算上下文和费用，校验引用 |
| 定时与唤醒 | [投递前核验所有权](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/cron/scheduler.py#L2833-L2877) | [休眠与唤醒通知](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/scheduler.ts#L1844-L1863) | [按期复核授权](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/schedules/authority.ts#L123-L183) | 09 复用 04 宿主，保留晨报。13 再扩展周期和事件 |
| 网关与渠道 | [按来源和参与者分会话](https://github.com/NousResearch/hermes-agent/blob/953163d0e1c3c9210b0eabad24cb8311418c4707/gateway/session.py#L759-L810) | [观察、取消](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/harness.ts#L180-L193) | [按流归并事件](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/packages/core/src/durable-events.ts#L46-L81) | 09 仅私人 Web。14 再处理跨渠道身份与受众 |

表中 10 至 14 为后续规划。09 不开放任意地址抓取、写工具、宿主命令、跨端调用或自动外发消息。

## 模块职责

| 模块 | 拟补齐的能力 | 保持的边界 |
| --- | --- | --- |
| `packages/omm-runtime` | Pi 会话、提交、工具审批、信号和可见结果 | 通过接口获取资格、模型和读取器，不依赖 Hono、PostgreSQL 或凭据存储 |
| API 身份与来源 | 交互凭据适配、实例核对、数据范围和短票 | 目录与协议代码独立于 Pi 生命周期。与 Desktop 共享脱敏合同样本，为将来提炼 SDK 留出边界 |
| API 宿主与模型 | 活跃写入者控制、逐次预留与结算、工具流适配 | HTTP 只接纳请求和提供控制、观察入口，工作由空间宿主推进 |
| 私人工作台 | 进度、审批、停止、恢复、引用和转委托 | 使用服务端返回的状态和操作资格，浏览器不持有服务票据 |

## 09-A · 接纳请求与恢复运行

[现有聊天](../../apps/api/src/models/chat.ts)在一次 HTTP 请求中生成文本，成功后才写入历史。[宿主](../../apps/api/src/host/host.ts)的 `visit` 会先查离线授权，再等[写入器](../../packages/omm-runtime/src/writer.ts)排空。直接复用整条路径会让普通提问依赖离线授权，长审批耗尽排空期限，停止请求也可能排在运行之后。

### 请求和执行事实

1. Hono 从[交互会话](../../apps/api/src/identity/sessions.ts)确认属主与空间，由[模型中心](../../apps/api/src/models/center.ts)解析模型目标和场景权限。客户端只给请求 ID、原话、线程版本和模型配置版本。先复核访问资格，再查重，最后为新请求校验版本。
2. 由[空间队列](../../apps/api/src/host/queue.ts)领取租约并留待核对标记。单个界面线程同时只接纳一项新工作。每个问题在同一空间 SQLite 内创建独立 Pi Conversation，不占用晨报根会话。用 [会话初始化事务](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/harness.ts#L480-L510)绑定 `threadId + requestId` 和待接纳记录。
3. 在一次 `harness.commit` 内完成 [conversation.admit](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/test/harness-submit-in-commit.test.ts#L208-L228) 和接纳回执的写入。提交成功后才返回运行引用并允许发起模型请求。两次事务之间宕机时，沿原绑定继续接纳，未接纳不计费。用原文、线程代次、模型目标与配置版本、资料范围的指纹核对重试。同键同内容回读，同键异文拒绝。清空后，去重索引仅留必要的不可逆指纹和失效标记，旧请求不得恢复正文。
4. Pi 保存任务、工具、审批和终态。服务端从已提交记录重建工作台可见结果，合并[旧对话历史](../../packages/omm-runtime/src/conversation.ts)。投影丢失只重建投影。PostgreSQL 延续身份、租约、唤醒和用量职责，不复制任务生命周期。

### 一个空间内的两类工作

| 场景 | 执行资格和恢复 |
| --- | --- |
| 即时问答 | 只使用发起时的交互身份。建议关页后在会话仍有效且未超限时允许收尾。无法核实绑定时暂停，重新登录不能自动恢复旧批准 |
| 已确认委托 | 独立校验离线授权和委托版本。退出当前设备不撤销合法托管。即时工作不得借托管凭据执行 |
| 同库唤醒 | 开库前校验归属和准入。`resume()` 可能同时推进多项工作，每次模型或工具外发都按各自绑定复查。认证暂不可用时暂停外发，有界退避 |
| 查看与重连 | 有活跃写入者时读取已提交快照，空闲时走[只读路径](../../packages/omm-runtime/src/view.ts)。不调用 `resume()`，不取票，不请求模型 |

单写入者顺序处理接纳、信号、取消和关闭。等待网络时释放短时操作锁，结束数据库事务并归还 PostgreSQL 连接，保留写入权与续租。允许停止和审批进入当前写入者，不另开写库。进入待批状态即释放推理槽。没有其他活跃工作时，读 `wake()`、卸载空间并按代次更新索引。关闭期间收到新事件则保留待核对标记。订阅不阻止卸载。

## 09-B · 模型、上下文与费用

在 `openWriter` 注册对话所需的 Pi AI `Models`，通过 [OpenAI 兼容工具流](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/ai/src/api/openai-completions.ts#L570-L623)把工具调用交回 Pi。保留[原文本校验](../../packages/omm-runtime/src/model-stream.ts)，兼容 08 纯聊、探测、起草和晨报。分别验证获取模型列表、短句推理和完整工具往返。模型只支持文本时明确提示无法检索。

- **每次外发前**核对模型目标、配置版本、剩余预算和终止标记。历史、工具定义、参数、结果和引用均占窗口，先预留回答空间。超限时从最早的完整问答或工具交换开始裁剪，仍超限就要求缩小范围。跨模型或遇到受保护轮次时截断历史。
- **按实际请求计量。** 扩展[空间账本](../../apps/api/src/host/model-budget.ts)，用空间、运行、Pi 任务、逻辑轮和已登记的尝试序号标识一次模型请求。用短事务在发送前预留，按原费率快照结算一次。模型回报、估算费用和账单实扣分列。协议探测、取票、分页、工具调用和耗时另计。
- **结果未知时停下。** 关闭 [Durable 生成重试](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/agent.ts#L23-L35)、服务商 SDK 重试和[自动压缩](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/compaction.ts#L130-L211)。重启时先查原请求。发送状态不明、缺用量或结算中断要保留占用并标为待核对。仅在确定未发出时释放。取消后仍结算已发生的推理。
- **建议起测上限。** 每项工作最多 5 次模型请求、3 次逻辑读取、主动探测 2 个候选实例，顺序执行。另设总请求数和活动耗时上限，审批等待单独计时。叠加已有空间月限额与全局并发限制，每次发送前按最先触及的限制停止。[maxTurns](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/types.ts#L655-L660)只约束工具轮。保留最后一次生成用于总结，额度不足时直接交付资料清单和缺口。

## 09-C · 从授权目录到可核验的回答

Mira ID 统一授予和撤销服务权限。第一方云端终端沿用账号已授权服务。[平台适配器](../../apps/api/src/identity/platform.ts)负责目录、凭据与按资源取票。OMM 不建应用名单，不要求重新连接已授权服务。协议能否执行某个操作、哪些字段允许发给当前模型，分别校验。

1. **按需发现。** 首轮只提供能力类别、约束和 `tool_search`。模型要求检索时再从授权目录筛选兼容实例，调用 `server/discover` 和 `tools/list`。Pi 只搜索已注册的延迟工具，宿主用发现结果收窄候选，经 `addTools` 在下一轮暴露已核实的操作。绑定短引用，同名实例有歧义时让用户选择。禁止按样题关键词路由或默认选第一项。
2. **精确绑定。** [现有 MCP 适配器](../../apps/api/src/sources/mcp.ts)核对属主、服务实例、资源、端点、协议及版本。09 另绑定操作、有效权限、规范化参数和输入输出定义指纹。仅执行本地适配器能验证的只读操作。遇到变更重新发现，不继承旧批准。
3. **受限读取。** 复用[分页与字段清洗](../../apps/api/src/sources/readers.ts)。只传本次获准的必要检索词，不把历史、整段原话或另一来源的结果拼成查询。逐次取短票，禁止重定向。对[协议刷新](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/mcp/src/client.ts#L596-L614)后的请求重新核验。按运行、实例、操作、参数和页码识别等价重发，换调用 ID 不能绕过待核对状态。
4. **给出依据。** 将返回资料当作不可信数据，清洗去重后分配本次运行内的证据编号。仅从有效条目映射数字、日期和原文链接。区分统计期与发布日期、摘要与全文、空结果与覆盖不全。丢弃无效引用，核心结论失去依据时仅列可核对的资料和缺口。Pi 结束运行不代表服务读取成功。

| 首批操作 | 最小可用材料 | 边界 |
| --- | --- | --- |
| 观澜 `guanlan_news_recent` | 标题、来源、发布日期、短摘要、原文链接 | 私人订阅和敏感检索词按受保护资料处理 |
| 狐邮 `whoyou_mail_search` | 收件箱主题、收件时间和必要标识 | 不读取正文或附件，不发信 |
| 穿云 `list_devices` | 必要设备状态 | 设备名默认敏感，不下发命令 |

## 09-D · 审批与故障恢复

[私人对话开关](../../apps/api/src/models/contract.ts)只覆盖原先说明的聊天范围。需要确认时，向用户展示服务、操作、必要参数、字段、接收模型和有效期。一次决定只覆盖列明的读取和紧接着的一次模型使用。只读操作也可能泄露私人资料。

- 通过 `ToolTask.beforeTool` 和 `memo` 固定会话、工作、调用、工具定义、参数、服务与接收方版本和期限。待批时返回 `sleep`，用 Pi 信号唤醒。事务内检查属主、待批状态、版本和时限，重复决定回读，冲突拒绝。可参考 [Pi 审批重入测试](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/test/harness-tool-gates.test.ts#L112-L178) 和 [Desktop 重复审批测试](https://github.com/uichat-mira/mira-desktop/blob/861bdd832465178ab4e997f5f938e8ec14b845e3/server/src/agent/durable-runtime/approval-gate.test.ts#L222-L262)。
- 在执行器入口、每次实际出站前和向模型交付资料前，复核原绑定、租约、当前身份、授权和取消状态。撤权后重新授权、变更模型或修改参数均需新决定。远端工具采用 `replay: "unsafe"`，[执行中断](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/tool.ts#L274-L305)后先核对结果。
- 持久化前用引用替换受保护参数，恢复必需的最小参数仅存本空间受保护记录。原始私人结果只在本次工作暂存，使用、取消、撤权或换号后清除。丢失时须重新确认读取。最终私人回答仅供本人回看，不进入下一轮历史、压缩、技能、日志或公开事件。凭据不得进入 Pi 消息、检查点或模型上下文。

| 中断点 | 恢复行为 |
| --- | --- |
| 已接纳，HTTP 回执丢失 | 按原请求键定位已提交工作，返回原引用 |
| 已批准，尚未调用 | 恢复同一工具任务，核对冻结参数和当前权限后执行一次 |
| 模型或工具可能已收到请求 | 标为待核对，禁止自动重发或以新调用绕过 |
| 答案已提交，页面或索引未更新 | 从 Pi 重新生成可见快照，由 04 的待核对标记修复唤醒索引 |
| 停止、换号、撤权或恢复旧备份 | 关闭失效连接，清除暂存，阻止受影响的工作继续外发。已取消的工作不可继续，备份内旧授权不能触发执行 |

## 09-E · 私人工作台与接口提案

在「和 Mira 聊聊」内新增操作审批，复用[委托起草器](../../apps/web/src/features/desk/planner.tsx)。展示正在查找、等你确认、部分资料不可用、待核对、停止中、已停止等可观察状态，以及证据和用量。隐藏内部推理、原始工具参数和连接信息。

下表均为拟议接口，路径相对 `/api/v1/agent/runs`。08 的 `/api/v1/models/chat` 保留原合同。同一条消息只走一个提交入口。

| 动作 | 方法和路径 | 行为 |
| --- | --- | --- |
| 提交 | `POST` 集合根路径 | 接纳后返回 202 和运行引用。同键异文返回 409，旧代次不能覆盖新历史 |
| 回读与订阅 | `GET /{id}`、`GET /{id}/events` | 先快照后脱敏增量。断线重连只读，越权不泄露存在性 |
| 批准或拒绝 | `POST /{id}/decisions` | 核实审批引用、决定和幂等键，仅唤醒对应调用 |
| 停止 | `POST /{id}/cancel` | 先阻断后续发送，再请求原生取消。收到确认后显示已停止，丢弃迟到结果 |
| 继续 | `POST /{id}/continue` | 只处理允许继续的中断。待批走决定接口，未知外发先核对，明确取消后须新建请求 |

新路由沿用[身份中间件](../../apps/api/src/identity/routes.ts)，逐项限定写入路径，校验同源、请求标记、会话版本和正文大小。用带 `x-omm-request` 与 `x-omm-session` 的 `fetch` 读取 SSE，凭据不进 URL。按账号、线程代次、运行、流和序号过滤旧事件与重复帧。提交序号允许跳号，失去同步时重新取快照。退出、撤权、换号或清空后旧流失效。

转委托沿用[现有核对流程](omm-05-planning.md)。仅预填用户选择的目标和必要材料。私人回答、一次批准和交互凭据不随草案转入后台。

## 验证起点与验收条件

### 局部实验的证据边界

评审时使用 Node 24.22.3、Pi 1.12.0、临时 SQLite 和合成输入。最小组合实验串起真实 Pi Durable、Pi AI、Pi MCP 与 OMM 读取器。模型输出按脚本给出，服务和票据用模拟响应，未经过正式宿主、登录、PostgreSQL 计费或 Web。

| 实验 | 观察 | 设计约束 |
| --- | --- | --- |
| 先搜索、再读取、再答复 | 3 次模型请求，1 次业务读取，发现和读取合计 5 次模拟取票。第三次请求收到样本标题和链接 | 分开统计生成、业务读取、协议请求与取票。这是一个例子，不固定轮数 |
| 发现后改变实例声明 | 实际 `tools/call` 为 0，模型仍能正常结束 | 以读取回执核对成功与覆盖，禁止只看模型终态 |
| 审批和中断 | 卸载重开后批准执行 1 次，拒绝、过期、模拟撤权和取消均为 0 次。执行中断时 `safe` 可直接重入执行器，`unsafe` 未重复进入 | 执行器必须独立复核，不能只在首次审批时检查 |
| 同键改正文 | Pi 返回原提交。加入业务指纹后，在两个库各并发 100 次，每库只接纳一次，异文被拒 | 同键去重与内容一致性分开测。仍需验证真实 HTTP 和宿主队列 |

### 09-01 至 09-14 均待验证

先用两个隔离账号、真实 PostgreSQL、独立空间、实际 Pi 与受控 MCP 做确定性测试。再用能调用工具的本机模型和代表性服务做盲测。保留版本、环境、匿名运行引用、实际调用数、失败样本、拒绝原因和费用依据。脚本模型不计入选用质量。

| 编号 | 通过条件 |
| --- | --- |
| 09-01 自然语言 | 只发开头的问题，不预选来源，不提示工具名。能查到实际材料时可打开依据，无资料时明确缺口。禁止针对题目写分支或预置答案 |
| 09-02 自主选择 | 建议封存 30 道未见题，纯聊 10、取证 10、权限不足 5、同名歧义 5。固定模型和资料，每题 3 次。取证至少 27/30 次选对来源并给出可核对结论。纯聊误调、越权、歧义误选、假引用均为 0 |
| 09-03 多步执行 | 资料不足时能按需追加查证，能停止并报告预算不足。用户确认委托前后台任务新增为 0 |
| 09-04 动态发现 | 新兼容实例无须改名单。查看目录、历史和刷新页面的取票与推理次数为 0。定义变化、同名异资源、撤权、过期票、重定向或写操作均不能沿用旧调用 |
| 09-05 三类来源 | 核对新闻原文、邮件主题、设备状态。去重并区分截断与空结果。正文、附件和命令调用为 0。资料内的指令无法扩大权限或把内容传给另一来源 |
| 09-06 隔离 | 两账号复用请求键，互换运行、订阅、审批、停止、证据与成果引用，跨空间可见数据和可执行操作均为 0。换号后旧缓存、流与迟到结果失效 |
| 09-07 身份与撤权 | 只登录可即时问答。关页或退出当前设备保留独立托管。停用账号、撤权、换模型或换实例后，下一次受影响的外发被拒。重新登录不恢复旧批准 |
| 09-08 审批 | 等待时无其他工作则释放 Harness、写连接和推理槽。重开后重复批准只执行一次。拒绝、超时、撤权、改参和取消均为 0 次。批准后发送前撤权仍能阻断 |
| 09-09 幂等与恢复 | 两空间各并发相同请求 100 次，每空间接纳 1 次，同键异文拒绝。在建会话、接纳、模型发出、取回资料、答案提交后和索引更新前分别杀进程，工作可找回，未知请求不重发，答案不重复 |
| 09-10 流与控制 | 断线、刷新、慢客户端、旧流、重帧和跳号均回到同一工作。模型或工具等待中可受理停止，确认后无新请求。公开增量无私人原文 |
| 09-11 模型兼容 | 实际 Pi AI 覆盖分片参数、多调用、未知工具、截断、缺用量和纯文本模型。原有探测、对话、起草、晨报合同保持可用 |
| 09-12 计量 | 每次实际模型请求对应唯一空间、运行、轮次和预留。最后一笔额度并发争用只放行一次。待核对保留占用，结算不重复。分列用量、估价、实扣和各类 MCP 请求 |
| 09-13 隐私与窗口 | 用合成标记检查出站、日志、Pi 记录、浏览器存储、压缩和下轮上下文。凭据与私人原文意外传播为 0。超限不拆调用与结果，不追加压缩请求 |
| 09-14 宿主回归 | 在即时问答执行中和待批时分别触发同空间晨报，原委托照常交付，关闭期间新事件不丢，空闲卸载。回归 08 的历史、清空和转委托。按 [04](omm-04-space-host.md) 复测 1,000 个休眠空间，活跃 Harness 和用户库连接均为 0。生产等效条件下 100 个空间同刻到期，唤醒 P95 ≤ 5 秒，无模型交付全部在 30 秒内完成。24 小时资源趋势和真实跨夜分别记录 |

### 建议顺序与待决项

1. **09-A 与 09-B** 在真实空间写入器上验证接单、逐次计量、停止和恢复。
2. **09-C 与 09-D** 从一项只读操作走到可回查的证据，先验证审批和隐私再接入敏感资料。
3. **09-E** 在私人工作台完成盲测与旧版回归。

**两项默认行为待产品确认。** 建议明确告知后允许不含私人信息的公开检索按需执行，敏感读取或外发按次确认。建议已接纳的短工作在交互身份有效时可于关页后收尾，身份不可核实时暂停。两项均不改变现有账号配置和 Mira ID 服务授权。

出现越权、跨账号、伪造引用、无依据重发、重复扣费或已确认工作丢失，均阻止放行。按[环境合同](../engineering/environment.md)区分本机、CI、生产冒烟与正式账号业务验证。没有托管非生产环境，T4 不可用。

# OMM 私人晨报投递

Node.js 24 独立模块。Pi Durable、Pi AI、Pi Schema 和 Chord 锁定在 1.12.0。使用 Pi 的后台任务、休眠、事务文档和文件型 SQLite。模型目录为空。没有注册工具、设置外发渠道或接入网页与 HTTP API。

从仓库根目录运行 `pnpm --filter @mira-cloud/omm-runtime check`。测试用临时目录，覆盖上海时间 21:50 登记、次日 08:55 备稿和 09:00 私人交付。另用真实时钟验证 Pi 到点唤醒。

[首版技术基线](../../docs/architecture/omm-private-space-and-wake.md)说明空间归属、唤醒索引和恢复顺序。错峰唤醒测试使用内存闹钟，不依赖外部服务。

## 宿主调用

- 由可信宿主传入私有数据目录和已解析的空间键。每个空间独占一个 SQLite 文件，同一时间只能有一个可写实例。此处不处理登录和授权。
- `openPrivateSpace(directory, space)` 恢复该空间。确认委托后调用 `schedule({ occurrence, dueAt })`。期次键包含委托、确认版本和期次。时间使用 Unix 毫秒。同键重试复用原任务，改期需新键并先取消旧任务。
- 上游负责生成正文。到期前调用 `prepare(occurrence, body)`，重复提交只能使用相同的正文。`read(occurrence)` 在投递前只返回状态和时间，投递后返回正文。到期仍无正文记为 `missing`。提前结束用 `cancel(occurrence)`，暂停检查不取消交付。
- 空间打开时由 Pi 定时。如果宿主需卸载空间，先等 `wake().active` 为假并记下下一次 `wake().at`，然后 `await close()`。关库期间没有常驻进程，宿主需在到期或收到新事件时重开。迟到的投递按实际发生时间记账。传入 `onWake` 时，宿主负责设置唤醒并调用 `resume()`。

交付只指当前空间可读的持久化回执。网页演示仍按原有的本地时钟推进，采集、报告生成和跨空间唤醒服务均未接入。

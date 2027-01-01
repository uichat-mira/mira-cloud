# OMM 06-B / C · 私有宿主与云端登录

[腾讯发布](tencent-production.md)只运行一个实例。上线前按 public → rehearse → private 转换，三种模式共用入口、数据库和单一写入者。禁止启动第二个 Compose 项目。每次都从受保护的 prod 提交手动发布。公开模式不加载身份、空间宿主、采集或模型。私有路径一旦初始化，公开版发布即被拒绝。

## 腾讯单账号开通

1. 在 Cloud Auth 登记正式云端终端及精确回调。只登记部署密钥摘要。为仅允许受保护生产分支使用的 production 环境分别配置 OMM_CLOUD_KEY、OMM_BACKUP_KEY_HEX、OMM_DRILL_KEY_HEX、OMM_PULL_SHA256。前者为 43 位 base64url，两个独立加密密钥各为 32 字节的十六进制，最后一项为 Mac 接收器随机凭证的 SHA-256。不得将生产解密密钥放在备份盘。
2. 手动执行 [prod 工作流](../../.github/workflows/tencent-prod-deploy.yml)，选择 rehearse。仅允许从未接纳过账号的实例转换。保留公开首页，私有 API 的有效准入集合强制为空。独立无网临时集群生成加密演练包。验收未认证读取被拒、登录写入受限、成功部署的 SHA 和公网就绪。
3. 通过同源 /api/v1/ops/snapshot 用专用接收凭证取回单一密文包，核验摘要，在异地空白 PostgreSQL 和新卷执行[演练](omm-recovery.md)。只对受信任的演练归档验证两个合成账号的报告、附件、隔离、冻结和凭据排除。失败不放行。
4. 仅录入经过本人确认的 Account ID 对应的 OMM_OWNER_SHA256。选择 private，首次在 restored_archive 填写上述实际恢复包的 SHA-256。宿主必须同时匹配记录与现存归档。开启每半小时的加密备份计时器，用户进入私人工作台后核对服务目录，单独确认离线委托。Mac 每 15 分钟拉取一次。断网期间本机可继续生成备份，异地副本会滞后。计时器并不保证恢复指标。
5. 下一版仍选择 private。不得直接改用公开模式。部署与备份共用写入锁，备份期间会短暂停止 API。回滚保留原模式、原卷与数据库，失败时先停止新写入者。已启用的生产账号变更需独立核对，不得以重新演练代替撤权。

以下命令解释独立验收机上的等价步骤。生产只使用上述发布工作流。07-E 在 private 发布中挂载 [MIRA-AI 地址配置](../../deploy/mira-cloud/compose.mira-ai.yaml)，只允许现有单账号使用[模型与推理](../architecture/omm-07-models.md)。public 和 rehearse 保持关闭。此配置只指定服务地址，用户在登录后保存密钥，模型权限初始关闭。发布过程中不调用模型。

## 发布前准备

沿用 dev → prod 和受保护提交的校验。核对镜像、公开 Web 构建、Compose、脚本和迁移来自同一 SHA。私有配置需显式随独立部署包带入，普通发布不会自动加载。需要支持 `!override` 的 Docker Compose 2.24.4 以上版本、Node 24 和 PostgreSQL 16。以下命令从仓库根执行。操作前停止入口和所有写入者，确认旧宿主退出，完成[停写备份](omm-recovery.md)。若为灾备还原，先按下文恢复顺序执行。

1. 在专用集群用原 `migrate` 容器和原有凭据执行迁移。数据库不发布端口。维护连接使用受保护通道和独立登录，确认目标是该实例的 `mira_cloud`。不要将管理凭据传给 API。
2. 用具备建角色和授权权限的管理员执行[初始化脚本](../../scripts/omm-host/role.sql)。首次建角时无密码。脚本会拒绝接管不受管的同名角色，重复运行不会轮换密码。用 psql 交互命令 `\password omm_api` 设置独立随机密码，确认使用 SCRAM-SHA-256，更新同值密钥文件。禁止把密码写进命令行、SQL 文件、环境、日志或发布包。
3. 运行[有效权限核验](../../scripts/omm-host/verify.sql)。任何失败均保持关闭。后续迁移和恢复后都需重验。

```sh
psql -X -v ON_ERROR_STOP=1 -f scripts/omm-host/role.sql
psql -X -v ON_ERROR_STOP=1 -f scripts/omm-host/verify.sql
```

`omm_api` 只用于运行时。无超级权限、角色成员关系、建库建角、复制或绕过 RLS 权限，不持有业务表。允许六张强制 RLS 表（含 `omm_model_settings`）的查询、新增、更新，仅在 `omm_browsers`、`omm_terminals` 可删除。跨空间清点只读 `omm_host_inventory` 视图。服务端仍须验证身份，并在事务内限定账号、浏览器槽位和节点。

## 文件与配置

在专用 Linux 主机检查 UID/GID 映射及父目录可信性。预留独立组 45046，不与其他服务或普通账号共享。目录和文件禁止符号链接，普通文件只允许单一硬链接。预检只读，不自动修复权限或补建缺失目录。

| 宿主路径 | UID:GID | 权限及要求 |
| --- | --- | --- |
| `/opt/mira-cloud/secrets` 与 `/opt/mira-cloud/private` | 0:0 | 0700，两个目录分离 |
| `secrets/db_password` | 0:45045 | 0640，沿用原数据库和迁移密钥，私有 API 不挂载 |
| `secrets/omm_db_password` | 0:45046 | 0440，64 位小写十六进制 |
| `secrets/mira_cloud_key` 与 `secrets/omm_seal_key` | 0:45046 | 0440，分别为已登记的云端客户端密钥和独立封存密钥，各 43 位无填充 base64url，另行保管 |
| `secrets/omm_admission` | 0:45046 | 0440，1 至 1000 个不重复的获准账号哈希，每行一个，末尾可有 LF |
| `secrets/omm_model_key` | 0:45046 | 仅显式启用自托管模型时提供，0440 |
| `private/spaces` 及附件子目录 | 1000:1000 | 0700，绑定至 `/var/lib/omm/spaces`，不得缺挂或同时挂给两个写入者 |
| 卷内 `.omm-volume`、SQLite、辅助文件及附件 | 1000:1000 | 0600，标记内容为卷 UUID，附件须归属已存在的空间 |

仅首次创建全新空卷时写入与 `OMM_VOLUME` 对应的小写 UUID 标记。已登记卷丢失、标记错误或缺库时必须停下恢复。允许 SQLite 留下零字节 WAL。附件路径为 `attachments/<空间 UUID>/<版本相对路径>`，版本相对路径最多 12 层。预检核对文件归属与本地空间编号，数据库清单和内容一致性另按恢复规程核对。

准入文件使用[身份代码](../../apps/api/src/identity/platform.ts)的 `ownerOf`，对已验证的 `JSON.stringify([issuer, subject])` 求 SHA-256 小写十六进制。隔离环境只录入虚构账号。该文件控制宿主准入，服务授权仍归 Mira ID。撤回准入或换密钥时先停用旧容器，原子换文件并重建容器，复查旧会话及托管无法继续。禁止发布文件内容或可识别账号的日志。

通过受控环境提供非密参数。设置 `MIRA_CLOUD_SHA`、互不相同且无路径的 HTTPS 源 `OMM_ORIGIN` 和 `MIRA_AUTH_ORIGIN`、已登记的 `MIRA_CLOUD_CLIENT`（以 `mira-cloud:` 开头）、`MIRA_CLOUD_DEPLOYMENT`、固定 `OMM_NODE`、`OMM_VOLUME`。每空间每月 `OMM_MONTHLY_TOKENS` 缺省 100 万。私有 API 直接执行 `node dist/server.js`，仅从挂载文件加载自身凭据。禁止注入 `DATABASE_URL`、明文密钥或 `OMM_PLAN_*`。

## 预检和入口切换

先在受控主机以有权读取宿主目录的维护身份执行[合并配置与挂载检查](../../scripts/omm-host/check.mjs)。不要向日志输出完整 Compose JSON。以下为 Bash 命令。实际启动与后续管理须始终使用相同的文件组合。

```bash
set -eo pipefail
layers=(-f deploy/mira-cloud/compose.yaml -f deploy/mira-cloud/compose.private.yaml)
docker compose --profile migration "${layers[@]}" config --format json | node scripts/omm-host/check.mjs
```

复现腾讯 private 模式须在预检前追加 `layers+=(-f deploy/mira-cloud/compose.offsite.yaml -f deploy/mira-cloud/compose.mira-ai.yaml)` 并按[异地备份规程](omm-offsite.md)准备接收凭证摘要。验收要求匿名请求 `/api/v1/models` 带 `X-OMM-Request: 1` 时返回 401，准入文件只有既定账号。登录后先核对账号、服务商和限额，再主动测试，核对 Token、费用估算及服务商实扣。撤下单个连接可在页面移除服务商，停用整项配置时须同时撤下专用 Compose 层及对应的模型路由烟测，走受保护发布流程。

仅启用[同机自托管推理](../architecture/omm-06-model.md)时设置 `OMM_SERVER_MODEL`，在预检前追加 `layers+=(-f deploy/mira-cloud/compose.private-model.yaml)`。另备推理进程，与 API 共享网络命名空间（可用 `network_mode: service:api`），仅监听 `127.0.0.1:8080`。禁止发布推理端口、提示日志、跨请求缓存、上游转发和付费模型。私有 API 启动不会安装模型。未启用时不可显示可用的起草能力。

通过预检后，在隔离实例启动私有 API，核对其唯一对外映射为宿主回环 `127.0.0.1:34170`，检查 `/api/v1/ready`。在切换私有静态根前，使用[入口生成器](../../scripts/omm-web-entry.mjs)输出独立目录，指定一个已有的可信父目录 `STAGING`。

```sh
node scripts/omm-web-entry.mjs apps/web/dist/index.html "$STAGING/cloud/index.html"
```

生成器只复制正式构建的 assets、licenses 并最后写入入口，拒绝覆盖非空目录。将新目录作为隔离实例静态根，SPA 路由（含 `/account`）回退至新入口。同源 `/api/v1/` 请求直达 API，回调为 `/api/v1/auth/callback`。禁用私有响应缓存及回调查询串日志。

- 公开根无 `data-workspace`，首页不探测会话。Mac 隔离入口仍为 `private`，仅接受 `isolatedHost: true`。云端私有入口使用 `cloud`，仅接受 `privateHost: true`。这两个标识只选择界面，后端独立执行准入。
- 在受控浏览器验证未登录、未列入账号、两名隔离账号切换、相同期次归属、旧会话失效和撤权。开启模型后验证起草、关页交付及用量归属。不得以就绪检查替代功能验收。
- 异常时先关闭隔离入口，再停止接单、推理与宿主，确认没有旧写入者。保留数据库、卷和用量，回退至已验证兼容的私有版本，无法证明兼容时保持关闭。禁止在私有实例执行普通发布、恢复旧令牌、删除卷或回滚已发生的计费。

## 灾备恢复与复验

在空白隔离实例先按[恢复规程](omm-recovery.md)还原，再为恢复卷复核并设置上表 UID/GID 与权限。恢复包不带运行角色授权，须重新执行 `role.sql`、交互设置全新密码、更新密钥文件、执行 `verify.sql` 和合并预检。保持入口及后台关闭，验证旧浏览器与托管记录、模型设置、唤醒索引、宿主注册数均为零。逐项复核授权、未知外发、用量及待办后再决定恢复范围。禁止批量复写唤醒记录或自动恢复旧任务。

开发自检可在隔离环境运行。PG 测试仅用当前非 root 用户的临时本地集群，需要 PostgreSQL 16 的 `initdb`、`pg_ctl` 和 `psql`。

```sh
node --test scripts/omm-host/*.test.mjs
bash scripts/omm-host/pg.test.sh
pnpm --filter @mira-cloud/web run check
node scripts/check-docs.mjs
```

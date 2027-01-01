# OMM 06-A · 停写备份和隔离恢复

本工具用于 [03 私人空间](../architecture/omm-03-identity.md) 和 [04 宿主](../architecture/omm-04-space-host.md) 的单节点、单卷、专用 PostgreSQL 实例。演练只生成两名虚构账号，禁止以真实账号或现有数据库作为演练输入。[正式账号门槛](tencent-production.md)仍然有效。同机演练尚未验证独立故障域、整机损毁、真实外发核对或持续达成 RPO ≤ 1 小时、RTO ≤ 2 小时。

## 准备和停写

1. 使用受控维护终端，安装 Node 24（已测 24.22.3，需内置 `DatabaseSync.serialize()`）及匹配版本的 PostgreSQL 16 客户端。把 `psql`、`pg_dump`、`pg_restore` 加入 PATH。CLI 仅用 Node 内置模块。单个 SQLite、单个附件、加密前清单、PG 自定义格式转储和展开后的 SQL 各限 128 MiB。需为多个内存副本预留空间。
2. 停止新请求、宿主、附件写入、迁移与其他写入者。确认旧进程退出、租约释放且数据库连接断开。关闭身份、托管、模型和外发环境开关。保持停写直至备份命令成功退出。工具会检查其他客户端、租约和源表共享锁。锁不能阻止独立进程改附件或替换目录。
3. 显式设置本次维护连接的 `PGHOST`、`PGPORT`、`PGUSER`。通过受保护的 `PGPASSFILE` 提供认证。源库和目标库都要使用独立的维护角色，具备读取强制行级安全策略下全部记录的权限（BYPASSRLS）和必要的锁表或建表权限。运行时角色不得获得这些权限。目标集群应先准备同名策略角色及匹配的编码、区域设置和数据库版本。
4. 在独立的密钥保管环境生成 32 个随机原始字节作为备份专用密钥，文件权限 0600。另行保管每代密钥引用和恢复授权。禁止复用 OMM 凭据密钥。定义 `KEY_FILE` 指向安全挂载中的密钥文件。备份、卷、密钥路径必须为规范、互不嵌套的绝对路径，父目录可信，禁止符号链接。空间卷及归档目录权限为 0700。
5. 确认独立故障域的私有挂载在线，支持 POSIX 独占创建、权限和目录同步。将 `ARCHIVE` 设为挂载下尚不存在的代次目录。工具无法证明挂载的地理位置。监控须额外校验挂载身份，避免断挂时写到本地同名目录。

## 导出

备份和恢复都应从数据库内网执行。在 [Compose 部署](../../deploy/mira-cloud/compose.yaml)中，使用仅接入同一 internal 网络的受控维护环境，设置 `PGHOST=postgres` 和 `PGPORT=5432`，只挂载所需的卷、归档与受保护的密钥。不要向主机或公网发布数据库端口。私有 API 固定访问 `mira_cloud` 库，替代集群需以该名称创建空白目标库，避免在原运行集群中覆盖同名库。

在仓库根运行[离线命令](../../scripts/omm-recovery/cli.mjs)。`SOURCE_DB` 指向完成 0008 迁移的隔离库，`SPACE_ROOT` 指向现有卷。

```sh
OMM_OFFLINE=1 PGDATABASE="$SOURCE_DB" node scripts/omm-recovery/cli.mjs backup "$ARCHIVE" "$SPACE_ROOT" "$KEY_FILE"
```

- [PostgreSQL 快照](../../scripts/omm-recovery/postgres.mjs)覆盖专用库的 public 和 drizzle，包括任务元数据、空间归属、原始唤醒索引、用量及迁移记录。保留凭据表结构，排除 `omm_terminals`、`omm_browsers`、`omm_model_settings` 的全部行。保留历史费用和用量，恢复后需重新设置模型连接、额度和场景权限。发现未纳入契约的新表须重新评估。转储不携带原有授权 ACL。
- [空间校验](../../scripts/omm-recovery/volume.mjs)要求所有归属已激活、同一节点和卷、注册与唤醒逐项一致，核对 `.omm-volume`、每份 `omm_space_identity` 和 SQLite 完整性。读事务序列化包含已提交 WAL 页面，禁止直接复制活动库文件。不能遗漏未登记空间或用空库补位。
- 允许卷内可选的 `attachments/<空间 UUID>/<版本相对路径>`。每个普通文件单独记录相对路径、长度和 SHA-256。拒绝未知空间、越界路径、软硬链接和超过 12 层的相对路径。未开放业务附件上传，演练使用合成附件。
- [归档](../../scripts/omm-recovery/archive.mjs)仅写入密文。各文件使用 AES-256-GCM、独立随机 12 字节 IV 和 16 字节认证标签，附加认证数据绑定格式、代次和序号。最后写入加密清单 `manifest.gcm`。记录成功输出的代次、时间、文件和空间计数，独立保存对应密钥引用。完整旧归档也能通过认证，恢复前须与外部记录核对预期代次。

## 腾讯定时导出与 Mac mini 接收

[宿主脚本](../../scripts/omm-recovery/host-backup.sh)只在已核准的腾讯主机和经校验的发布目录运行。使用受保护的 prod SHA 对应的 API 镜像构建[维护镜像](../../scripts/omm-recovery/Dockerfile)。维护容器沿用 PostgreSQL 16 trixie 的系统库，复制同版 API 的 Node 24 和 Pi 运行依赖。以下命令说明发布脚本和定时器的调用接口。

```sh
docker build --build-arg API_IMAGE="mira-cloud-api:$sha" -f scripts/omm-recovery/Dockerfile -t "mira-cloud-recovery:$sha" .
bash scripts/omm-recovery/host-backup.sh "$sha" drill
bash scripts/omm-recovery/host-backup.sh "$sha"
```

- `drill` 供首次接入时的演练流程单独调用。仅当没有历史包且尚未启用正式私有模式时允许执行。独立容器关闭网络，在 tmpfs 初始化全新 PG16 集群，使用专用 `omm_drill_key`，不挂载真实卷、数据库密码或备份钥。该密钥与 `omm_backup_key` 各为不同的 32 个随机原始字节，均由 root 以 0600 保存在 `/opt/mira-cloud/secrets`。演练向接收端交付密文，密钥单独交付给受控的离线核验环境。
- 无第二参数时只处理已经启用的私有部署。与发布共用 `/opt/mira-cloud/private.lock`，发布流程已持有的文件描述符 9 可直接继承。遇到锁竞争时退出并报告失败。公开模式和演练模式跳过正式备份。校验当前版本和 API 容器后，优雅停止该写入者，最多等待 90 秒。维护容器只接入 `mira-cloud_internal`，只读挂载必要密钥及空间卷，在 tmpfs 构建数据库认证文件。维护连接清理过期浏览器记录。空账号且无遗留空间时跳过，保留上次演练结果。导出结束立即重启原 API 并核验就绪，失败路径也尝试恢复进程。异常断电或强制终止后要人工核验服务状态。
- [交接脚本](../../scripts/omm-recovery/publish.sh)只将连续编号的密文和对应加密清单写入无压缩 USTAR，超过 512 MiB 时拒绝发布。用同一文件系统上的原子重命名更新 `/opt/mira-cloud/private/outgoing/latest.tar`，保留 `previous.tar`。交接目录为 0:1000、0750，文件为 1000:1000、0400。API 对此目录只读，拉取端不能指定任意文件路径。
- [定时器](../../scripts/omm-host/timer.sh)每小时第 12 分和第 42 分尝试停写备份。每次都会有短暂服务中断。以[异地接收](../../scripts/omm-offsite/receive.mjs)确认的最近一次正式归档和实际恢复验证评估可恢复点。演练包、源机发布成功、重复下载同一代次均不能证明正式备份已更新。未见新代次时检查定时任务、可用空间、API 就绪状态和接收端，接近时限时告警并限制新增持久化。

## 空白环境恢复

隔离新主机和旧主机。保持业务服务与外发关闭。准备空白专用数据库 `EMPTY_DB`（只含默认 public，不先迁移）及不存在的目录 `NEW_SPACE_ROOT`。只恢复可信维护方生成的归档。还原 SQL 将以维护角色权限执行。

```sh
OMM_OFFLINE=1 PGDATABASE="$EMPTY_DB" node scripts/omm-recovery/cli.mjs restore "$ARCHIVE" "$NEW_SPACE_ROOT" "$KEY_FILE"
```

新卷逐文件认证并检查归属和内容，随后在一个 PostgreSQL 事务内导入、核对完整的原始归属和唤醒记录、迁移历史、计费行数以及三张凭据表为空。旧版 06 归档只含两张凭据表，核验时要求模型设置表不存在。事务提交前清空唤醒索引，取消空间注册，更新托管代次。命令不会打开 Pi 执行器，也不会签发新会话。原始任务和检查点保留在私人 SQLite。归档内的唤醒时间只供核验。

文件系统和数据库不能联合提交。任何失败、断电、丢失响应或代次不符都应隔离目标库与新卷，核查状态并另选空白目标重试。禁止将残留目录投入服务。日志仅输出阶段、有限错误分类和可用的 SQLSTATE。不要粘贴转储、SQL、私密记录或环境变量。

### 恢复后核验与重新接入

**先核对数据，保持业务断开。** 比对成功输出与已登记代次。若恢复 06 归档，先在停写的恢复库补齐 0007、0008 迁移。只读检查 `omm_model_settings`、`omm_terminals`、`omm_browsers`、`omm_wakes` 和 `omm_spaces WHERE host_registered` 计数均为 0。核对原卷 UUID 和节点标识。用只读路径核对两个隔离空间的同一期次各自返回本人报告、附件版本正确、未交付稿不可见、错误归属被拒。核对用量、已发生的外发和扣费，未知结果必须先向外部服务查证。

**恢复专用角色。** 在独立的替代集群内，由数据库管理员针对已还原的目标库执行 [role.sql](../../scripts/omm-host/role.sql)。脚本创建或核验受管的 `omm_api` 并重发最小权限，密码另行发放。用密钥管理工具生成独立的 64 位小写十六进制密码，在受保护的交互式 psql 中用 `\password omm_api` 设置。将同一值作为新机的 `/opt/mira-cloud/secrets/omm_db_password`，属主和组为 `0:45046`、权限 0440。不要写入命令行、日志或仓库。用 [verify.sql](../../scripts/omm-host/verify.sql) 核对六张表的强制 RLS、视图、角色成员关系及有效授权。API 不得取得数据库管理员身份。

```sh
PGDATABASE="$EMPTY_DB" psql -X -w -v ON_ERROR_STOP=1 -f scripts/omm-host/role.sql
PGDATABASE="$EMPTY_DB" psql -X -w
# 在上面的交互会话输入 \password omm_api，按提示设置后用 \q 退出
PGDATABASE="$EMPTY_DB" psql -X -w -v ON_ERROR_STOP=1 -f scripts/omm-host/verify.sql
```

**挂接已核验的新卷。** [私有部署](../../deploy/mira-cloud/compose.private.yaml)使用主机上的 `/opt/mira-cloud/private/spaces`。仅在替代主机上将新卷挂到这个空闲位置，禁止覆盖现有卷。父目录 `/opt/mira-cloud/private` 与 `/opt/mira-cloud/secrets` 为 `0:0`、0700。恢复文件默认属于维护进程。交接前将新卷及卷内目录改为 `1000:1000`、0700，标记文件、SQLite 和附件普通文件改为 `1000:1000`、0600。核对 `OMM_VOLUME`、`OMM_NODE` 与原始归属一致，并通过[私有挂载预检](../../scripts/omm-host/check.mjs)。附件等文件若未获预检支持，保持隔离，禁止为通过预检而删除文件。

**用户重新授权并确认新期次。** 通过放行检查后只向隔离名单开放。每个账号重新登录 Mira ID，核对平台当前服务授权，再明确授权离线托管。[登录与托管回调](../../apps/api/src/identity/sessions.ts)建立新会话并更换托管代次，不会自动登记旧唤醒。新终端无法接管旧终端绑定的任务。需要继续的工作应另起委托，确认新期次、来源、时点和成本后提交。[宿主](../../apps/api/src/host/host.ts)接收显式命令时才通过[唤醒索引](../../apps/api/src/host/queue.ts)重新登记空间。核对新期次执行、旧任务未重复外发。禁止回填旧令牌、批量恢复注册或导入过期唤醒记录。

记录最近可恢复代次与故障时点之差，以及从故障开始至在替代主机完成全链路核验的耗时。备份调度、异地保留策略、失效告警、密钥托管与正式放行由运维独立验收。

## 隔离复测

```sh
node --test scripts/omm-recovery/*.test.mjs
pnpm --filter @mira-cloud/omm-runtime build
pnpm --filter @mira-cloud/api build
PGHOST=127.0.0.1 node scripts/omm-recovery/rehearse.mjs
```

[离线测试](../../scripts/omm-recovery/archive.test.mjs)使用临时 SQLite 和内存转储样本，覆盖 WAL、错密钥、残缺归档、越界路径及覆盖保护。[双库演练](../../scripts/omm-recovery/rehearse.mjs)需本机隔离 PG、显式端口和维护用户、认证、`createdb` 与 `dropdb`，以及可创建和删除测试库的权限。演练只创建并清理自有随机库和临时卷。已在 Mac mini 验证两个隔离空间的同键成果、待交付冻结、合成附件、用量保留、零旧会话、拒绝错误标记、未释放租约和目标非空。无托管 T4，未执行生产 T5。

### 两阶段跨主机演练

在带有已构建 API 和 Pi 的源机上执行第一条命令，目标机执行第二条。使用规范绝对路径。归档目录与钥文件必须分开，首次生成时两者均不得已存在。两端使用各自的隔离 PG16 和本地认证。每个阶段新建一个随机 `omm_drill_build_*` 或 `omm_drill_verify_*` 数据库，只清理成功创建的自有库。脚本不接受指定数据库名，也不会向 `PGDATABASE` 选择的已有库导入。演练专用迁移策略使用 PG16 的 `pg_database_owner`，无需在另一台主机复制源机登录角色。

```sh
PGHOST=127.0.0.1 node scripts/omm-recovery/rehearse.mjs build "$DRILL_ARCHIVE" "$DRILL_KEY"
PGHOST=127.0.0.1 node scripts/omm-recovery/rehearse.mjs verify "$DRILL_ARCHIVE" "$DRILL_KEY"
```

源机先用真实 Pi 提交两份同键成果和各自的待交付稿。只转移受信任来源的密文文件，目录 0700，文件 0600。若来自腾讯交接包，先核对接收端的密文 SHA-256 和 USTAR 目录，使用独立空目录还原文件，禁止沿用归档中的属主。密钥必须通过独立受控途径提供，本机 build 自动生成带演练标识的随机密钥文件。腾讯容器的演练钥使用同一封装格式，文件依次为 ASCII 文本 `OMM-SYNTHETIC-DRILL-V1`、单个 LF 和该次的 32 个专用原始字节。禁止使用生产备份钥。演练清单名 `drill-manifest.gcm` 参加认证，改名不能使正式恢复流程接受演练包。

目标机只需同版本的 `rehearse.mjs`、`archive.mjs`、`volume.mjs`、`postgres.mjs`、Node 24 及 PG16 工具。核验阶段也允许 PGHOST 指定本地绝对套接字目录或隔离容器内的 postgres 服务。核对两端输出的代次一致，空间、附件和原始唤醒数各为 2。目标机只读核对 Pi 1.12 保存的检查点、PG 归属及冻结状态，不启动 API 或模型。演练钥和工作副本按受控环境的保留策略清理。

`node --test scripts/omm-recovery/rehearse.integration.mjs` 在同一隔离环境中以两个独立进程验证 build、拒绝复用归档和错误钥、脱离应用依赖的 verify。此项不能替代真实跨主机传输验证。

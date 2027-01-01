# OMM · Mac 异地备份接收

Mac 使用当前登录用户的 LaunchAgent，每 15 分钟主动向固定的 `https://cloud.tomzlab.cn/api/v1/ops/snapshot` 请求一次加密归档。无需管理员权限、入站端口或生产数据库凭据。仅授权读取最新包。服务器端如何生成和恢复归档见[备份与隔离恢复](omm-recovery.md)。

## 准备

- 在登录用户的 `~/Library/Application Support/OhMyMira-Recovery` 准备权限为 0700 的独立目录，将专用读取凭据保存在其中的 `pull.key`，权限 0600。目录和文件须归当前用户所有，拒绝链接。凭据是 43 个无填充 base64url 字符，可有一个末尾换行。通过独立流程交接，避免出现在命令行、仓库、plist 和日志中。
- 服务器只持有读取凭据的 SHA-256 摘要。接收端不保存正式归档解密密钥，不执行解包、恢复或应用重启。请将正式解密材料与归档分开保管。
- 使用稳定安装路径的 Node 24。留足当前、上一代及一次临时下载的存储空间。演练与正式归档各保留两份，全部占用合计峰值约 2.5 GiB。确认设备与生产主机位于独立故障域，并确认磁盘加密、睡眠和用户登录策略。

## 操作

从仓库根目录运行离线测试。测试只访问临时目录、合成 USTAR 和模拟传输，不安装代理。

```sh
node --test scripts/omm-offsite/receive.test.mjs
```

获准开始接收后，可以先手动拉取一次。安装时显式传入 Node 24 可执行文件的绝对路径。

```sh
NODE="$(command -v node)"
"$NODE" scripts/omm-offsite/receive.mjs
"$NODE" scripts/omm-offsite/install.mjs "$NODE"
```

[安装脚本](../../scripts/omm-offsite/install.mjs)将独立的[接收器](../../scripts/omm-offsite/receive.mjs)复制到接收目录，生成并校验 `~/Library/LaunchAgents/cn.tomzlab.ohmymira.offsite.plist`，在当前用户图形会话中重新加载该任务。安装会立即触发一次拉取。后续没有 Git 工作目录依赖。接收器升级或 Node 路径变化时需重新安装。

## 核验与停用

```sh
ROOT="$HOME/Library/Application Support/OhMyMira-Recovery"
launchctl print "gui/$(id -u)/cn.tomzlab.ohmymira.offsite"
cat "$ROOT/status.json"
```

- 成功时退出码为 0，单次命令输出 `OMM_OFFSITE_OK`。状态文件包含 `ok`、检查时刻 `at`、类型 `kind`、`sha256`、字节数 `bytes` 及是否新代次 `changed`。安装成功只证明任务已经注册。
- `backup/` 与 `drill/` 下的 `latest.json` 分别记录 `current` 和 `previous` 两个 SHA-256，首份的上一代为空。归档文件名为 `<sha256>.tar`。重复接收相同摘要不会推进代次和 `receivedAt`。上一代重放会失败。演练不会淘汰正式备份。
- 失败时退出码非零，单次命令输出 `OMM_OFFSITE_FAILED`。可写入状态时，`status.json` 记录 `ok=false`、时刻和失败阶段。若目录不可用，优先查任务退出码、文件权限和最后更新时间。修复后等待下一轮，避免同时手动接收。
- 接收端只接受 HTTPS 200，禁止重定向和默认代理。180 秒内接收最多 512 MiB。逐块计算完整密文包摘要，与长度和 `X-OMM-SHA256` 核对，再检查 USTAR 头、连续编号的 `.gcm` 普通文件和单个完成标记。临时文件同步到磁盘后原子发布。摘要和结构检查无法证明密文可解密。恢复前还要独立核对代次与密钥引用，并在隔离环境完成认证和还原。
- 分别监控 `status.json` 最近检查时间与正式 `backup/latest.json` 最近新增时间。用户未登录、设备休眠、没有新归档或持续下载失败都会影响恢复点。检查成功不能替代空白主机恢复验收。

需要停用时先卸载任务，再移除对应 plist，保留本机归档。永久停用还需在服务端撤销读取凭据。

```sh
launchctl bootout "gui/$(id -u)/cn.tomzlab.ohmymira.offsite"
rm "$HOME/Library/LaunchAgents/cn.tomzlab.ohmymira.offsite.plist"
```

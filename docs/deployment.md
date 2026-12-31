# 安装、升级及卸载

## 从旧版升级到 0.6.0

1. **在旧版中先停用计划和自动调整，等待或取消在途任务。** 如果曾经调整过 `priority`，请对照旧版审计、原值和 CPA 认证文件，逐个核对并恢复原优先级。处理人工覆盖、冲突和未完成操作后再继续。新版不再提供调权和恢复功能，数据库升级不会替你恢复认证文件。
2. 停止 CPA，备份旧动态库、配置、认证文件和整个 `CODEX_SENTINEL_DIR`，妥善保护密钥和问答明文。不要截断正在使用的 `.so`，也不要只复制运行中的 `.db` 而遗漏 WAL。
3. 校验并替换动态库，再启动 CPA。首次打开数据目录会迁移数据库到版本 3，保留历史结果、快照和审计。若要跳过额外的启动巡检，可在启动前于数据目录放置空文件 `skip-start-once`。标记仅生效一次，到期计划仍会执行。
4. 检查迁移后的设置。原 `action=auto` 转为 `alert`，如无需通知请选择 `record`。已有 `skip_cooling` 值保留，新安装默认 `false`。如不需要手动停用，可移除旧版使用的管理回环地址和密钥。
5. 核对计划筛选条件后按需开启。原 `scope=enabled` 或 `all` 的计划只检查启用账号。原 `scope=disabled` 的计划锁定停用，`plans[].retired=true`，不能编辑、启用或立即执行。如仍需计划，请记录旧设置，删除后重新创建。停用账号不再接受巡检。

回滚时停止 CPA，恢复匹配的旧动态库和升级前的完整数据目录快照。单独退回旧动态库可能无法打开新版数据库。认证文件若已有更新，先逐项核对，避免覆盖新令牌或人工更改。

## Linux 安装

使用支持原生插件的 CPA v8.1.40（cgo 构建）和匹配架构的 glibc 环境。本机动态库具有 CPA 进程权限，只安装可信插件。可下载标签为 `0.6.0` 的发布包，或从本仓库 `make dist VERSION=0.6.0` 生成。以下以 Linux amd64 和服务账号 `cpa` 为例，按实际路径替换。

```sh
cd dist
sha256sum -c checksums.txt --ignore-missing
unzip -o cpa-codex-sentinel_0.6.0_linux_amd64.zip -d ./unpacked
sudo install -d -m 0755 /opt/cliproxy/plugins
sudo install -m 0755 unpacked/cpa-codex-sentinel.so /opt/cliproxy/plugins/
sudo install -d -o cpa -g cpa -m 0700 /var/lib/codex-sentinel
```

合并 [README](../README.md) 的 `plugins` 配置。不要复制认证文件到插件目录。对 systemd 服务，在私有 EnvironmentFile 中设置 `CODEX_SENTINEL_DIR=/var/lib/codex-sentinel`，并按需注入密钥。文件权限设为 0600。如果使用 ProtectSystem，给该目录 ReadWritePaths。重启 CPA。管理页面需启用 CPA 原生管理鉴权，无需开启远程管理。建议面板和 API 同源，反向代理同时转发 /v0/resource/ 与 /v8/management/，保留 Authorization 及 X-CPA-Plugin-* 请求头。

## Docker Compose

以下为现有 CPA 服务的增量片段，不替换原有映射、密钥和配置。官方目标版本镜像为 Debian bookworm。宿主目录权限需匹配容器中的 UID。管理 API 回环地址是**容器内**端口。

```yaml
services:
  cli-proxy-api:
    volumes:
      - ./plugins:/CLIProxyAPI/plugins:ro
      - ./sentinel-data:/var/lib/codex-sentinel
    environment:
      CODEX_SENTINEL_DIR: /var/lib/codex-sentinel
      # 仅手动停用需要以下两项。请通过私有环境文件注入密钥。
      # CODEX_SENTINEL_MANAGEMENT_URL: http://127.0.0.1:8317
      # CODEX_SENTINEL_MANAGEMENT_KEY: ${SENTINEL_LOCAL_KEY}
```

CPA 配置设 `plugins.dir: /CLIProxyAPI/plugins`，启用插件和对应 ID。只读目录适合手动部署。若使用管理中心的插件商店写入功能，请按实际需求提供可写插件目录。SQLite、WAL、锁文件、缓存都写入独立挂载卷。不要在多个副本间共享此目录，也不要使用不可靠的网络文件锁。应用环境变量更改后重建容器。

## 配置检查

在 CPA 日志和面板确认插件注册，菜单为「Codex 智能巡检」。页面为空时检查认证文件是否为本地 Codex 文件、是否具备 `email` 或 `account_id`、插件实例请求头、同源管理鉴权和数据目录权限。

核对音频支持列表、指纹目标模型、预算与[通知设置](notifications.md)。手动停用要求 `state.can_patch=true`，回环地址不带 `/v8/management` 后缀，管理密钥须使用明文，不能使用 CPA 配置中的 bcrypt 摘要。普通检测和告警不需要回环管理连接。

## 卸载 0.6.0

先停用计划，取消或等待任务结束。关闭 CPA、删除对应插件配置及 `.so` 后重新启动。按需移除插件专用环境变量并归档或清理数据目录。卸载不会重新启用手动停用的凭证，若需恢复使用，请在 CPA 内操作。

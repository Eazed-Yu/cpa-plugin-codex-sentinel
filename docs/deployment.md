# 安装、升级及卸载

## Linux

使用支持原生插件的 CPA v8.1.40（cgo 构建）和匹配架构的 glibc 环境。只安装信任的插件：本机动态库具有 CPA 进程权限。可从本仓库 `make dist` 生成发布物。以下以 Linux amd64 和服务账号 `cpa` 为例，按实际路径替换：

```sh
cd dist
sha256sum -c checksums.txt --ignore-missing
unzip -o cpa-codex-sentinel_0.2.0_linux_amd64.zip -d ./unpacked
sudo install -d -m 0755 /opt/cliproxy/plugins
sudo install -m 0755 unpacked/cpa-codex-sentinel.so /opt/cliproxy/plugins/
sudo install -d -o cpa -g cpa -m 0700 /var/lib/codex-sentinel
```

合并 README 的 plugins 配置。不要复制认证文件到插件目录。对 systemd 服务，在私有 EnvironmentFile 中设置 `CODEX_SENTINEL_DIR=/var/lib/codex-sentinel`，并按需注入密钥；文件设为 0600。如果使用 ProtectSystem，给该目录 ReadWritePaths。重启 CPA。管理页面需启用 CPA 原生管理鉴权；不要求开启远程管理。建议面板和 API 同源，反向代理同时转发 /v0/resource/ 与 /v8/management/，保留 Authorization 及 X-CPA-Plugin-* 请求头。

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
      # 仅自动调整需要以下两项；请通过私有环境文件注入，不提交密钥。
      # CODEX_SENTINEL_MANAGEMENT_URL: http://127.0.0.1:8317
      # CODEX_SENTINEL_MANAGEMENT_KEY: ${SENTINEL_LOCAL_KEY}
```

CPA 配置设 `plugins.dir: /CLIProxyAPI/plugins`，启用插件和对应 ID。只读目录适合手动部署；若使用管理中心的插件商店写入功能，请按实际需求提供可写插件目录。SQLite、WAL、锁文件、缓存都写入独立挂载卷。不要在多个副本间共享此目录，也不要使用不可靠的网络文件锁。应用环境变量更改后重建容器。

## 验证与升级

1. 在宿主日志确认 plugin loaded、registered，面板插件列表中菜单为「Codex 智能巡检」。页面为空时检查是否为文件来源的 Codex，有无实际 email/account_id、plugin generation 请求头、同源管理鉴权、数据目录写权限。
2. 核对「模型支持音频」和「高级设置 → 以哪个模型为准」，选择少量账号手动验证；未配置管理回环连接不影响只读检测。不要将 CPA 配置中的 bcrypt 摘要用作管理密钥。
3. 升级前等任务结束。若已打开启动巡检，可在停服后于数据目录放置空文件 `skip-start-once`。下一次启动会消费此标记，仅跳过额外的启动巡检，原有到期计划照常执行。停止 CPA 后备份数据目录，替换动态库，再启动。不要截断正在使用的 .so，不要在运行中单独拷贝 .db 而遗漏 WAL。新版本若有 schema 变化，回滚应一起恢复原目录快照。

## 卸载

先停用计划，取消或等待任务结束；在概览执行「全部恢复优先级」，此操作同时暂停自动调整。查看审计及账号状态，逐个处理人工覆盖、冲突或未完成操作。无权访问的文件不会被强制还原。确认无待恢复账号后，关闭 CPA、删除对应插件配置及 .so 并重新启动。数据库可独立归档或删除。**删除数据库会丢失原始 priority 和所有权信息，卸载本身不自动改写认证文件。**

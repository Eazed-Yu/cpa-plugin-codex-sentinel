# 已知限制 / Limits

- 目标平台为 Linux glibc、CLIProxyAPI v8.1.40 原生 cgo 宿主，单机本地文件型 Codex。arm64 为交叉构建。旧版验收记录不代表 0.6.0 的实机验证。不声称支持其他宿主版本、Home、集群转发、虚拟凭证、Windows 或 musl。CPAMC 需支持插件资源页面和管理鉴权。
- **宿主没有逐请求的执行账号签名回执。** 账号验证依赖该版本的 AuthID 强制选取与重试过滤、调用前后的运行时 ID、索引、物理文件身份及目标请求计数增量。单独的计数在并发业务下不能证明身份。插件无法检测上游代理在 CPA 外调换账号。没有稳定身份或缺少计数佐证时会拒绝归因。
- 不传业务请求头、会话 ID、`caller_scope` 或 `prompt_cache_key`，不写业务会话。原生执行仍可能计入 CPA 用量、重试、冷却和日志。预算以插件向宿主发起的调用计数，不能精确反映计费。流建立前的同步 C 回调不可强行打断，超时后会关闭迟到的句柄，卸载可能等候宿主返回。TTFB 以插件首次读到非空事件块为准。
- 手动停用会改变 CPA 凭证状态。`can_patch=true` 仅表示已配置回环管理连接。写前核验和写后回读仍无法消除外部并发修改的时间窗口。批量操作可能部分成功，失败项请在 CPA 复核。重新启用须在 CPA 内操作。停用后 Sentinel 跳过该账号，无法撤回已发送的请求，也不控制宿主 OAuth 刷新。
- 音频不支持可能源于模型能力差异或支持列表配置。指纹是有限参考集合上的统计匹配，多轮要求首选一致，展示其中首位概率最低的一轮 Top 5。参考库线上来源信任 HTTPS 发布者，散列校验只能保证数据一致性。自动联网更新默认关闭。
- SQLite WAL 只支持一份目录一个活动实例。问答历史和备份可能包含明文。操作与通知审计不自动到期，请定期备份和监控磁盘。通知采用至少一次交付，HTTP 2xx 后进入冷却，宕机时可能重复发送。
- MIT 项目代码及嵌入依赖的许可证分别适用。Linux ZIP 按商店布局生成。发布不自动提交商店或部署到用户环境。

## English summary

The target is a single local v8.1.40 host with file-backed Codex credentials. The ABI provides strict pinning without a signed per-request execution receipt. Runtime accounting supports attribution, but a proxy outside CPA cannot be verified. Stream startup cannot be forcibly interrupted before a handle exists. Reference rankings are statistical. Manual disabling can partially succeed and concurrent credential changes can affect verification. Check failed IDs in CPA and use CPA to re-enable credentials. History and backups can contain plain-text Q&A. The arm64 artifact is cross-built. Historical checks do not establish 0.6.0 hardware coverage.

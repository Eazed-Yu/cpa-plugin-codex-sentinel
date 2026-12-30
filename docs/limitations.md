# 已知限制 / Limits

- 验证基准为 Linux amd64、CLIProxyAPI v8.1.40 原生 cgo 宿主，单机本地文件型 Codex。arm64 为交叉构建和 ELF 检查，未在 arm64 硬件上执行。不声称已验证其他宿主版本、Home、集群转发、虚拟凭证、Windows 或 musl。CPAMC 需支持插件资源页面。同源且记住密码时自动复用管理登录；否则需在 iframe 中输入管理密钥。
- **没有逐请求执行账号签名回执。** 启用账号验证依赖该版本的 AuthID 强制选取与重试过滤、调用前后的运行时 ID/索引与物理文件身份、目标成功或失败计数增量。单独的计数在并发业务下不能证明身份；本实现依赖宿主严格 pin，不能检测上游代理在宿主之外调换账号。没有稳定身份或缺少计数佐证会拒绝归因，宁可漏判。不要将自动写入用于未验证的代理或路由后端。
- 隔离通道仅核对文件、运行时、授权和令牌中的账号声明；声明一致性检查不等于验签，令牌由上游认证。只检测指定上游能力，不验证业务调度。养号不会阻止宿主 OAuth 刷新。
- 不传业务请求头、会话 ID、caller_scope 或 prompt_cache_key，不写业务会话。原生执行仍可能计入 CPA 用量、重试、冷却和日志。预算计数单位为插件向宿主发起的调用，并非精确计费。宿主流建立前的同步 C 回调不可强行打断；超时释放任务后等待迟到句柄并关闭，卸载可能等候宿主返回。TTFB 为插件首次读到非空事件块，不是网络层抓包时间。
- 字段 PATCH 不提供期望旧值或事务式 CAS。双重检查及回读无法消除外部同时修改同一字段的极小时间窗，尤其不要同时人工修改或替换文件。恢复缺失字段时提交 null；实测管理 API 恢复未设置语义，物理 JSON 可保留 priority:null。其他字段由 CPA 序列化，非逐字节保持。插件不整文件回写。身份摘要随文件或账号标识变更，重命名可能产生新记录，需要人工核对旧所有权。
- 音频不支持可能是模型能力差异；指纹是有限参考集合上的统计匹配而非身份证明。多轮要求首选一致，展示其中置信度最低的一轮 Top 5；没有把分数重新校准为综合概率。不会根据单次网络失败推断降级。参考库线上来源信任 HTTPS 发布者；校验散列保证数据一致，不等同于独立签名。自动联网默认关闭。
- SQLite WAL 只支持一份目录一个活动实例。操作与通知审计不自动到期，请定期备份和监控磁盘。Webhook 采用至少一次交付，HTTP 2xx 后进入冷却；宕机时可能重复。真实付费上游、生产 OAuth 刷新、外部 Bark/Telegram 推送、第三方额度调度插件未作为离线测试的通过条件。
- MIT 项目代码及嵌入依赖的许可证分别适用。Linux ZIP 按商店布局生成，只有推送正式版本标签时 CI 才会创建 GitHub Release。没有自动提交商店或部署到用户生产环境。

**English summary:** The supported target is a single local v8.1.40 host with file-backed Codex credentials. The ABI exposes strict pinning but no per-request authenticated execution receipt. Runtime accounting corroborates the pin; a proxy outside CPA is not verifiable. A stream bootstrap cannot be forcibly interrupted before a handle exists. The official priority PATCH has no compare-and-swap, and restoring a missing field may leave JSON null. Reference rankings are statistical. The integration suite uses local fixtures, not live subscriptions or delivery services. The arm64 artifact is cross-built, not hardware-tested.

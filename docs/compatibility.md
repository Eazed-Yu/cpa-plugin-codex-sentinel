# 兼容性研究

基准为 [CLIProxyAPI v8.1.40](https://github.com/router-for-me/CLIProxyAPI/tree/d7cf8b619c3f817540e4b9ec5761bf1eec1cf7b2)，开发时 GitHub releases/latest 的稳定版。官方 [管理 API](https://help.router-for.me/cn/plugin/management-api)、[宿主回调](https://help.router-for.me/cn/plugin/host-callbacks) 与以下源码交叉核对。

| 参考 | 提交 | 核查位置 |
|---|---|---|
| CPA | d7cf8b6 | sdk/pluginapi、sdk/pluginabi、internal/pluginhost、examples/plugin、sdk/api/handlers/model_execution.go |
| [CPAMC](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) | 98adea3 | features/plugins/PluginResourcePage、pluginResources、MainLayout |
| [Magpie Fingerprint](https://github.com/MyRemme/magpie-fingerprint) | 528b2b4 | lib/detect、bank、models、schedule、notify、jobs，参考相对排名与证据不足分支 |
| [Candy Eval](https://github.com/haowang02/cpa-plugin-codex-candy-eval) | 042c69b | internal/plugin/{credentials,responses,audio}、internal/fingerprint、examples/inspection.py、docs/inspection.md |
| [Quota Scheduler](https://github.com/JefferyZhang2019/cpa-plugin-codex-quota-scheduler) | 35fad07 | managed_lifecycle、auth_transaction、credential_wal、management_page、main |
| [Plugins Store](https://github.com/router-for-me/CLIProxyAPI-Plugins-Store) | d98ea84 | README 的平台包、校验和、版本命名要求 |

目标是单机本地 Codex 文件认证。sdk/api/handlers/model_execution.go 把 AuthID 传入 WithPinnedAuthID，sdk/cliproxy/auth/conductor_selection.go 的候选和重试都检查 pin，session_binding_advisor.go 排除 pin。宿主流响应不含独立的执行凭证回执。不可将该结论外推给 Home、集群转发、自定义代理替换账号或未来 ABI。插件从独立后台调用，不传 caller_scope 或沿用管理请求的 host_callback_id。

sdk/cliproxy/auth/candidates.go 的 CandidatePriority 使用 strconv.Atoi，支持负数。internal/pluginhost/auth_callbacks.go 的 saveAuthFile 写完整 JSON。internal/api/server_management_v8.go 提供 PATCH /v8/management/credentials/fields，auth_files_fields.go 使用 Manager.Modify 和 Codex patch intent。sdk/auth/credential_patch.go 的 priority=null 清除运行时属性，可能在文件保留 null。没有预期旧值参数，外部并发人工修改仍存在检查与写入之间的竞争窗口。

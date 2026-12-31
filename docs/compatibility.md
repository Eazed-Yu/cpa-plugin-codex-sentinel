# 兼容性研究

基准为 [CLIProxyAPI v8.1.40](https://github.com/router-for-me/CLIProxyAPI/tree/d7cf8b619c3f817540e4b9ec5761bf1eec1cf7b2)。官方 [管理 API](https://help.router-for.me/cn/plugin/management-api)、[宿主回调](https://help.router-for.me/cn/plugin/host-callbacks) 与以下源码交叉核对。

| 参考 | 提交 | 核查位置 |
|---|---|---|
| CPA | d7cf8b6 | sdk/pluginapi、sdk/pluginabi、internal/pluginhost、examples/plugin、sdk/api/handlers/model_execution.go |
| [CPAMC](https://github.com/router-for-me/Cli-Proxy-API-Management-Center) | 98adea3 | features/plugins/PluginResourcePage、pluginResources、MainLayout |
| [Magpie Fingerprint](https://github.com/MyRemme/magpie-fingerprint) | 528b2b4 | lib/detect、bank、models、schedule、notify、jobs，参考相对排名与证据不足分支 |
| [Candy Eval](https://github.com/haowang02/cpa-plugin-codex-candy-eval) | 042c69b | internal/plugin/{credentials,responses,audio}、internal/fingerprint、examples/inspection.py、docs/inspection.md |
| [Quota Scheduler](https://github.com/JefferyZhang2019/cpa-plugin-codex-quota-scheduler) | 35fad07 | managed_lifecycle、auth_transaction、credential_wal、management_page、main |
| [Plugins Store](https://github.com/router-for-me/CLIProxyAPI-Plugins-Store) | d98ea84 | README 的平台包、校验和、版本命名要求 |

目标是单机本地 Codex 文件认证。sdk/api/handlers/model_execution.go 把 AuthID 传入 WithPinnedAuthID，sdk/cliproxy/auth/conductor_selection.go 的候选和重试都检查 pin，session_binding_advisor.go 排除 pin。宿主流响应不含独立的执行凭证回执。不可将该结论外推给 Home、集群转发、自定义代理替换账号或未来 ABI。插件从独立后台调用，不传 caller_scope 或沿用管理请求的 host_callback_id。

0.6.0 手动停用通过 CPA 回环管理接口 `PATCH /v8/management/credentials/status` 提交 `name`、`auth_index` 和 `disabled=true`。插件写前核对凭证身份和修改时间，写后核对运行时和文件状态。检查与写入之间仍可能发生外部修改。插件客户端始终使用原[管理命令接口](ui-api.md)提供账号 ID。

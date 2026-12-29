# CPA native bridge

Target: [CLIProxyAPI v8.1.40](https://github.com/router-for-me/CLIProxyAPI/tree/d7cf8b619c3f817540e4b9ec5761bf1eec1cf7b2). See `internal/pluginhost/loader_unix.go`, `sdk/pluginabi/types.go`, `sdk/pluginapi/types.go`, `examples/plugin/management-api/go`, and the [official callback documentation](https://help.router-for.me/cn/plugin/host-callbacks).

## Lifecycle

The native loader accepts ABI v2 and ABI v1. The plugin implements only the latter (C function table + JSON envelopes, RPC schema 6), not Go's incompatible `plugin.Open` format. ABI v1 uses the official example's C layout and a small wire-compatible subset of the SDK types; the host Go module is not linked into the library. Build with cgo and `-buildmode=c-shared`. A native init probe only installs the function table. Registration, not init, opens the data directory.

The exported functions are `cliproxy_plugin_init`, `cliproxyPluginCall`, `cliproxyPluginFree`, and `cliproxyPluginShutdown`. C buffers returned to CPA are allocated with C.CBytes, then freed by the plugin's free function. Host response buffers are copied and returned through the host free callback. Panic barriers exclude raw values from error reports.

- `plugin.register`, `plugin.reconfigure`: exactly one App per active image, reused on config reload. The only declared capability is management_api. Sentinel settings are stored in SQLite, not CPA YAML.
- `plugin.quiesce`: drain work, release DB and lock before a replacement. Reconfiguration after rollback reopens the app. Shutdown also clears the host pointer. A directory flock prevents a second worker set.
- `management.register` / `management.handle`: resource GET or authenticated management POST. A handler holds the instance read lock until return. Background work uses an application context and never borrows the management request's host_callback_id.

## Management routes

The CPAMC menu is **Codex 智能巡检**. `GET /v0/resource/plugins/cpa-codex-sentinel/index.html` returns static HTML only, without account data. The management route registered as `POST /sentinel/api` is namespaced because CPA v8 checks ownership of the normalized v0 path across plugins too.

1. Use authenticated `GET /v8/management/plugins` to obtain the registered entry's runtime_generation and artifact_sha256.
2. Send authenticated `POST /v8/management/plugin-routes/cpa-codex-sentinel/sentinel/api` with X-CPA-Plugin-Generation and X-CPA-Plugin-SHA256. See [request shapes](ui-api.md). The page refreshes the generation on a stale instance error; it never bypasses the v8 identity check through the legacy endpoint.
3. CPA strips sensitive request headers and normalizes the route to `/v0/management/sentinel/api` before invoking the bridge. The legacy mirror also requires management authentication. `/v8/management/plugins/<id>/api` is **not** a plugin command route.

## Detached callbacks

In v8.1.40, `internal/pluginhost/host_model_stream_callbacks.go` binds an independently opened stream to the calling plugin instance when no callback ID is supplied. `host.auth.list`, `host.auth.get`, and `host.auth.get_runtime` work without a live management request. After opening the stream, cancellation requests a handle close. The job does not wait for a blocked read to return; the account and callback slot remain reserved until cleanup finishes. Until the initial synchronous open returns there is no ABI handle to abort: the job can time out, further bootstrap requests for that account are held back and a late stream is closed. Unload must drain the host call, so it can take longer than the plugin's timeout. See [real host test](host-test.md).

# 旧版归档 · v0.1.0 本地验收记录

> 以下结果仅对应 v0.1.0。旧版调权、自动保护和宿主测试已退出当前流程，不能用作 0.6.0 的验证结论。

这不是生产账号测试。宿主和面板从指定提交的未修改源码本地编译。模型流、OAuth 测试文件及 Webhook 接收端均为本地夹具。只在独立的参考库更新验收中访问了公开数据源。

| 项目 | 检查结果 |
| --- | --- |
| Go | `go test -count=1 ./...`：37 个顶层测试，无跳过；`go test -race -count=1 ./...`、`go vet ./...`、`go mod verify` 通过 |
| 宿主 | CLIProxyAPI v8.1.40，d7cf8b619c3f817540e4b9ec5761bf1eec1cf7b2，Go 1.26.10，cgo；单插件 91 项检查通过，另加载偏好高优先级凭证的官方示例 Scheduler 后 92 项通过，两次均无失败和警告 |
| 指定凭证 | 请求选中 -5 的文件时，本地 SSE 上游按实际测试凭证确认只收到了该文件，未命中 +7 文件；开启原生 session-affinity，未从业务请求继承 headers、会话或回调上下文 |
| 优先级 | 检测原本没有 priority 的文件，显式开启策略后降至 -100，再恢复。管理列表重新省略 priority，物理文件允许 null。两次对比确认其他 OAuth 字段不变 |
| 重启 | 关闭并重新启动真实 CPA，不调用页面启动检测，恢复的计划只命中一次指定账号，生成一条成功样本。另有 Go 级反复 reconfigure、quiesce/rollback 与目录互斥检查 |
| SDK | 对照 `lmfpd-sdk@0.4.0`（npm gitHead 103600fbfaab6fc03487810d52a11ab918a3ee0b）、固定离线库和 12 组样本，840 条排名顺序一致、与夹具最大数值差 8.881784197001252e-16；Go 对照测试容差 1e-9 |
| 更新 | 在本机已加载插件中手动检查公开参考库，内嵌版 84 个候选更新至 90 个，写入本机缓存并触发 bank_changed 保护；失败回退由本地分块 HTTP 测试覆盖 |
| CPAMC | 官方面板 98adea3111c90721ad458d7c9b547376e2829b9e，Chromium 登录、菜单、鉴权 iframe、五个页签、纯白/浅色/深色联动、英文与 390px 宽度、内嵌许可检查通过；开发交互检查还覆盖了账号抽屉、过滤、多选、白名单外手动检测、保存未启用计划、历史详情、保存设置 |
| 构建 | Zig 0.14.1，Linux amd64/arm64，ZIP 根目录为单独的 `cpa-codex-sentinel.so`；ELF 与 glibc 基线门禁、`sha256sum -c checksums.txt` 通过 |

[旧版宿主验证归档](host-test.md) · [指纹复验](fingerprint.md) · [测试范围限制](limitations.md)。未执行真实额度消费、真实第三方通知、Codex Pace 联调、arm64 实机、Docker 容器、GitHub 托管工作流或长期持续运行压测。

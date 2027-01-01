# Codex Sentinel · Codex 智能巡检

[English](README.en.md) · [安装与升级](docs/deployment.md) · [配置说明](docs/configuration.md) · [管理 API](docs/ui-api.md) · [已知限制](docs/limitations.md) · [MIT](LICENSE)

适用于 **CLIProxyAPI v8.1.40** 的 Linux 原生插件。从官方 CPAMC 左侧 **插件 → Codex 智能巡检** 进入，对启用的 Codex 认证文件做音频初筛、Dubias 多语言数字指纹检测或手动问答匹配。计划在 CPA 进程内运行，关闭页面后仍会执行，无需外部数据库、脚本服务或 cron。

**0.6.0 升级前**，如旧版曾调权，请先在旧版停用计划并暂停自动调整，逐一核对并恢复原 `priority`，处理冲突，再停服备份认证文件和完整插件数据目录。新版不再调整或恢复优先级。旧 `auto` 转为 `alert`，原「仅停用账号」计划锁定停用，只能删除后重建。详见[升级步骤](docs/deployment.md)。

## 快速开始

[下载 0.6.4 及校验和](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/releases/tag/0.6.4) · [构建状态](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/actions)

1. 选择 `cpa-codex-sentinel_0.6.4_linux_amd64.zip` 或 `cpa-codex-sentinel_0.6.4_linux_arm64.zip`，用 `checksums.txt` 校验。把 ZIP 根目录的 `cpa-codex-sentinel.so` 解压到可信的 CPA 插件目录，保留原文件名，勿放入认证目录。
2. 合并以下配置，保留现有管理鉴权、插件和路由设置。

```yaml
config-version: 8
plugins:
  enabled: true
  dir: /opt/cliproxy/plugins
  configs:
    cpa-codex-sentinel:
      enabled: true
```

3. 给 CPA 设置 `CODEX_SENTINEL_DIR=/var/lib/codex-sentinel`，确保运行账号有读写权限，然后重启。使用与 CPA 同源的 CPAMC。未保存管理密钥时，在插件页输入本次会话的密钥。
4. 在设置里核对检测模型、音频支持列表和每日预算。**主动检测消耗真实额度。** 首次安装默认只记录，未创建计划，通知和联网更新均关闭。建议先选一个账号手动检测，再按需创建计划。

## 检测与复查

手动检测、重试和计划都只检查启用账号。默认同时处理 4 个账号，`skip_cooling` 默认关闭，可按需跳过冷却账号。检测页显示排队、初筛、采样进度和候选排名，已完成的账号可直接打开详情。

| 模式 | 行为 |
|---|---|
| `standard` | 先测音频，听辨不符、无法判断或不支持时再做指纹复核。 |
| `adaptive`（默认） | 标准模式的基础上，默认每通过 12 次音频初筛再做一次指纹复核（`period=0` 关闭周期复核）。 |
| `audio_only` | 只测音频，分别记录听辨结果、能力限制或请求错误。 |
| `fingerprint_only` | 每轮 3 个数字挑战，可设 1–12 轮。 |
| `full` | 同时保留音频和指纹证据。全面预设为 1 次音频和 3 轮指纹。 |

音频初筛让模型听写用英语逐个读出的 4 位随机数字。答满 4 位、至少 3 位位置正确就通过；多次检测按过半数判定。无法解析的回答不当作“未听到”，也不单独触发异常告警。详见[判定规则](docs/configuration.md#音频初筛)。

预算允许时，每个账号每次检测最多补采 1 个无效数字样本。每轮独立评分，所有轮次都须完整、首选一致并达到门槛。`threshold` 默认 0.8，`min_samples` 默认 3。**相对概率只描述[参考库](docs/fingerprint.md)内的匹配程度，不能证明真实模型身份或降智。**

- `accounts[].last_result` 显示最近一次巡检结论。明确异常只有同族模型不符 `model_mismatch`、跨族不符 `family_mismatch` 和音频不符 `audio_mismatch`。
- `audio_unsupported` 单列为音频能力提示。版本漂移、样本不足、网络错误等也不触发异常告警或异常复检。
- 计划按账号安排下次检查，明确异常用 `retest`（默认 60 分钟），其他结果按正常间隔或每日时间执行。开启「新账号自动检查」时，保存计划会记录当前匹配的账号，之后发现符合条件的新账号就检查一次。

## 通知与手动停用

`action` 仅支持 `record`（只记录）和 `alert`（记录并[通知](docs/notifications.md)）。检测结果不会自动停用账号。手动停用会改变 CPA 认证状态，需先为 CPA 进程配置 `CODEX_SENTINEL_MANAGEMENT_URL`（例如 `http://127.0.0.1:8317`）和 `CODEX_SENTINEL_MANAGEMENT_KEY`，并确认 `state.can_patch=true`。普通检测和通知无需这两项。批量停用后逐项核对结果，需要重新启用时在 CPA 管理中心操作。

调用[管理 API](docs/ui-api.md) 时，手动 `run` 省略 `ids` 会选取全部符合条件的启用账号，显式传入 `[]` 或 `null` 会被拒绝。`disable` 始终要求非空的账号 ID 列表。

## 手动问答匹配

在「检测」选择「问答匹配」，输入问题（最多 2000 字符）和规则（最多 256 字符）。可按包含、完全相同或 Go RE2 正则匹配去除首尾空白后的回答，支持忽略大小写。例如问题为「请只回复 OK」，正则 `^OK[.!]?$` 接受 OK、OK. 和 OK!。每个账号请求一次，共享预算和并发限制。问答不支持计划、默认策略或任务重试，不更新最近巡检结论、复核计数、告警或指纹趋势。

预设以明文保存在当前浏览器，保存时只校验规则。问题会发给上游。管理员可在「记录 → 查看问答」核对问题、规则、完整回答和首次匹配位置。空回答、未完成、路由异常、超过 16 KiB 的回答均不判命中或未命中。取消、失败不保留回答。历史和备份可能包含明文，请勿填写敏感信息。

## 构建与发布

Linux、Go ≥ 1.26.6、Node.js ≥ 22、pnpm、make 和 cgo。发布包使用 Zig 0.14.1 交叉编译，打包脚本依赖 Python 3。

```sh
make tools
export PATH="$HOME/.local/bin:$PATH"
make web-install && make web
go test ./... && go test -race ./... && go vet ./...
make dist VERSION=0.6.4
(cd dist && sha256sum -c checksums.txt)
```

本次发布标签为 `0.6.4`，不加 `v` 前缀。发布物为 Linux amd64、arm64 两份 ZIP 和 `checksums.txt`，不自动提交插件商店。

[架构](docs/architecture.md) · [ABI](docs/abi.md) · [兼容性](docs/compatibility.md) · [许可证与来源](docs/third-party.md)

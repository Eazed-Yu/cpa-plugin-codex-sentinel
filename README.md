# Codex Sentinel · Codex 智能巡检

[English](README.en.md) · [安装与卸载](docs/deployment.md) · [配置说明](docs/configuration.md) · [兼容性](docs/compatibility.md) · [验收记录](docs/verification.md) · [复验](docs/host-test.md) · [MIT](LICENSE)

给 **CLIProxyAPI v8.1.40** 的 Linux 原生插件。安装后从官方 CPAMC 左侧 **插件 → Codex 智能巡检** 进入。指定一个或多个 Codex 认证文件，执行随机蜂鸣音频检测、Dubias 多语言数字指纹检测或手动问答匹配。计划在 CPA 进程内运行，不依赖浏览器、外部数据库、Python、Node.js 或 cron。

**默认只记录，不创建巡检计划，不调整 priority，不发送通知，不联网更新参考库。** 主动检测会消耗所选账号的真实额度，启用账号经过 CPA 原生调度；停用账号仅在明确授权后使用隔离通道。先对少量账号做手动测试，再设置预算和计划。

[官方面板实测：纯白](docs/screenshots/overview-white.png) · [浅色](docs/screenshots/overview-light.png) · [深色](docs/screenshots/overview-dark.png) · [检测](docs/screenshots/manual.png) · [设置](docs/screenshots/settings.png)。截图为旧版界面，待更新，使用本地合成账号，非真实上游检测结论。

## 快速开始

[下载最新发布包及校验和](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/releases/latest) · [构建状态](https://github.com/Eazed-Yu/cpa-plugin-codex-sentinel/actions)

1. 选择对应平台的 `cpa-codex-sentinel_0.5.1_linux_amd64.zip` 或 `..._arm64.zip`。校验 `checksums.txt`，把 ZIP 根目录内的 **cpa-codex-sentinel.so** 解压到 CPA 的插件目录。不要放入认证目录，勿更名。
2. 合并配置，保留现有管理鉴权、插件和路由设置。示例：

```yaml
config-version: 8
plugins:
  enabled: true
  dir: /opt/cliproxy/plugins
  configs:
    cpa-codex-sentinel:
      enabled: true
```

3. 给 CPA 设置 `CODEX_SENTINEL_DIR=/var/lib/codex-sentinel`，保证运行账号可写，然后重启。插件加载与 SQLite 初始化失败时查 CPA 日志。使用与 CPA 同源的 CPAMC；如果没有保存管理密码，插件页会要求输入一次，不另存密钥。
4. 在「设置」核对目标模型和「模型支持音频」；在「检测」选中一个账号，先用「快速」方式。打开「记录」里的详情分别查看请求名、上游声明、指纹首选、有效样本、候选和理由。新建计划后须明确启用。

## 停用账号：养号或观察

停用后默认**养号**。Sentinel 不向该账号发送检测请求，包括全选、重试和定时任务。CPA 自身仍可能刷新 OAuth；养号不是宿主级断网。

1. 在设置选择隔离检测「仅手动」或「手动和计划」并保存。在手动检测列表对指定停用账号点「加入观察」。仅打开全局开关不会授权任何账号。
2. 可直接手动检测，或新建「仅停用账号」的指纹计划。原有计划默认只检测启用账号。开启通知后，同一计划连续三次指纹匹配会提醒人工复核。
3. 点「转为养号」撤销观察并取消该账号的在途检查；已发出的请求无法撤回。认证文件变更后需要重新加入观察。

隔离检测消耗真实额度，只检测上游能力，不代表业务路由正常；不修改认证文件、健康计票、优先级或账号开关。支持范围见[配置说明](docs/configuration.md)。

## 检测与动作

| 模式 | 行为 |
|---|---|
| `adaptive`（默认） | 白名单内先测音频；通过通常结束，异常或不适用则做指纹。累计通过 12 次初筛后强制复核；可关闭。需要确认或恢复时优先复核。 |
| `audio_only` | 随机生成单声道 WAV；区分正确、偏差、未听到、上游不支持、白名单外、请求错误和无法判定。 |
| `fingerprint_only` | 每轮 3 个数字挑战，快速 1 轮，自定义 1–12 轮。 |
| `full` | 音频与指纹均测，记录各自证据。身份冲突、取消、预算耗尽可提前中止。 |

### 手动问答匹配

在「检测 → 检测策略 → 问答匹配」填写问题，选「包含文本」「完全相同」或「自定义正则」，可忽略大小写。例如问题为「请只回复 OK」，正则 `^OK[.!]?$` 接受 OK、OK. 和 OK!。按去除首尾空白后的完整回答匹配；正则使用 Go RE2，默认搜索子串，不加斜杠。问题上限 2000 字符，规则上限 256 字符。无效或过于复杂的规则会在扣费前被拒绝；空回答、未完成、路由异常、文本超过 16 KiB 均不判命中或未命中。

填写名称可保存、覆盖、载入或删除当前浏览器的明文预设。保存时插件只校验规则，不调用模型。每个选中账号手动发起 1 次请求，沿用预算、并发和隔离限制；不支持计划、默认策略和任务重试，不改变健康、调权、连续确认或指纹趋势。

在「记录 → 查看问答」直接核对当次问题、匹配规则与原始回答。命中时显示首次匹配的片段，可定位高亮或复制；未命中时保留完整回答供对照。0.5.1 起，问题和规则按任务保存，完整且通过路由验证的回答按账号保存，随历史记录清理。取消、失败不保留回答。仅管理详情返回正文，不进入进度和列表。旧记录无法补回原文。问题会发给上游，插件数据库和备份中也可能包含明文，请勿填写敏感信息。

### 运行与判定

多账号检测默认同时处理 4 个账号。检测页可调整并发上限，也能看到每个账号的排队情况、音频初筛结果、指纹轮次、各样本收到的数字个数和候选排名。已完成的账号可直接打开详情。流式计数仅供观察，正式评分使用完整且通过路由核验的回答。

智能模式默认先做 1 次音频初筛，按需做 1 轮指纹（3 次请求）。全面模式做 1 次音频和 3 轮指纹（共 10 次请求）。每个账号每次检测最多额外补采 1 个无效样本，且须有剩余预算。旧计划保留原轮数。每轮单独保存排名，中断后已完成轮次可供诊断。重试自适应检测时，已进入指纹阶段的账号直接重做指纹。宿主内部重试另计。多轮第一候选不一致、样本无效、分数不足、模型库外、路由不符、限流、超时、配置变化均不推进健康确认。**相对概率仅描述参考库内候选的相对匹配度，不是模型真实身份或降智概率。** 算法、离线库与固定对照样本见 [指纹文档](docs/fingerprint.md)。

「设置 → 发现异常后」有三种方式：「只记录」（默认）、「通知我」、「自动处理」。「常见情况」可一键填好推荐组合，保存后才生效。手动操作默认不计入确认，需同时开启全局允许和本次参与。只有指定策略模型的有效证据可影响账号。自动调整另外需要显式启用、配置本机管理 API 环境变量、满足连续确认与保护阈值。详情见 [配置和安全边界](docs/configuration.md)。

不注册 Scheduler、不拦截业务、不改亲和性、不禁用或删除账号。仅通过原生认证文件 priority 与其他调度策略协作。低优先级是后备而非硬隔离；已存在会话由 CPA 管理。没有跨插件数据依赖。卸载前务必先执行「恢复全部」并核对冲突。

## 构建和验证

Linux、Go ≥ 1.26.6、Node.js ≥ 22 + pnpm（仅修改 `web/` 前端时）、make、cgo、Python 3（仅打包/宿主测试）、openssl（仅宿主测试）。发行包使用 Zig 0.14.1 的 glibc 交叉工具链。

```sh
make tools
make web-install && make web
export PATH="$HOME/.local/bin:$PATH"
go test ./... && go test -race ./... && go vet ./...
make dist VERSION=0.5.1
(cd dist && sha256sum -c checksums.txt)
python3 scripts/host-smoke.py /path/to/CLIProxyAPI dist/cpa-codex-sentinel.so
```

GitHub Actions 在主分支与 PR 检查代码和 Linux 发布包；推送 `vX.Y.Z` 标签会在验证完成后发布两份 ZIP 与校验和。不自动向官方插件商店提交。仓库名称为 `cpa-plugin-codex-sentinel`，插件 ID 为 `cpa-codex-sentinel`。

[体系结构](docs/architecture.md) · [ABI](docs/abi.md) · [决策](docs/decisions.md) · [告警](docs/notifications.md) · [管理协议](docs/ui-api.md) · [已知限制](docs/limitations.md) · [许可证与来源](docs/third-party.md)

# 配置与运行行为

设置与计划通过 CPAMC 修改，保存在私有 SQLite 中。保存设置立即生效；进行中的只读任务按原快照保留结果。并发、超时、启动选项和保留天数的变更不影响计票。参与调权的任务遇到策略或参考库变更仍标记 config_changed，不计票。除宿主插件开关和进程环境变量外，不必编辑 YAML。JSON 字段见 [管理协议](ui-api.md)。

## 检测

| 字段 | 默认值 | 说明 |
|---|---|---|
| test.mode | adaptive | audio_only、fingerprint_only、adaptive、full |
| test.model / test.audio_model | gpt-6.3-astra | 指纹与音频模型可不同。模型名称应与 CPA 实际可用名称一致。默认值仅为可编辑的起点。 |
| test.audio_count | 1 | 1–10 次随机蜂鸣，明确不支持时停止重复。 |
| test.rounds | 1 | 1–12 轮，每轮恰好 3 个挑战。多轮按轮独立评分；仅首位一致时才可能形成有效确认。 |
| audio_models | [gpt-6.3-astra] | 期望具备音频能力的精确模型名。空列表表示没有音频基线；不在表内时不发音频请求。 |
| aliases | {} | 请求模型名称到参考库 ID 的映射。例如私有别名映射到实际发布版本；不改写宿主请求。 |
| period | 12 | 连续音频初筛正常后第 N 次做指纹复核；0 关闭。不是巡检间隔。可疑、降级、恢复或接管中账号会额外复核。 |
| online | false | 每日检查官方参考库；可在「设置 → 高级设置」手动更新。离线顺序：可用缓存、用户文件对、内嵌。 |

音频仅用于能力筛查。正确、偏差、未听到、不支持、白名单外、请求失败、无法判定分别对应 correct、partial、unheard、unsupported、not_expected、error、unknown。样本保留长短音答案或数字摘要，避免保存上游任意文本。实际返回模型只来自上游 response.completed；字段缺失留空，绝不使用请求名冒充返回值。

## 运行控制

| 字段 | 默认 | 含义 |
|---|---|---|
| concurrency | 4 | 手动和计划任务共享 1–32 个并发账号名额。同一账号内按顺序执行初筛和指纹采样。在检测页可直接修改并发上限，已有配置保留原值。 |
| timeout | 120 | 每个模型请求的总超时秒数，1–900。指纹另有下述进度保护，先到的时限生效。 |
| budget | 0 | 全部任务共享的 UTC 日模型调用上限；0 不限。开始前按账号预留基本请求数，初筛通过时释放剩余额度。其他账号暂占额度时排队等候，实际剩余不足时才跳过。每个账号每次检测最多额外补采 1 个数字不足的样本。仅实际发起的请求持久扣减。CPA 内部重试不单独可见。 |
| isolation | off | off 关闭；manual 仅手动（含手动重试）；all 手动和计划。还须逐账号加入观察。旧 skip_disabled 仅为兼容，false 不授权。 |
| skip_cooling | true | 跳过原生不可用、冷却账号。隔离检测始终跳过冷却。 |
| on_start | false | 启动后执行一次已启用计划。未建立或未启用计划时不发请求。 |
| retention | 90 | 保留 1–3650 天检测记录，每小时清除过期任务和样本。操作审计、所有权与当前健康不随历史清理而删除。 |

**指纹进度保护**：指纹请求设置 `max_output_tokens=2048`，Astra 使用 low 推理强度。自请求开始 30 秒内须出现首个有效数字，之后连续 15 秒未刷新有效数字个数的最高值即停止（`fingerprint_stalled`）。心跳、推理事件和无关文本不能续期。首次达到目标后最多再等 30 秒接收完成事件。仍未结束时保留已收集的目标长度数字，继续解析和排序，并以 `stream_error=fingerprint_overrun` 标记上游终止异常。指纹正文上限为 16 KiB，整个事件流上限为 4 MiB。

接收中显示实际解析个数，可能超过目标；正常完成或达到目标后仅缺少终止事件时，评分都只取目标长度内的数字。中断保留末次事件、收包进度和数字计数，手动取消不保存回答正文。未完成、未通过路由核对的样本不评分，不计票。

**隔离检测**：仅限已停用、文件和运行时身份一致、具有未过期且账号声明匹配的 Codex OAuth 访问令牌。通过宿主 HTTP 通道请求固定的 Codex Responses 上游，使用全局代理策略，不复用业务路由、模型改写或原生重试。自定义文件代理、上游地址或请求头不支持，直接拒绝。不会主动刷新或保存令牌。429 按 Retry-After 退避，缺省一小时。共享正常并发、超时和日预算；智能模式在音频初筛后也进行指纹复核。结果单独标记，不参与健康、调权、恢复或批量保护。

停用账号默认养号。每次观察授权绑定文件身份和修改时间，重写文件（含宿主刷新）后失效；转为养号会取消该账号的检测，旧任务不能跨观察期重试。已发送的请求无法撤回。开启通知后，隔离计划发现明确异常发送 isolated_anomaly；同一账号同一计划连续 3 次指纹匹配发送 isolated_recovered，仅供人工判断，不自动开启。手动检查和手动重试不累计。养号只控制 Sentinel，不干预宿主 OAuth 刷新或外部工具。

**计划**：name 为计划名，enabled 为开关。`check_new_accounts` 开启后，保存计划时先记录当前符合范围的账号，之后发现新账号且符合 scope、include/exclude、subscription 和隔离条件时立即执行一次该计划。scope 为 enabled（缺省，仅启用）、disabled（仅停用且观察中）或 all（两者），计划内停用账号还需全局 isolation=all。include/exclude 为账号稳定 ID 列表，包含为空选全，排除优先；subscription 精确过滤，空值不限。每个计划有独立的 test。interval 正常间隔默认 120 分钟；retest 对 suspect、degraded、recovering 默认 60 分钟。daily 指定 HH:MM 时替代正常间隔，zone 为 IANA 时区，默认 UTC。jitter 默认 10%，在到期时间后随机延后 0–10% 的等待间隔，不提前触发。missed=skip 跳过迟到超过 60 秒的执行；once 补一轮，不追赶全部积压。next、last_success 由后台维护。立即执行即使在未启用计划上也会记入计划策略。运行中先取消再编辑。已有运行计划或重复账号不会并行启动。重启后中断任务保留为 interrupted；从持久计划恢复，避免无条件重发。

## 策略与保护

| 字段 | 默认 | 含义 |
|---|---|---|
| action | record | record 只记录；alert 记录并通知；auto 允许降权和恢复。 |
| policy_model | gpt-6.3-astra | 只有此目标模型的有效证据可投票。检查其他模型只保留结果。 |
| priority | -100 | 异常目标；当前值已等于或低于目标时不写。与 plugins.configs 下的加载顺序 priority 无关。 |
| threshold / min_samples | 0.8 / 3 | 参考库首位最低相对概率、最少有效回答数。全部计划轮次须各有三个有效样本，缺失轮次只保留诊断结果。 |
| bad_count / good_count | 2 / 2 | 连续独立任务异常确认次数和恢复次数。 |
| gap | 5 | 两次确认的最小时间间隔（分钟）。 |
| allow_audio / allow_version | false / false | 分别允许独立音频证据、明确日期版本漂移用于策略。默认独立音频通过也不会自动恢复。 |
| allow_manual | false | 开启后手动检测仍须逐次勾选参与；重试仅记录。 |
| max_percent | 50 | 最多自动降权百分比，向下取整；单账号默认不会被降权。 |
| exclude | [] | 这些账号不做自动写入。与计划排除不同，不阻止检测。 |
| paused | false | 暂停自动写入，不暂停计划、只读检测或人工恢复。 |
| webhook / bark / telegram | false | 逐通道启用。测试消息不影响正常去重。 |
| cooldown | 60 | 同账号、事件、通道成功发送后的冷却分钟。失败持久重试。 |

账号状态 unknown / healthy / suspect / degraded / recovering，与最后结果和最后有效结论分别保存。模型级 screened（仅音频通过）、matched（指纹匹配）、version_drift、family_mismatch、model_mismatch、audio_unsupported、audio_mismatch、inconclusive、unknown_model、routing_mismatch、error 都是**检测结论**，不是路由指令。跨族与同族区分依据模型名归一化，含歧义的别名需由用户映射。日期请求得到未注明日期的预测不能证明版本。无效检测不会推进或清空异常/恢复确认计数。

路由状态 unmanaged / demoted / recovery_pending / restored / manual_override / conflict 独立维护。写前记录原值、原字段是否存在、文件身份摘要和目标值；写入只提交 name 与 priority。人工覆盖后不再自动改回，释放接管不会恢复原值。「恢复全部」同时开启 paused；处理完冲突后需手动解除暂停。待核对意图每五分钟和重启时复查，不自动重放。**同批至少 2 个异常且占可投票账号的一半及以上**，或库摘要发生变化，进入保护暂停；核对证据后方可从概览确认。保护与 paused 是两个独立开关。

## 仅进程环境可配置的部署信息

- CODEX_SENTINEL_DIR：数据目录，缺省为 CPA 工作目录下 .codex-sentinel。只允许该服务用户访问。
- CODEX_SENTINEL_MANAGEMENT_URL：仅本机回环 IP 的 CPA 地址，如 http://127.0.0.1:8317，不含 /v8/management；CODEX_SENTINEL_MANAGEMENT_KEY：相应的明文管理密钥。仅自动调整与恢复需要。不跟随重定向，不保存于数据库或页面配置。
- CODEX_SENTINEL_WEBHOOK：完整 URL；CODEX_SENTINEL_BARK：完整推送地址或设备密钥；CODEX_SENTINEL_TELEGRAM_TOKEN 和 CODEX_SENTINEL_TELEGRAM_CHAT：机器人及目标会话。详见 [告警](notifications.md)。不要把这些值写到仓库或检测配置。修改环境变量须重启 CPA。

# 模型指纹检测（Dubias / lmfpd 兼容）

`internal/fingerprint` 是 Dubias 数字指纹检测的本地 Go 实现，用于对缓存回答打分、生成多语言挑战、在线更新参考库并离线回退。算法与参考库格式对齐上游 [`Ikaleio/dubias`](https://github.com/Ikaleio/dubias)（MIT）的 `lmfpd-sdk`；本包不访问模型 API、不发送检测请求，也不记录更新日志，这些由主程序负责。

## 公共接口

```go
func Open(dir string) (*Store, error)
func (s *Store) Current() *Bank
func (s *Store) Update(ctx context.Context) error

func (b *Bank) Version() string
func (b *Bank) Models() []string
func (b *Bank) Rank(samples []Sample) ([]Candidate, error)

func Generate() []Probe
func Parse(probe Probe, text string) (Sample, bool)
```

- `Open(dir)`：打开数据目录对应的 `Store`。按以下顺序选取参考库：运行时缓存 `<dir>/fingerprint.bin`，离线文件对 `<dir>/unified_bank.json` + `<dir>/shared_detector.bin`，最后是内嵌参考库。前两者缺失或损坏时自动回退到内嵌库。`dir` 为空时只用内嵌库，`Update` 会返回错误。
- `Current()`：返回当前参考库；未打开的 `Store` 或 nil 接收者返回 `nil`。更新成功前，调用方一直看到旧库；旧 `Bank` 不可变，可在并发任务中安全持有。
- `Update(ctx)`：从上游下载并原子切换参考库，失败时保留当前库；不写日志，调用方负责记录尝试结果。
- `Version()`：参考库的 `built_at` 时间戳（与 `lmfpd-sdk` 的 `Detector.builtAt` 一致）。参考库更新后该值变化，主程序可用它作为历史快照版本。
- `Models()`：按参考库顺序返回全部模型 ID 的副本。别名归一化、日期版本识别和展示名由主程序处理。
- `Rank(samples)`：对一轮的 1–3 条有效样本打分，返回参考库全部模型，按 `Score` 降序（同分保持参考库顺序）。
- `Generate()` / `Parse`：生成一轮挑战并解析回答。

`Candidate` 的 JSON 字段为小写：

```json
{"model":"claude-haiku-4.5","score":6.473371632124447,"probability":0.9999999992703708}
```

## 挑战与有效样本

- `Generate()` 每次返回 `ProbesPerRound = 3` 个 `Probe`，对应 Dubias 的一轮分析。三个 `ExpectedCount` 互不相同，从 `292..332` 中均匀抽取；语言独立随机选取，覆盖上游全部 11 种模板（`zh`、`en`、`ja`、`ko`、`fr`、`ru`、`de`、`es`、`pt`、`it`、`vi`）。`Prompt` 按上游 `generateChallenges` 的模板拼接。
- `Probe` 暴露 `Language`、`Prompt` 和 `ExpectedCount`。调用方发送 `Prompt` 即可；`Parse` 使用 `ExpectedCount` 判断有效样本。
- `Parse(probe, text)` 取回答中最长的 `1..355` 连续数字段，只保留前 `ExpectedCount` 个。有效条件是保留后的数字个数不少于 `max(80, ceil(ExpectedCount * 0.55))`；少于该下界返回 `false`。成功时返回的 `Sample` 只含前 `ExpectedCount` 个数字，与上游非严格模式一致。
- `Rank` 接受 1–3 个 `Sample`（一轮）。样本数为 0 或大于 3、或 `ExpectedCount <= 0` 时返回 `ErrInvalidSamples`。多轮检测应由调用方每轮调用 `Rank`，再在外部比较各轮结果；本包不定义跨轮平均或投票算法。

## 分数、概率与标定限制

- `Score` 是参考库排序器的原始分数，越高越靠前，可以为负；不是 0–1 概率。
- `Probability` 只在以下条件全部满足时才是 `[0,1]` 的闭集标定概率：
  1. 本次 `Rank` 恰好有 3 条有效样本；
  2. 相邻数字变化特征通过 `model_like` 序列门控；
  3. 检测器携带 `shared-confidence-v2` / `ranking-temperature` 标定头，且其 `base_sha256`、`reference_sha256` 与 `model_ids` 绑定与当前检测器一致。
  满足时按 `softmax(tau * score)` 在参考库全部模型上归一化，全部候选概率之和为 1。
- 其余情况 `Probability` 一律为 `0`，表示**不可用（未标定）**，不能当作 0% 概率：包括 1–2 条有效样本的部分排名、检测器标定头缺失或不匹配、`not_model` 和 `unscorable`。
- `Rank` 在 `not_model`（序列不像语言模型回答）或 `unscorable`（有效样本不足）时返回空切片和 nil 错误；调用方应把空结果视为无排名。
- 概率是**参考库封闭集合内的相对概率**，不是模型身份证明，也不代表降智概率或样本通过率；库外模型不参与归一化。判定门槛由主程序结合有效样本数自行应用。

## 参考库格式、回退与在线更新

内嵌固定参考库位于 `data/`：

- `data/shared_detector.bin`、`data/models.json`：上游 revision `a948d008d14359abe101cb0945b7f27c524a62ba`，`built_at` 为 `2026-12-18T17:45:14.810Z`，共 84 个模型。
- `data/LICENSE`：Dubias 的 MIT 许可全文，同时通过 `fingerprint.License` 内嵌，离线构建也可展示归属。
- `data/templates.json`：上游 11 语言挑战模板（MIT）。

运行时缓存 `fingerprint.bin` 采用 `lmfpd-sdk` 的 `data.bin` 布局：小端 `uint32` 的 bundle JSON 长度、bundle JSON、`shared_detector.bin` 原始字节。离线目录则直接读取 `unified_bank.json` 和 `shared_detector.bin`。加载时会校验检测器 schema、`built_at`、模型顺序和 `response_count` 与检测器一致；缓存文件的 `files.shared_detector.bin.sha256` 也会校验。

`Update(ctx)` 的行为：

1. 依次尝试 `DefaultDataURLs`：`https://lm.ikale.io/data/`，然后是 `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/`。
2. 下载 `bundle.json`（超时 10 秒），要求 `schema=lmfpd-data-v1`、`detector_schema=shared-detector-v2`，并列出 `shared_detector.bin`。
3. 若远端检测器 `sha256` 与当前库相同，视为已是最新，返回 `nil`，不下载分块。
4. 否则下载 `chunks/<part>`（每块超时 120 秒，单块上限 128 MiB），拼接后用 `github.com/klauspost/compress/zstd` 解压（内存上限 256 MiB），校验解压结果 `sha256` 和参考库一致性。
5. 校验全部通过后，以 `0600` 权限写临时文件并 `rename` 原子替换 `<dir>/fingerprint.bin`，再原子切换 `Current()`。
6. 任一来源失败会尝试下一个；全部失败返回包含各来源原因的错误，当前库与旧缓存保持不变。写入失败也视为更新失败。

`Open` 不会触发网络，也没有后台刷新 goroutine；是否以及何时更新由主程序决定。并发调用 `Update` 会串行执行，`Rank` 可并发调用，内部分块重排缓存使用原子指针。

## 许可证与依赖

- Dubias 评分核心、挑战模板和参考库数据：MIT，版权见 `data/LICENSE`；评分核心 Go 文件保留上游来源声明。
- `github.com/klauspost/compress v1.18.4`：BSD-3-Clause，仅用于 zstd 分块解压；已记录在 `go.mod` / `go.sum`，许可全文也保存在 `data/LICENSE.klauspost`（内嵌为 `fingerprint.CompressLicense`）。MIT 项目可再分发该依赖。
- 未引入 Node.js、Python 或官方 SDK 常驻进程，也没有其他新增依赖。内嵌参考库会让二进制增加约 12.5 MB。

## 测试与验证

```sh
go test -race ./internal/fingerprint
```

- `TestFixedReferenceCompatibility`：使用上游非严格模式一致性样本 `testdata/analyze.json`（12 个用例）对照固定内嵌参考库，核对 `decision`、有效样本数、首位模型、家族、序列统计、全部候选顺序、分数和概率（容差 `1e-9`）。样本来自上游，不是本实现生成的期望值。
- `TestRankPublicAPI`：验证降序、标定概率和为 1、部分排名概率为 0、非法样本数报错。
- `TestParseAndGenerate`：验证每轮 3 个互异计数、11 语言模板、最小有效数字下界和截断。
- `TestOpenFallbacks`：验证内嵌库、损坏缓存回退、离线文件对、无效目录和 `License` 内嵌。
- `TestUpdateReplacesBankAndPersists` / `TestUpdateFailureKeepsCurrentBank`：用本地 HTTP 服务模拟 bundle、zstd 分块、校验失败和来源回退，验证原子持久化、重开加载以及失败保留旧库；测试不访问网络。
- `TestConcurrentRank`：并发打分结果一致。

开发时另用真实上游源验证过在线更新（2026-12-27 构建，90 个模型）和更新后打分；`npm lmfpd-sdk@0.4.0` 对同一固定离线库的首位分数与概率与一致性样本一致。自动化测试不依赖这些网络检查。

### 独立复验 TypeScript SDK

开发测试可使用 Node 22+，生产插件不需要 Node。用解包的原始 npm 包对同一组样本执行离线对照，脚本不调用模型。实测 12 组、840 条候选，顺序一致，分数或概率最大绝对差约 8.88e-16。

```sh
tmp=$(mktemp -d)
(cd "$tmp" && npm pack lmfpd-sdk@0.4.0 && tar -xf lmfpd-sdk-0.4.0.tgz)
node scripts/check-dubias.mjs "$tmp/package"
```

### 手工更新内嵌库

从上游 Dubias 仓库取固定 revision 的 `data/shared_detector.bin`、`data/LICENSE`、`sdk/go/templates.json`，并用 `unified_bank.json` 的 `built_at`、`models[].{id,display_name,family,family_name,response_count}` 生成 `data/models.json`，再把 `sdk/conformance/analyze.json` 中非严格用例转换为 `testdata/analyze.json`，最后更新测试里的 `embeddedVersion` 和 `embeddedModels` 并运行 `go test -race ./internal/fingerprint`。

# Third-party materials / 第三方依赖

Codex Sentinel 自有代码采用 MIT。下列许可各自有效，不能把第三方代码单独改标为 MIT。静态页面无远程脚本。依赖由 go.mod 和 go.sum 固定。单文件发布包中内嵌许可，在管理页面设置底部可查看。

| 项目 | 用途 | 许可证 |
|---|---|---|
| CLIProxyAPI v8.1.40 | 官方 C ABI 示例及 RPC 定义参考 | MIT |
| Cli-Proxy-API-Management-Center | 页面主题、存储兼容 | MIT |
| cpa-plugin-codex-candy-eval | Go 评分移植、固定测试样本与离线库来源，音频与流式请求参考 | MIT |
| Magpie Fingerprint、Codex Quota Scheduler | 版本处理与生命周期设计参考 | MIT |
| [Dubias](https://github.com/Ikaleio/dubias) / lmfpd-sdk 0.4.0 | 数字挑战模板、Go 评分核心及参考数据，见 [算法文档](fingerprint.md) | MIT，保留原许可 |
| github.com/mattn/go-sqlite3 v1.14.32 | cgo SQLite 驱动 | MIT；SQLite 本体 public domain |
| github.com/klauspost/compress v1.18.4 | zstd 解码 | BSD-3-Clause 等，保留上游完整许可 |
| Go 运行时及标准库 | 编译及运行 | BSD-3-Clause；时区数据源自 IANA |
| Zig 0.14.1 | 只在构建机作交叉编译工具；未在发布包内分发编译器 | MIT 及随附工具链各自许可 |
| React 19 / Radix UI / Tailwind CSS / Lucide / Sonner / shadcn/ui | 管理台前端（`web/` 构建期打包为内联单文件 `internal/sentinel/index.html`，无外部请求） | MIT / ISC，见 `internal/sentinel/licenses/Frontend.txt` |

`internal/sentinel/digits.pcm` 仅包含离线合成的英语数字 zero 至 nine，逐段归一化响度并补静音至 1 秒（16 kHz、单声道、16 位小端 PCM）。使用 FFmpeg 6.1.1 的 `flite` 滤镜与 [CMU Flite](https://github.com/festvox/flite) 2.2 的 `slt` 语音生成。需要更新素材时可在仓库根目录执行 `node scripts/make-audio.mjs`。常规构建和运行不调用或分发 FFmpeg、Flite 引擎及语音模型。

全文：`internal/sentinel/licenses/`、`internal/fingerprint/data/LICENSE*` 和根目录 LICENSE。新版本替换参考数据前须重新核对许可和来源。

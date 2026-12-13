# Voice Novel 交接文档

> 更新于 2026-12-13。当前发布版 **1.2.0**（`release/Voice-Novel-Setup-1.2.0.exe`），已完成本轮「更多接入方式与本地部署」收尾、缺陷修复、自动化测试与打包。
> 本文取代 2026-12-13 上午的 1.1 版；1.1 版里“入口文件缺失”“settings.css 缺失”“WAV 输入有 bug”等说法均已不成立。

## 1. 现状

| 项目 | 状态 |
|---|---|
| 已发布安装包 | 1.0.0、1.1.0、**1.2.0**（`release/Voice-Novel-Setup-1.2.0.exe`，含本轮接入层与模型列表功能） |
| `package.json` 版本 | `1.2.0` |
| `npm run check` | **通过**（0 错误） |
| `npm test` | **通过**，6 个文件 37 项全部通过（含新增 `tests/modes.test.ts` 8 项 1.2.0 专项测试） |
| 真实窗口验证 | 1.2.0 新增接入方式与模型列表界面尚未做桌面窗口实测 |
| git | 根目录不是 git 仓库（`.gitignore` 已补充 `*.lnk`，尚未 `git init`） |

## 2. 本轮已完成的代码

| 文件 | 改动 |
|---|---|
| `src/shared/types.ts` | `Mode` 扩为 `openai / anthropic / gemini / ollama / gptsovits / custom`；`Provider` 新增 `rawRate`、`encoding`、`refText`、`refLang`、`textLang`；新增 `CatalogItem`、`CatalogRequest` 和 `Desktop.models()` |
| `src/shared/schemas.ts` | `MODE` 枚举与新字段校验（`rawRate` 8000–192000 整数，`encoding` json/form，三项本地参数字符串） |
| `src/shared/providers.ts` | 重写。导出 `modes`、`defaults`、`presetFor`、`newProvider(kind, mode)`、`withMode(p, mode)`、`supportsKind`、`providerConfig`、`validateProvider`、`modelsEndpoint`、`canListModels`、`modeName`，以及 `anthropicVersion`、`anthropicModel`、`geminiAudioRate`、`Shape`、`RawAudio`、`Resolved` |
| `src/main/providers/index.ts` | 重写。`readBytes` 给出按状态码的提示且不回显远端错误体；新增 Anthropic / Gemini / Ollama 响应解析；`request` 支持表单编码；`speak` 改为返回 `Speech { audio, raw? }`；新增 `listModels` |
| `src/main/audio/synthesize.ts` | 缓存指纹加入 `encoding`、`rawRate`、`textLang`、`refLang`、`refText`；`transcode` / `normalize` 接受 `raw`，有 `raw` 时用 `-f s16le -ar <rate> -ac <channels>` 代替容器白名单 |
| `src/main/audio/queue.ts`、`src/main/studio.ts` | 改用 `speech.audio` / `speech.raw`；`Studio` 新增 `models(request)` |
| `src/main/index.ts` | 新增 `studio:models` IPC 处理器 |
| `src/preload/index.ts` | 暴露 `models` |
| `tests/providers.test.ts` | 3 处断言改为新的 `speak` 返回结构 |
| `src/renderer/src/settings/SettingsFields.tsx` | 重写（见第 3 节） |

### 接入层行为速查（读代码整理）

| 方式 | 用途 | 地址 | 鉴权头 | 响应解析 |
|---|---|---|---|---|
| `openai` | LLM / TTS | 自动追加 `/chat/completions` 或 `/audio/speech` | `Authorization: Bearer $key` | LLM 取 `choices[0].message.content`（`finish_reason=length` 报截断，`content=null` 报拒绝）；TTS 为二进制 |
| `anthropic` | 仅 LLM | 自动追加 `/v1/messages` | `x-api-key`、`anthropic-version: 2026-10-21` | 拼接 `content[]` 中 `type=text` 的块；`stop_reason` 为 `max_tokens` / `model_context_window_exceeded` 报截断，`refusal` 报拒绝 |
| `gemini` | LLM / TTS | 追加 `/models/{模型}:generateContent`；已填完整地址时保留；清空查询串和哈希 | `x-goog-api-key` | 文本取 `parts[].text`（跳过 `thought`）；`promptFeedback.blockReason` 报拒绝，非 `STOP` 的 `finishReason` 报错（只回显 `^[A-Z_]{1,40}$` 形式的枚举）；TTS 取 `inlineData.data`，按 `mimeType` 的 `rate` / `channels` 解释原始 PCM，缺失时退回 24 kHz 单声道 |
| `ollama` | 仅 LLM | 自动追加 `/api/chat` | 无 | `message.content`（请求体 `stream:false`） |
| `gptsovits` | 仅 TTS | 自动追加 `/tts` | 无 | 二进制。请求体：`text`、`text_lang`（默认 zh）、`ref_audio_path=$voice`、`prompt_lang`（默认 zh）、`prompt_text`、`media_type=wav`、`speed_factor=$speed`、`streaming_mode=false`。不需要模型 ID |
| `custom` | LLM / TTS | 原样使用，不追加路径 | 模板 | 沿用原有 text / field / binary / base64 / url；新增表单编码与 `rawRate` |

- **模型列表**（`listModels`）：`openai` → `/models` 读 `data[].id`；`anthropic` → `/v1/models` 读 `data[].id`，按 `limit=100` + `after_id` 翻页；`gemini` → `{基础}/models`，去掉 `models/` 前缀，只保留 `supportedGenerationMethods` 含 `generateContent` 的条目，按 `pageSize=100` + `pageToken` 翻页；`ollama` → `/api/tags` 读 `models[].name`。上限 500 条、最多 10 页、按 ID 排序。`custom` 与 `gptsovits` 不支持。
- **切换方式**（`withMode`）：套用新方式的默认地址、模型、请求头、请求体、响应类型和路径；名称、密钥状态、标签库保留；非自定义方式强制 `tagMode='inline'` 并清掉 `encoding` / `rawRate`。
- **音色列表**：未做。没有已核实的通用音色列表接口，Voice ID 需手动填写。

## 3. 已收尾的 1.2.0 事项与后续可选待办

以下原交接清单项均已完成：
- `SettingsPanel.tsx` 已接入 `catalog`、`loadingModels`、`onFetchModels`，切换配置/接入方式/地址时清空模型列表；修复列表副标题与 GPT-SoVITS 测试提示文案。
- `SettingsFields.tsx` 已移除未使用的 `presetFor`，修复 GPT-SoVITS 下超时输入框被隐藏的问题，并更新音色页 TTS 下拉副标题。
- `settings.css` 已补充 `.vn-s-hint`、`.vn-s-model-row`、`.vn-s-triple`（含移动端断点）。
- `Studio.models()` 改为仅走 `modelsEndpoint` 校验，允许 Gemini / Ollama 默认空 `model` 时直接拉取模型列表。
- `withMode` 切换方式时清理 `refText` / `refLang` / `textLang`；修复 `normalize()` 漏传 `raw` 给 `transcode()` 及自定义 `base64` 漏传 `raw: config.raw` 的两处隐患。
- 新增 `tests/modes.test.ts`（8 项测试），覆盖 Anthropic / Gemini / Ollama / GPT-SoVITS、Gemini & 自定义原始 PCM 经真实 FFmpeg 归一化、表单编码、模型列表翻页与空模型 ID 回归、缓存指纹失效。
- `README.md` 已转正并更新验证范围，`.gitignore` 已忽略 `*.lnk`，`package.json` 已升至 `1.2.0` 并重新打包 `release/Voice-Novel-Setup-1.2.0.exe`。

### 后续可选待办
- **开源准备**：视需要添加 `LICENSE`（需您选定许可证）、`CONTRIBUTING.md`、`.github` 模板，并执行 `git init` 与首次提交。
- **真实服务与窗口实测**：用真实 LLM/TTS 或本地 Ollama / GPT-SoVITS 服务走一遍设置页「获取模型列表」「测试连接」「试听」与配音流程，并将结果补进 `README.md` 的验证范围说明。

## 4. API 事实的来源

- **已核对**：上表各接口的路径、请求头、请求体和响应结构，依据各服务官方 SDK 源码阅读整理（当时放在临时目录 `/tmp/vn-api-docs`，可能已被清理）。Anthropic 版本头取值 `2026-10-21` 和默认模型 `claude-sonnet-4-6` 来自 SDK 源码，不是文档。
- **未核对，不要写死**：Gemini 完整音色名列表（只见过 Kore、Puck、Enceladus、Liam、Jane）；vLLM / LM Studio 的地址写法；CosyVoice 的采样率；F5-TTS / Fish Speech 的 HTTP 接口。
- **没有任何真实服务被调用过**，全部工作只用本地模拟接口和类型检查。

## 5. 打包前提（这台机器上踩过）

- electron-builder 按地址查找本机 Electron 缓存。本机缓存是按镜像目录 `npmmirror.com/mirrors/electron/v45.7.0` 存的，默认按 GitHub 地址找不到，会停在 `packaging`。必须设置：

  ```bash
  ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/' \
  ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/' \
  npm run dist
  ```

- 中途强杀构建会在 `%TEMP%` 留下 `eb-dl-*.lock.lock`，后续构建会干等 10 分钟且无网络活动。确认没有构建进程后删除该目录。
- `release/win-unpacked` 里有旧版程序在运行时，打包会因文件占用失败。2026-12-13 经用户同意结束了 4 个 1.0 进程。

## 6. 验证范围

- **1.1 及之前（已验证，结论仍有效）**：本地模拟 LLM/TTS + 真实 FFmpeg 的自动化验证覆盖分章分句、角色标注、模板转义、音频归一化与导出、多角色端到端、标签全流程；真实窗口验证覆盖保存带标签库的 TTS/LLM/音色、绑定角色音色、整章标注后的标签显示、单句重新标注。
- **1.1 未验证**：未连接任何真实 LLM/TTS；改台词后标注失效的界面提示、批量配音时自动补标并合成只在 `Studio` 层由自动化测试覆盖，未在窗口里走通；1.1 安装包未做安装/卸载实测，只核对了产物内容与版本。
- **本轮（1.2.0）未验证**：新接入方式、表单编码、原始 PCM、模型列表均只有代码，没有测试、没有窗口验证、没有安装包。

## 7. 工作约束（用户明确要求）

- 数据全部保存在本机；API Key 用 Electron `safeStorage` 加密，不写入日志或导出文件。
- 只在用户主动操作（「测试连接」「试听」「LLM 标注」「批量配音」等）时请求其配置的服务。
- 交付验证只能用本地模拟 LLM/TTS，不得把书稿或真实密钥发往外部服务。
- 结束用户进程、覆盖用户文件前必须得到明确授权。
- 回复使用简体中文。

## 8. 1.1 遗留待办

- 用真实服务做一次接入验证，并把结果补进 README 的“验证范围说明”。
- 视需要 `git init` 并提交。

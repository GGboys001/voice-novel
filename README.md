# Voice Novel · 多角色有声书制作工作台

Voice Novel 是一款面向 Windows 桌面的本地多角色有声书制作工具，支持将小说文本导入、通过自定义 LLM 自动标注旁白与角色说话人、人工逐句校对、为角色绑定独立 TTS 音色、按每个 TTS 绑定的语音标签库自动标注语气/情绪/副语言、试听与断点续传式批量配音，并调用随应用内置的 FFmpeg 导出整书或分章 MP3/WAV 音频。

- **纯本机存储**：作品、章节、角色、音色与音频缓存均保存在本机（SQLite + 本地缓存目录）；API Key 使用 Windows DPAPI（Electron `safeStorage`）加密保存，不写入日志或导出文件。
- **按需请求**：仅在您主动点击「测试连接」「试听」「LLM 标注」「批量配音」时才会请求您配置的服务。
- **增量缓存与局部重做**：每句音频按「朗读文本 + 语音标签 + 模型/接口配置 + 音色 ID + 语速」计算指纹。修改一句台词、更换某个角色的音色或调整标签库时，只会重做受影响的片段，未改动片段自动复用。
- **开箱即用**：内置 FFmpeg，无需用户单独安装 Python、Node.js 或 FFmpeg。首次启动时自动载入原创示例作品《潮汐邮局》（不会自动调用任何外部接口）。

---

## 快速使用流程

1. **配置模型与音色**：点击右上角「模型与音色设置」，分别添加至少一个 **语言模型（LLM）** 与一个 **语音合成（TTS）** 配置，在「音色管理」中登记音色 ID 并点击「试听」确认可用。需要语音标签时，在对应的 TTS 配置里填写「语音标签库」（见下文）。
2. **导入小说**：点击「导入小说」，选择 UTF-8 / GB18030 编码的 TXT/MD 文件或直接粘贴正文，预览自动分章结果后创建作品。
3. **LLM 标注与人工校对**：点击「LLM 标注角色」自动识别旁白与对话说话人。无法确定的片段会标记为「待确认」。在中间栏可改派说话人、修改朗读文本、在光标处拆分或与下句合并；人工校对过的台词会自动锁定，重新分析时不会被覆盖。
4. **角色绑定音色**：在右侧角色栏为「旁白」及各角色绑定不同音色，支持合并同一人物的不同称呼（别名）。更换已有缓存音频的角色音色前，会提示受影响的片段数量。
5. **语音标签（可选）**：点击「语音标签」按当前章节或整书补标，也可在选中某句后点击「重新标注」。标注结果（语气、情绪、副语言和带标签的朗读稿）显示在台词下方，可在配音前逐句核对。
6. **批量配音与导出**：点击「批量配音」查看待确认数、缺失音色数与预计合成字数后开始任务（支持暂停、继续、停止与崩溃重启续做）。绑定了标签库但尚未标注的台词会在配音前自动补标。全部完成后点击「导出音频」，选择 MP3/WAV、句间停顿（毫秒）以及是否按章分别导出。

---

## API 配置模板示例

### 1. OpenAI 兼容预设（推荐）

适用于 OpenAI、DeepSeek、通义千问、硅基流动、OneAPI、Ollama / LM Studio / vLLM、CosyVoice/FishSpeech/GPT-SoVITS 的 OpenAI 兼容网关等。

- **LLM（语言模型）**
  - 接入方式：`OpenAI 兼容`
  - 接口地址（Base URL）：`https://api.openai.com/v1`（程序会自动追加 `/chat/completions`，也可直接填写完整地址）
  - 模型 ID：例如 `gpt-4o-mini` / `deepseek-chat`
  - API Key：填写您的密钥（本地无鉴权服务可留空）

- **TTS（语音合成）**
  - 接入方式：`OpenAI 兼容`
  - 接口地址（Base URL）：`https://api.openai.com/v1`（自动追加 `/audio/speech`）
  - 模型 ID：例如 `tts-1`
  - 测试用 Voice ID：例如 `alloy`

---

### 2. 自定义 HTTP JSON 模板

当接口不兼容 OpenAI 格式时，可切换为「自定义 HTTP JSON」。模板支持同步 HTTP POST、JSON 字段提取（点号路径，数组从 `0` 开始）与安全变量替换（仅替换 JSON 字符串值，不执行脚本）。

可用变量：
- 通用：`$model`（模型 ID）、`$key`（密钥，未填密钥时含 `$key` 的请求头会自动省略）
- LLM：`$system`（系统提示词）、`$prompt`（用户提示词）
- TTS：`$text`（朗读文本）、`$voice`（Voice ID）、`$speed`（语速数值，单独作为字符串 `"$speed"` 时会替换为 JSON 数字）
- TTS 语音标签：`$raw`（原文）、`$marked`（带方括号标签的文本）、`$tone` / `$emotion` / `$paralanguage`（各传一个不含方括号的标签名，未标注时为空字符串）

#### 示例 A：自定义 LLM 接口

- 完整请求 URL：`https://api.example.com/v1/chat`
- 请求头（JSON）：
  ```json
  {
    "Authorization": "Bearer $key"
  }
  ```
- 请求体（JSON）：
  ```json
  {
    "model": "$model",
    "messages": [
      { "role": "system", "content": "$system" },
      { "role": "user", "content": "$prompt" }
    ]
  }
  ```
- 文本提取路径：`choices.0.message.content`

#### 示例 B：自定义 TTS 接口（返回二进制音频）

- 完整请求 URL：`http://127.0.0.1:9880/tts`
- 请求头（JSON）：`{}`
- 请求体（JSON）：
  ```json
  {
    "text": "$text",
    "speaker": "$voice",
    "speed": "$speed"
  }
  ```
- 音频响应格式：`二进制音频`

#### 示例 C：自定义 TTS 接口（返回 JSON 中的 Base64 音频）

- 音频响应格式：`JSON 中的 Base64 音频`
- 音频提取路径：`data.audio`（对应响应 `{"data": {"audio": "UklGR..."}}`，支持自动去除 `data:audio/...;base64,` 前缀）

#### 示例 D：自定义 TTS 接口（返回 JSON 中的音频 URL）

- 音频响应格式：`JSON 中的音频 URL`
- 音频提取路径：`data.url`（对应响应 `{"data": {"url": "https://cdn.example.com/1.mp3"}}`；下载音频文件时不会转发原接口的鉴权请求头）

---

### 3. 更多接入方式与本地部署

除上面两种方式外，接入层还支持以下方式。每种方式只需填写服务地址、模型 ID 和 API Key，请求格式由程序按该方式预设；切换方式会重置地址、模型和请求模板，名称、密钥与标签库保留。

| 接入方式 | 用途 | 服务地址 | 模型 ID | 鉴权 |
|---|---|---|---|---|
| Anthropic | 仅 LLM | `https://api.anthropic.com`（自动追加 `/v1/messages`） | 例如 `claude-sonnet-4-6` | API Key，放在 `x-api-key` 请求头 |
| Google Gemini | LLM 与 TTS | `https://generativelanguage.googleapis.com/v1beta`（自动追加 `/models/模型:generateContent`） | 需自行填写，可点「获取模型列表」选择 | API Key，放在 `x-goog-api-key` 请求头 |
| Ollama（本地） | 仅 LLM | `http://127.0.0.1:11434`（自动追加 `/api/chat`） | 例如 `qwen2.5:7b`，可点「获取模型列表」选择 | 无 |
| GPT-SoVITS（本地） | 仅 TTS | `http://127.0.0.1:9880`（自动追加 `/tts`） | 不需要 | 无 |

- **Gemini 语音合成**：Voice ID 填写预置音色名；返回的 24 kHz 单声道 PCM 由程序按原始采样解释后交给内置 FFmpeg 归一化。模型 ID 和音色名请以您账号下「获取模型列表」的结果和服务商文档为准。
- **GPT-SoVITS**：用参考音频克隆音色。在「音色管理」登记音色时，Voice ID 填写**服务器上可访问的参考音频路径**；在 TTS 配置里可补充参考文本、参考语言和文本语言（留空按 `zh` 处理）。
- **获取模型列表**：OpenAI 兼容、Anthropic、Gemini、Ollama 四种方式可在模型 ID 旁点击按钮向服务查询可用模型，再从下拉中选择；自定义 HTTP 和 GPT-SoVITS 不支持，需手动填写。
- **自定义 HTTP 的两项补充**：
  - **请求体编码**：只接受表单参数的服务可改为 `application/x-www-form-urlencoded`，此时请求体各字段须为字符串、数字或布尔值。
  - **原始 PCM 采样率**：服务返回无文件头的 16 位单声道 PCM 时填写采样率（例如 `24000`）；带 WAV/MP3 文件头的音频留空自动识别。

---

## 语音标签库（按 TTS 绑定）

每个 TTS 配置可以单独绑定一份语音标签库，作用类似给 LLM 的技能说明：自由编写指导语，再按每行一个「[标签] 描述」列出该服务支持的标签。标签库只属于这一个 TTS，不同模型可以各用各的标签，互不影响。

```
依据前后文判断，克制使用。仅在确有需要时插入标签，普通叙述可不加。
[低声] 语气：贴近耳边，压低声音。
[惊喜] 情绪：遇到意料之外的好消息。
[叹气] 副语言：在无奈停顿处轻叹。
```

- **写法规则**：每行以 `[标签]` 开头并紧跟描述；标签名 1–80 字，不可重复，不能含方括号、控制符或首尾空格；其余行是给 LLM 的指导文字。留空表示不启用。
- **标注时机**：角色已绑定音色时，「LLM 标注」会顺带补标；先划分角色再绑定音色时，「批量配音」会在合成前自动补标；也可以点击「语音标签」按章或整书补标，或选中某句后点击「重新标注」。标注调用当前选中的 LLM，可能产生费用。
- **安全校验**：LLM 只能在原文里插入标签库中声明过的标签，不能增删或改动任何原文字符。不合格的结果会被拒绝并在该句显示错误，不会把不合格的文本发送给 TTS；单句重新标注失败时保留原有标注。
- **自动失效**：修改台词、更换角色、调整或清空标签库、改用没有标签库的 TTS 时，受影响台词的标注和音频会一并作废并在下次配音时重做。
- **传递方式**：在 TTS 配置的「标签传递方式」中选择。
  - **行内标签**：`$text` 直接传带标签的文本，适合在文本里识别标签的服务。
  - **独立字段**：`$text` 保留原文，在自定义请求体里用 `$tone`、`$emotion`、`$paralanguage` 单独映射标签名，适合用独立参数控制情绪的服务。

---

## 开发与打包命令

需要 Node.js 24+（使用内置 `node:sqlite`）：

```bash
npm install          # 安装依赖（含 Electron 与 Windows x64 FFmpeg）
npm run dev          # 启动开发模式
npm run check        # TypeScript 类型检查
npm test             # 运行单元测试与本地模拟接口端到端测试
npm run build        # 类型检查并构建生产产物到 out/
npm run dist         # 打包 Windows x64 NSIS 安装包到 release/
```

### 打包时的下载来源

electron-builder 打包时会按地址查找本机的 Electron 缓存，缓存未命中则从 GitHub 下载。访问 GitHub 发布包会停滞的机器上，请先让 `npm install` 和打包都使用同一个镜像来源，否则打包会停在 `packaging` 这一步：

```bash
# 安装依赖时
ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/' npm install

# 打包时（两个变量都要设置：前者用于 Electron，后者用于 NSIS 等辅助工具）
ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/' \
ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/' \
npm run dist
```

- 正在运行 `release/win-unpacked` 里的旧版程序时，打包会因文件被占用而失败，请先关闭。
- 中途强行结束打包会在临时目录留下下载锁（`%TEMP%\eb-dl-*.lock.lock`），导致后续打包长时间无响应；确认没有构建进程在运行后删除该目录即可。

---

## 验证范围说明

- **已通过自动化验证（本地模拟接口 + 真实 FFmpeg）**：
  - 中文/英文分章、UTF-8/GB18030 解码、旁白与对话引号拆分、长句安全切分。
  - LLM 角色标注、跨章别名映射、漏标/冲突标为「待确认」、人工校对锁定保护。
  - OpenAI 兼容与自定义 JSON 模板转义、敏感信息不回显、binary/base64/url 三种 TTS 响应解析。
  - 真实内置 FFmpeg 归一化（WAV/MP3/FLAC/OGG → 单声道 24 kHz WAV）与无命令行长度上限拼接导出（WAV/MP3）。
  - 本地模拟 LLM/TTS 端到端全流程：导入两章 → 标注与校对 → 绑定多角色音色 → 试听 → 模拟失败并重试 → 模拟崩溃重启续做 → 更换单个角色音色验证未改动片段缓存复用 → 导出 WAV/MP3 并校验顺序、时长与音频频率。
  - 语音标签全流程：非法标签库被拒绝、按 TTS 分组打标、行内与独立字段两种传递、换库/改文本/换无库 TTS 后的失效与重做、单句强制重标失败时保留旧稿且不向 TTS 发送不合格文本、重启后标注复用。
  - 多接入方式与本地部署：Anthropic / Gemini / Ollama / GPT-SoVITS 请求路径、鉴权头、响应解析与截断/拒绝错误处理；Gemini 与自定义 `rawRate` 原始 PCM 经真实 FFmpeg 归一化；自定义 HTTP 表单编码（`application/x-www-form-urlencoded`）；OpenAI / Anthropic / Gemini / Ollama 模型列表查询、翻页、过滤及空模型 ID 下的 `Studio.models()` 调用；切换接入方式后的专属参数清理与缓存指纹失效。
  - 打包后的 Windows x64 桌面程序可启动、内置 `resources/ffmpeg.exe` 可用、项目数据持久化后重新打开正常。
- **已通过真实窗口验证（本地模拟接口）**：设置页保存带标签库的 TTS、LLM 和音色，绑定角色音色，整章标注后台词行显示语气/情绪/副语言标签与朗读稿，单句重新标注。
- **未在交付环境中验证**：
  - 未连接外部真实商业 LLM/TTS 云服务或本机真实 Ollama / GPT-SoVITS 实例进行实测（交付过程不向外部发送书稿或使用真实密钥）。实际接入第三方或本地服务时，请先使用设置页的「获取模型列表」「测试连接」与「试听」功能核对地址与参数。
  - 真实 LLM 能否按标签库稳定产出可用标注，取决于模型能力与标签库写法；标签格式是否被您的 TTS 正确识别，需要用您自己的服务试听确认。
  - 1.2.0 新增接入方式与「获取模型列表」的桌面窗口交互尚未做人工/自动化窗口实测（已完成类型检查、生产构建、单元测试与本地模拟接口验证）。

<div align="center">
  <img src="./resources/icon.png" alt="Voice Novel Logo" width="96" />
  <h1>Voice Novel</h1>
  <p>面向 Windows 桌面的本地多角色有声书制作工作台</p>
  <p>
    <img src="https://img.shields.io/badge/version-1.3.0-5354d8" alt="Version 1.3.0" />
    <img src="https://img.shields.io/badge/platform-Windows%20x64-0078d4" alt="Windows x64" />
    <img src="https://img.shields.io/badge/Electron-45-47848f" alt="Electron 45" />
    <img src="https://img.shields.io/badge/React-19-149eca" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178c6" alt="TypeScript" />
  </p>
  <p>
    <strong>简体中文</strong> · <a href="./README.en.md">English</a>
  </p>
</div>

**Voice Novel** 将小说文本导入、LLM 自动角色拆分与语音标签标注、人工逐句校对、多角色独立音色绑定、断点续传式批量配音以及内置 FFmpeg 音频导出整合在一个开箱即用的桌面应用中。

---

## 界面预览

### 主工作台（浅色 / 深色模式）

| 浅色模式 | 深色模式 |
| :---: | :---: |
| ![Voice Novel 浅色工作台](./docs/screenshots/workspace-light.png) | ![Voice Novel 深色工作台](./docs/screenshots/workspace-dark.png) |

### 模型与音色设置

![Voice Novel 模型与音色设置](./docs/screenshots/settings.png)

---

## 核心特性

- **多角色自动拆分与校对**：支持 UTF-8 / GB18030 小说导入与自动分章分句，调用 LLM 识别旁白与角色说话人；无法确定的台词自动标记为「待确认」，支持逐句改派角色、编辑文本、光标处拆分、合并下句与角色别名合并；人工校对过的台词自动锁定，重新分析时不会被覆盖。
- **丰富的模型与本地部署支持**：
  - **语言模型（LLM）**：OpenAI 兼容（OpenAI、DeepSeek、通义千问、硅基流动、OneAPI、vLLM、LM Studio 等）、Anthropic Claude、Google Gemini、Ollama（本地）以及自定义 HTTP 接口。
  - **语音合成（TTS）**：OpenAI 兼容、Google Gemini TTS、GPT-SoVITS（本地参考音频克隆）以及自定义 HTTP 接口（支持 JSON / 表单编码，支持二进制 / Base64 / URL 音频响应及原始 PCM 采样率解析）。
  - 支持一键向服务端查询并选择可用模型列表（OpenAI 兼容、Anthropic、Gemini、Ollama）。
- **按 TTS 绑定的语音标签库**：为每个 TTS 配置单独维护语气、情绪与副语言标签库，由 LLM 自动在台词中插入合规标签（严格校验不改动原文字符），支持行内标签与独立字段两种传递方式。
- **增量指纹缓存与局部重做**：每句音频按朗读文本、语音标签、模型参数、音色 ID 与语速计算指纹。修改单句台词、更换某个角色的音色或调整标签库时，仅重新合成受影响片段，其余片段自动复用缓存。
- **断点续传与开箱即用导出**：批量任务支持暂停、继续、停止与重启续做；内置 FFmpeg，支持配置句间停顿（毫秒），一键导出整书或分章 MP3 / WAV，无需额外安装 Python、Node.js 或 FFmpeg。
- **隐私优先的纯本机架构**：所有书稿、工程与音频缓存均保存在本机（SQLite + 本地目录）；API Key 使用 Windows DPAPI（Electron `safeStorage`）加密存储，且仅在您主动触发操作时才会请求配置的服务。
- **浅色 / 深色主题**：完整适配浅色与深色模式，并自动跟随系统外观偏好。

---

## 快速开始

工作台右上角的「新手教程」可随时打开，按步骤查看模型配置、导入、校对、配音和导出。导入窗口也有分章规则和可直接填入的两章示例。

1. **配置模型与音色**：打开右上角「模型与音色设置」，添加至少一个 LLM 和一个 TTS 服务配置（可点击「获取模型列表」快速填入模型 ID），再在「音色管理」中选定 TTS 配置，登记该配置下的音色并点击「试听」确认可用。
2. **导入小说**：点击「导入小说」，选择本地 `.txt` / `.md` 文件（自动兼容 UTF-8 / GB18030）或直接粘贴正文，预览自动分章结果后创建作品。首次启动也会自动载入原创示例作品《潮汐邮局》方便体验界面。
3. **切分与标注**：点击「切分与标注」，可仅识别说话人、仅添加语音标签，或先识别说话人再加标签。漏标、格式错误等情况会针对问题台词复核一次；复核后仍无法确定说话人的台词保留为「待确认」，可人工指派、修订或拆分合并。
4. **绑定角色音色**：在右侧角色栏为「旁白」及各角色分别选择 TTS 配置，再绑定该配置的音色；仅浏览其他配置不会改变当前绑定。
5. **补充语音标签（可选）**：绑定音色后，可在「切分与标注」中选择仅添加语音标签，按章、整书或单句运行。每句只使用音色所属 TTS 配置的标签库；未绑定带库音色的台词会跳过，批量任务保留已有的有效标签。
6. **批量配音与导出**：点击「批量配音」查看待合成字数与状态汇总后开始合成（未补标的台词会自动补标）；完成后点击「导出音频」，选择 MP3 或 WAV、句间停顿时长及是否按章分别导出。

---

## 支持的接入方式

| 接入方式 | 适用类型 | 默认服务地址 | 鉴权方式 | 模型列表查询 |
|---|---|---|---|---|
| **OpenAI 兼容** | LLM / TTS | `https://api.openai.com/v1`（自动追加 `/chat/completions` 或 `/audio/speech`） | `Authorization: Bearer $key` | 支持 |
| **Anthropic** | LLM | `https://api.anthropic.com`（自动追加 `/v1/messages`） | `x-api-key` | 支持 |
| **Google Gemini** | LLM / TTS | `https://generativelanguage.googleapis.com/v1beta`（自动追加 `/models/{model}:generateContent`） | `x-goog-api-key` | 支持 |
| **Ollama（本地）** | LLM | `http://127.0.0.1:11434`（自动追加 `/api/chat`） | 无 | 支持 |
| **GPT-SoVITS（本地）** | TTS | `http://127.0.0.1:9880`（自动追加 `/tts`） | 无 | 手动填写参考音频路径 |
| **自定义 HTTP** | LLM / TTS | 完整 POST 地址（不自动追加路径） | 模板自定义 | 手动填写 |

- **Google Gemini TTS**：Voice ID 填写预置音色名称，返回的无文件头 PCM 音频会自动经内置 FFmpeg 归一化处理。
- **GPT-SoVITS**：基于参考音频克隆音色。在「音色管理」中将 Voice ID 填写为服务端可访问的参考音频路径，并可在 TTS 配置中设置参考文本、参考语言与文本语言（默认 `zh`）。

---

## 自定义 HTTP 模板说明

当服务不兼容上述预设协议时，可使用「自定义 HTTP」模式。请求体支持 **JSON** 与 **表单（`application/x-www-form-urlencoded`）** 两种编码，变量仅安全替换字符串值，不执行任何脚本。

### 可用占位变量

| 类别 | 变量 |
|---|---|
| 通用 | `$model`（模型 ID）、`$key`（API Key；未填写时包含 `$key` 的请求头自动省略） |
| LLM | `$system`（系统提示词）、`$prompt`（用户提示词） |
| TTS | `$text`（朗读文本）、`$voice`（Voice ID）、`$speed`（语速；单独作为 `"$speed"` 时自动转为 JSON 数值） |
| 语音标签 | `$raw`（原文）、`$marked`（保留原始括号格式的带标签文本）、`$tone` / `$emotion` / `$paralanguage`（对应标签名，无标注时为空字符串） |

### 常见配置示例

<details>
<summary>自定义 LLM 接口示例</summary>

- **请求头**：`{"Authorization": "Bearer $key"}`
- **请求体**：
  ```json
  {
    "model": "$model",
    "messages": [
      { "role": "system", "content": "$system" },
      { "role": "user", "content": "$prompt" }
    ]
  }
  ```
- **文本提取路径**：`choices.0.message.content`

</details>

<details>
<summary>自定义 TTS 接口示例（二进制 / Base64 / URL / 原始 PCM）</summary>

- **请求体**：
  ```json
  {
    "text": "$text",
    "speaker": "$voice",
    "speed": "$speed"
  }
  ```
- **响应格式**：
  - `二进制音频`：直接读取 HTTP 响应体；若服务返回无文件头的 16 位单声道 PCM，填写「原始 PCM 采样率」（如 `24000`）。
  - `JSON 中的 Base64 音频`：填写提取路径（如 `data.audio`），自动剥离 `data:audio/...;base64,` 前缀。
  - `JSON 中的音频 URL`：填写提取路径（如 `data.url`），下载音频时不转发原接口的鉴权请求头。

</details>

---

## 删除作品内容

通过顶部作品选择框旁的垃圾桶删除当前作品，通过左侧章节目录删除整章，或点选单条台词后点击「删除台词」。删除前需要确认，不会移除导入的源文件或已导出的音频；每部作品至少保留一章，每章至少保留一条台词。后台任务运行或暂停时不可删除。

## 语音标签库

每个 TTS 服务可以绑定一份独立的语音标签库，指导 LLM 在台词中按上下文插入该服务支持的语气、情绪或副语言标签：

```text
依据前后文判断，克制使用。仅在确有需要时插入标签，普通叙述可不加。
[低声] 语气：贴近耳边，压低声音。
[惊喜] 情绪：遇到意料之外的好消息。
[叹气] 副语言：在无奈停顿处轻叹。
```

- **格式规则**：每行用 `[标签] 描述` 或 `(标签) 描述` 声明一个标签。标签名 1–80 字，不含同类括号、控制符或首尾空格；相同完整标签不可重复。其余行作为给 LLM 的指导语。例如，为需要圆括号的 TTS 声明 `(laugh) 轻笑`，行内配音会原样传递 `(laugh)`。
- **MiniMax 停顿**：仅在所绑定的标签库中单独一行声明 `<#x#> 插入停顿` 后，才允许插入 `<#0.5#>` 等形式的停顿。范围为 0.01–99.99 秒，最多两位小数，标记原样传递。`happy 高兴` 这样的接口参数说明不会被登记为行内标签。
- **原文安全校验**：只允许插入当前配置已声明的标签或停顿，不得删改原文。错误会区分未声明标签、非法停顿和原文改动；不合格的朗读稿不会发送到 TTS。
- **传递方式**：支持「行内标签」（`$text` 直接传带标签文本）与「独立字段」（`$text` 保留原文，在自定义模板中用 `$tone` / `$emotion` / `$paralanguage` 分别映射）。

---

## 本地开发与构建

环境要求：**Node.js 24+**（使用内置 `node:sqlite`）

```bash
# 安装依赖（含 Electron 与 Windows x64 FFmpeg）
npm install

# 启动开发模式
npm run dev

# TypeScript 类型检查
npm run check

# 运行单元测试与本地模拟接口端到端测试
npm test

# 构建生产产物到 out/
npm run build

# 打包 Windows x64 NSIS 安装包到 release/
npm run dist
```

> **提示**：若所在网络环境拉取 GitHub 发行包较慢，可在安装依赖与打包时配置镜像环境变量：
> ```bash
> ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/' \
> ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/' \
> npm run dist
> ```

---

## 技术栈

- **桌面与构建**：Electron 45 · electron-vite · electron-builder (Windows x64 NSIS)
- **前端界面**：React 19 · TypeScript · Radix UI · Lucide Icons
- **数据与校验**：Node.js 内置 `node:sqlite` · Electron `safeStorage` · Zod
- **音频处理**：内置 FFmpeg（统一归一化至 24 kHz 单声道 WAV，流式拼接导出 MP3 / WAV）
- **测试**：Vitest

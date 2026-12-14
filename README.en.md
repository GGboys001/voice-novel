<div align="center">
  <img src="./resources/icon.png" alt="Voice Novel Logo" width="96" />
  <h1>Voice Novel</h1>
  <p>Local-first Windows desktop workbench for multi-voice audiobooks</p>
  <p>
    <img src="https://img.shields.io/badge/version-1.3.0-5354d8" alt="Version 1.3.0" />
    <img src="https://img.shields.io/badge/platform-Windows%20x64-0078d4" alt="Windows x64" />
    <img src="https://img.shields.io/badge/Electron-45-47848f" alt="Electron 45" />
    <img src="https://img.shields.io/badge/React-19-149eca" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-5-3178c6" alt="TypeScript" />
  </p>
  <p>
    <a href="https://github.com/GGboys001/voice-novel">简体中文</a> · <strong>English</strong>
  </p>
</div>

**Voice Novel** combines novel import, LLM-powered speaker diarization and vocal expression tagging, line-by-line proofreading, per-character TTS voice binding, resumable batch synthesis, and bundled FFmpeg MP3/WAV export in a single standalone desktop app.

---

## Screenshots

### Main Workbench (Light / Dark Mode)

| Light Mode | Dark Mode |
| :---: | :---: |
| ![Voice Novel Light Workbench](./docs/screenshots/workspace-light.png) | ![Voice Novel Dark Workbench](./docs/screenshots/workspace-dark.png) |

### Provider & Voice Settings

![Voice Novel Settings](./docs/screenshots/settings.png)

---

## Key Features

- **Multi-Role Speaker Splitting & Proofreading**: Import UTF-8 or GB18030 `.txt` / `.md` novels with automatic chapter and dialogue segmentation. Use an LLM to label narration and character lines; uncertain lines are flagged for manual review. Reassign speakers, edit spoken text, split lines at the cursor, merge adjacent lines, and consolidate character aliases. Manually edited lines are automatically locked against overwrites on re-analysis.
- **Broad Model & Local Deployment Support**:
  - **LLMs**: OpenAI-compatible APIs (OpenAI, DeepSeek, Qwen, SiliconFlow, OneAPI, vLLM, LM Studio, etc.), Anthropic Claude, Google Gemini, Ollama (local), and Custom HTTP endpoints.
  - **TTS**: OpenAI-compatible TTS, Google Gemini TTS, GPT-SoVITS (local reference-audio voice cloning), and Custom HTTP endpoints (supporting JSON or `application/x-www-form-urlencoded` bodies, binary / Base64 / URL audio responses, and raw PCM sample rate decoding).
  - Fetch available model lists directly from OpenAI-compatible, Anthropic, Gemini, and Ollama endpoints.
- **Per-TTS Vocal Tag Libraries**: Attach a dedicated vocal tag library (tone, emotion, paralanguage) to each TTS provider. The LLM inserts tags contextually while strict validation ensures zero edits to the underlying novel text. Supports both inline tags and separate template fields.
- **Incremental Fingerprinting & Partial Re-Synthesis**: Each audio segment is fingerprinted by spoken text, vocal tags, provider configuration, voice ID, and speed. Editing a single line, swapping a character's voice, or updating a tag library only re-synthesizes affected lines while reusing all unchanged cached audio.
- **Resumable Batch Jobs & Bundled FFmpeg Export**: Pause, resume, cancel, or recover batch tasks across app restarts. Export full-book or per-chapter MP3/WAV files with configurable inter-line pause duration using the bundled FFmpeg binary—no external Python, Node.js, or FFmpeg installation required.
- **Local-First Privacy**: Manuscripts, project databases (SQLite), and audio caches stay strictly on your machine. API keys are encrypted at rest via Windows DPAPI (Electron `safeStorage`), and external requests are only made on explicit user actions.
- **Light & Dark Themes**: Built-in light and dark color schemes that follow your system appearance preference.

---

## Quick Start

Open the **Beginner's Guide** from the top bar for step-by-step instructions. The import dialog also explains chapter detection and can fill in a two-chapter example.

1. **Configure Providers & Voices**: Open **Settings** in the top bar, add at least one LLM and one TTS provider (use **Fetch Models** where supported), then select a TTS configuration under **Voices**, register its voices, and click **Preview** to verify playback.
2. **Import a Novel**: Click **Import Novel** to load a UTF-8 / GB18030 `.txt` or `.md` file or paste text directly, preview the detected chapters, and create your project. On first launch, a built-in sample story is loaded so you can explore the workspace immediately.
3. **Segmentation & Annotation**: Use **Segmentation & Annotation** to identify speakers, add vocal tags, or do both in that order. Missing or invalid results get one focused review pass. Lines whose speakers still cannot be identified stay pending for manual review.
4. **Bind Character Voices**: Choose a TTS configuration for the narrator or a character in the right-hand role panel, then bind one of its voices. Browsing another configuration leaves the existing binding unchanged.
5. **Vocal Tags (Optional)**: After binding voices, use the vocal-tags-only option in **Segmentation & Annotation** for a chapter, the whole book, or a single line. Each line uses only the tag library of its bound voice's TTS configuration. Lines without a library are skipped, and batch jobs keep existing valid tags.
6. **Batch Synthesize & Export**: Start **Batch Synthesize** after reviewing segment counts and character totals (untagged lines are tagged automatically before synthesis). Once complete, open **Export Audio** to choose MP3 or WAV, pause duration between lines, and single-file or per-chapter output.

---

## Supported Providers

| Mode | Kind | Default Endpoint | Authentication | Fetch Model List |
|---|---|---|---|---|
| **OpenAI-Compatible** | LLM / TTS | `https://api.openai.com/v1` (appends `/chat/completions` or `/audio/speech`) | `Authorization: Bearer $key` | Yes |
| **Anthropic** | LLM | `https://api.anthropic.com` (appends `/v1/messages`) | `x-api-key` | Yes |
| **Google Gemini** | LLM / TTS | `https://generativelanguage.googleapis.com/v1beta` (appends `/models/{model}:generateContent`) | `x-goog-api-key` | Yes |
| **Ollama (Local)** | LLM | `http://127.0.0.1:11434` (appends `/api/chat`) | None | Yes |
| **GPT-SoVITS (Local)** | TTS | `http://127.0.0.1:9880` (appends `/tts`) | None | Manual reference audio path |
| **Custom HTTP** | LLM / TTS | Full POST URL (used as-is) | Custom template | Manual |

- **Google Gemini TTS**: Enter a prebuilt voice name as the Voice ID. Headerless PCM audio returned by Gemini is automatically normalized via the bundled FFmpeg.
- **GPT-SoVITS**: Clones voices from reference audio. Enter the server-accessible reference audio path as the Voice ID in **Voices**, and optionally configure reference text, reference language, and text language (default `zh`) in the TTS provider settings.

---

## Custom HTTP Templates

For services that do not match a built-in preset, switch to **Custom HTTP**. Both **JSON** and **form (`application/x-www-form-urlencoded`)** request bodies are supported. Placeholders are safely substituted into string values without executing scripts.

### Template Variables

| Category | Variables |
|---|---|
| Common | `$model` (model ID), `$key` (API key; headers containing `$key` are omitted automatically when no key is set) |
| LLM | `$system` (system prompt), `$prompt` (user prompt) |
| TTS | `$text` (spoken text), `$voice` (Voice ID), `$speed` (playback speed; `"$speed"` as a standalone value becomes a JSON number) |
| Vocal Tags | `$raw` (original text), `$marked` (tagged text with delimiters preserved), `$tone` / `$emotion` / `$paralanguage` (tag names without outer delimiters, or empty string when untagged) |

### Example Configurations

<details>
<summary>Custom LLM Endpoint</summary>

- **Headers**: `{"Authorization": "Bearer $key"}`
- **Body**:
  ```json
  {
    "model": "$model",
    "messages": [
      { "role": "system", "content": "$system" },
      { "role": "user", "content": "$prompt" }
    ]
  }
  ```
- **Response Path**: `choices.0.message.content`

</details>

<details>
<summary>Custom TTS Endpoint (Binary / Base64 / URL / Raw PCM)</summary>

- **Body**:
  ```json
  {
    "text": "$text",
    "speaker": "$voice",
    "speed": "$speed"
  }
  ```
- **Response Formats**:
  - `Binary`: Reads audio bytes directly. For headerless 16-bit mono PCM, set **Raw PCM Sample Rate** (e.g., `24000`).
  - `Base64 in JSON`: Extracts audio from a dot-separated path (e.g., `data.audio`), automatically stripping `data:audio/...;base64,` prefixes.
  - `Audio URL in JSON`: Extracts a URL from the response path (e.g., `data.url`) and downloads it without forwarding the provider's auth headers.

</details>

---

## Deleting Project Content

Use the trash button next to the project selector to delete the current project, the trash button in the chapter list to delete a chapter, or select a line and click its delete button. Deletion requires confirmation and does not remove imported source files or exported audio. Projects must keep at least one chapter, and chapters must keep at least one line. Deletion is disabled while a job is running or paused.

## Vocal Tag Library

Each TTS provider can hold its own vocal tag library to guide how the LLM annotates delivery:

```text
Use tags sparingly based on context. Leave ordinary narration untagged.
[whisper] Tone: speak softly, close to the ear.
[surprised] Emotion: reacting to unexpected good news.
[sigh] Paralanguage: a quiet sigh during a resigned pause.
```

- **Format**: Define one tag per line as `[tag] description` or `(tag) description`. Names are 1–80 characters and must not contain their own delimiter type, control characters, or leading/trailing whitespace. Full tags must be unique. Other lines are instructions for the LLM. For example, `(laugh) A short laugh` sends `(laugh)` unchanged in inline mode.
- **MiniMax Pauses**: Declare `<#x#> Insert a pause` on its own line in the bound tag library to enable pause markers such as `<#0.5#>`. Durations range from 0.01 to 99.99 seconds, with up to two decimal places, and are passed unchanged. API parameter notes such as `happy Joy` do not register inline tags.
- **Text Integrity Check**: Only markers declared by the bound configuration may be inserted. The app reports undeclared tags, invalid pauses, and changes to original text separately. Invalid spoken text is never sent to TTS.
- **Delivery Modes**: Choose **Inline Tags** (`$text` receives the tagged text) or **Separate Fields** (`$text` stays clean while `$tone`, `$emotion`, and `$paralanguage` map to dedicated fields in Custom HTTP templates).

---

## Development & Build

Requirements: **Node.js 24+** (uses built-in `node:sqlite`)

```bash
# Install dependencies (includes Electron and Windows x64 FFmpeg)
npm install

# Start in development mode
npm run dev

# TypeScript type checking
npm run check

# Run unit tests and local mock E2E tests
npm test

# Build production bundle to out/
npm run build

# Package Windows x64 NSIS installer to release/
npm run dist
```

---

## Tech Stack

- **Desktop & Packaging**: Electron 45 · electron-vite · electron-builder (Windows x64 NSIS)
- **Frontend**: React 19 · TypeScript · Radix UI · Lucide Icons
- **Storage & Validation**: Node.js `node:sqlite` · Electron `safeStorage` · Zod
- **Audio Pipeline**: Bundled FFmpeg (normalized to 24 kHz mono WAV, streamed concatenation to MP3 / WAV)
- **Testing**: Vitest

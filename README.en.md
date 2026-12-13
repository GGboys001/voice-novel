<div align="center">
  <img src="./resources/icon.png" alt="Voice Novel Logo" width="96" />
  <h1>Voice Novel</h1>
  <p>Local-first Windows desktop workbench for multi-voice audiobooks</p>
  <p>
    <img src="https://img.shields.io/badge/version-1.2.0-5354d8" alt="Version 1.2.0" />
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

1. **Configure Providers & Voices**: Open **Settings** in the top bar, add at least one LLM and one TTS provider (use **Fetch Models** where supported), then register voices under **Voices** and click **Preview** to verify playback.
2. **Import a Novel**: Click **Import Novel** to load a UTF-8 / GB18030 `.txt` or `.md` file or paste text directly, preview the detected chapters, and create your project. On first launch, a built-in sample story is loaded so you can explore the workspace immediately.
3. **LLM Labeling & Proofreading**: Run **LLM Role Labeling** to assign narration and character speakers. Review flagged lines in the center script editor, adjust speakers or spoken text, and split or merge segments as needed.
4. **Bind Character Voices**: Assign distinct voices to the narrator and each character in the right-hand role panel, and merge duplicate character aliases when needed.
5. **Vocal Tags (Optional)**: If your TTS provider has a vocal tag library configured, run **Vocal Tags** per chapter or book—or re-tag individual lines—and inspect the marked script before synthesis.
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
| Vocal Tags | `$raw` (original text), `$marked` (text with bracketed tags), `$tone` / `$emotion` / `$paralanguage` (tag names without brackets, or empty string when untagged) |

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

## Vocal Tag Library

Each TTS provider can hold its own vocal tag library to guide how the LLM annotates delivery:

```text
Use tags sparingly based on context. Leave ordinary narration untagged.
[whisper] Tone: speak softly, close to the ear.
[surprised] Emotion: reacting to unexpected good news.
[sigh] Paralanguage: a quiet sigh during a resigned pause.
```

- **Format**: Define one tag per line as `[tag] description` (1–80 characters, unique, no brackets, control characters, or leading/trailing whitespace). Other lines act as free-form instructions to the LLM.
- **Text Integrity Check**: Only declared tags may be inserted and original text characters cannot be altered. Invalid LLM output is rejected and never sent to TTS.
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

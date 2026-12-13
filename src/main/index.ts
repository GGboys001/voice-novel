import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, shell } from 'electron'
import { z } from 'zod'
import { scopeLines } from '../shared/audio'
import * as schemas from '../shared/schemas'
import type { Command, Job } from '../shared/types'
import type { Output } from './audio/queue'
import { Library, type Cipher } from './db'
import { decodeText, parseChapters } from './novel/import'
import { Studio } from './studio'

const MAX_TEXT_BYTES = 12 * 1024 * 1024

let mainWindow: BrowserWindow | null = null
let lastExportPath = ''

function resolveFfmpeg(): string {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH
  if (app.isPackaged) return join(process.resourcesPath, 'ffmpeg.exe')
  return join(app.getAppPath(), 'node_modules', '@ffmpeg-installer', 'win32-x64', 'ffmpeg.exe')
}

function resolveIcon(): string | undefined {
  const path = app.isPackaged
    ? join(process.resourcesPath, 'assets', 'icon.ico')
    : join(app.getAppPath(), 'resources', 'icon.ico')
  return existsSync(path) ? path : undefined
}

function createCipher(): Cipher {
  return {
    encryptString(plain: string) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('系统密钥保护服务不可用，无法安全保存 API Key。')
      }
      return safeStorage.encryptString(plain)
    },
    decryptString(blob: Buffer) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('系统密钥保护服务不可用，无法解密 API Key。')
      }
      return safeStorage.decryptString(blob)
    }
  }
}

function sanitizeName(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.+$/g, '').trim()
  return (cleaned || '未命名').slice(0, 80)
}

function friendlyError(err: unknown): Error {
  if (err instanceof z.ZodError) {
    const first = err.issues[0]
    return new Error(first?.message || '参数格式不正确，请检查输入。')
  }
  return err instanceof Error ? err : new Error(String(err))
}

async function prepareExport(
  win: BrowserWindow | null,
  studio: Studio,
  cmd: Extract<Command, { type: 'export' }>
): Promise<Output[] | null> {
  const book = studio.book
  const chapters = cmd.scope.chapterId
    ? book.chapters.filter(ch => ch.id === cmd.scope.chapterId)
    : book.chapters

  const groups = chapters
    .map((ch, idx) => ({
      index: idx + 1,
      title: ch.title,
      lines: scopeLines(book, { ...cmd.scope, chapterId: ch.id })
    }))
    .filter(g => g.lines.length > 0)

  const allLines = groups.flatMap(g => g.lines)
  if (!allLines.length) throw new Error('当前范围内没有可导出的台词。')
  if (allLines.some(l => !l.audio)) throw new Error('存在尚未完成配音的台词，请先完成合成后再导出。')

  const ext = cmd.format
  if (!cmd.separate) {
    const defaultTitle = cmd.scope.chapterId && groups[0]
      ? `${sanitizeName(book.title)}-${sanitizeName(groups[0].title)}`
      : sanitizeName(book.title)
    const options: Electron.SaveDialogOptions = {
      title: '导出有声书音频',
      defaultPath: `${defaultTitle}.${ext}`,
      filters: ext === 'mp3'
        ? [{ name: 'MP3 音频', extensions: ['mp3'] }]
        : [{ name: 'WAV 音频', extensions: ['wav'] }]
    }
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (res.canceled || !res.filePath) return null
    const file = res.filePath.toLowerCase().endsWith(`.${ext}`) ? res.filePath : `${res.filePath}.${ext}`
    lastExportPath = file
    return [{ file, lines: allLines, gap: cmd.gapMs }]
  }

  const options: Electron.OpenDialogOptions = {
    title: '选择分章导出文件夹',
    properties: ['openDirectory', 'createDirectory']
  }
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (res.canceled || !res.filePaths[0]) return null
  const dir = res.filePaths[0]
  const outputs: Output[] = groups.map(g => ({
    file: join(dir, `${String(g.index).padStart(2, '0')}-${sanitizeName(g.title)}.${ext}`),
    lines: g.lines,
    gap: cmd.gapMs
  }))
  lastExportPath = outputs[0]?.file ?? dir
  return outputs
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: 'Voice Novel',
    icon: resolveIcon(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#090d16' : '#e5ebf3',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && event.url.startsWith(devUrl)) return
    event.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  return win
}

app.whenReady().then(() => {
  const dataRoot = process.env.VOICE_NOVEL_DATA_DIR || app.getPath('userData')
  const ffmpeg = resolveFfmpeg()
  const db = new Library(dataRoot, createCipher())
  const studio = new Studio(db, ffmpeg, (job: Job) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('studio:job', job)
    }
  })

  ipcMain.handle('studio:state', () => studio.state())

  ipcMain.handle('studio:dispatch', async (_event, raw: unknown) => {
    try {
      const cmd = schemas.command.parse(raw)
      if (cmd.type === 'export') {
        const outputs = await prepareExport(mainWindow, studio, cmd)
        if (!outputs) return studio.state()
        return await studio.dispatch(cmd, outputs)
      }
      return await studio.dispatch(cmd)
    } catch (err) {
      throw friendlyError(err)
    }
  })

  ipcMain.handle('studio:readText', async () => {
    const options: Electron.OpenDialogOptions = {
      title: '导入小说文本',
      properties: ['openFile'],
      filters: [
        { name: '文本文件', extensions: ['txt', 'md'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const res = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    if (res.canceled || !res.filePaths[0]) return null
    const filePath = res.filePaths[0]
    const info = await stat(filePath)
    if (info.size > MAX_TEXT_BYTES) {
      throw new Error('文件过大（超过 12 MB），请拆分后再导入。')
    }
    const data = await readFile(filePath)
    const text = decodeText(data)
    const title = basename(filePath, extname(filePath)).trim() || '未命名作品'
    return { title, text }
  })

  ipcMain.handle('studio:parse', (_event, rawText: unknown) => {
    if (typeof rawText !== 'string' || rawText.length > MAX_TEXT_BYTES) {
      throw new Error('文本内容无效或过长。')
    }
    return parseChapters(rawText).map(ch => ({ title: ch.title, length: ch.text.length }))
  })

  ipcMain.handle('studio:test', async (_event, rawProvider: unknown, rawKey: unknown, rawVoiceId: unknown) => {
    try {
      const provider = schemas.provider.parse(rawProvider)
      const key = schemas.key.parse(rawKey)
      const voiceId = typeof rawVoiceId === 'string' ? rawVoiceId : ''
      return await studio.test(provider, key, voiceId)
    } catch (err) {
      throw friendlyError(err)
    }
  })

  ipcMain.handle('studio:models', async (_event, raw: unknown) => {
    try {
      const request = z.object({ provider: schemas.provider, key: schemas.key }).parse(raw)
      return await studio.models(request)
    } catch (err) {
      throw friendlyError(err)
    }
  })

  ipcMain.handle('studio:preview', async (_event, rawVoice: unknown, rawText: unknown) => {
    try {
      const voice = schemas.voice.parse(rawVoice)
      const text = typeof rawText === 'string' ? rawText.trim() : ''
      if (!text || text.length > 500) throw new Error('试听文本需在 1 至 500 字之间。')
      return await studio.preview(voice, text)
    } catch (err) {
      throw friendlyError(err)
    }
  })

  ipcMain.handle('studio:audio', async (_event, rawId: unknown) => {
    if (typeof rawId !== 'string' || !rawId) throw new Error('无效的台词编号。')
    return await studio.audio(rawId)
  })

  ipcMain.handle('studio:reveal', async () => {
    if (lastExportPath && existsSync(lastExportPath)) {
      shell.showItemInFolder(lastExportPath)
    } else {
      await shell.openPath(dataRoot)
    }
  })

  mainWindow = createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow()
    }
  })

  app.on('before-quit', () => {
    try {
      if (studio.queue.busy) void studio.queue.control(studio.book, 'cancel')
      db.close()
    } catch { /* ignore cleanup errors on quit */ }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

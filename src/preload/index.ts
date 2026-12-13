import { contextBridge, ipcRenderer } from 'electron'
import type { CatalogRequest, Command, Desktop, Job, Provider, Voice } from '../shared/types'

const api: Desktop = {
  state: () => ipcRenderer.invoke('studio:state'),
  dispatch: (command: Command) => ipcRenderer.invoke('studio:dispatch', command),
  subscribe: (cb: (job: Job) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, job: Job) => cb(job)
    ipcRenderer.on('studio:job', listener)
    return () => ipcRenderer.off('studio:job', listener)
  },
  readText: () => ipcRenderer.invoke('studio:readText'),
  parse: (text: string) => ipcRenderer.invoke('studio:parse', text),
  test: (provider: Provider, key: string | undefined, voiceId: string) =>
    ipcRenderer.invoke('studio:test', provider, key, voiceId),
  models: (request: CatalogRequest) => ipcRenderer.invoke('studio:models', request),
  preview: (voice: Voice, text: string) => ipcRenderer.invoke('studio:preview', voice, text),
  audio: (id: string) => ipcRenderer.invoke('studio:audio', id),
  reveal: () => ipcRenderer.invoke('studio:reveal')
}

contextBridge.exposeInMainWorld('studio', api)

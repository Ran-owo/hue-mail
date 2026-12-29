import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppEvent, Bridge } from '../shared/types.ts'

const bridge: Bridge = {
  async call(method, ...args) {
    const r = await ipcRenderer.invoke('api', method, args)
    if ('error' in r) throw new Error(r.error)
    return r.value
  },
  on(listener) {
    const handler = (_: unknown, event: AppEvent) => listener(event)
    ipcRenderer.on('event', handler)
    return () => ipcRenderer.off('event', handler)
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
}
contextBridge.exposeInMainWorld('hue', bridge)

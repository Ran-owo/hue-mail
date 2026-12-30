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

const atlas: Window['hueResearch'] = {
  syncNow:a=>bridge.call('syncNow',a),
  syncStatus:a=>bridge.call('syncStatus',a),
  setHueSyncEnabled:(a,on)=>bridge.call('setHueSyncEnabled',a,on),
  saveBookmark:i=>bridge.call('saveBookmark',i),
  deleteBookmark:(a,id)=>bridge.call('deleteBookmark',a,id),
  listJournals: () => bridge.call('listJournals'),
  searchPapers: q => bridge.call('searchPapers',q),
  savePaperPdf: p => bridge.call('savePaperPdf',p),
  bookmarkPaper: (a,p,item) => bridge.call('bookmarkPaper',a,p,item),
  pinTargetJournal: (a,p,j) => bridge.call('pinTargetJournal',a,p,j),
  listBookmarks: (a,p) => bridge.call('listBookmarks',a,p),
  listTargetJournals: (a,p) => bridge.call('listTargetJournals',a,p),
}
contextBridge.exposeInMainWorld('hueResearch', atlas)

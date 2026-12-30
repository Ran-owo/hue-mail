import { listJournals, targetJournal } from './journal-catalog.ts'
import { paperSearch } from './paper-search.ts'
import { pdfSaver } from './paper-pdf.ts'
import { parseDeadline } from '../core/deadline.ts'
import { basename } from 'node:path'
import { app, dialog, safeStorage, shell, type BrowserWindow } from 'electron'
import type { Engine } from '../core/engine.ts'
import type { ResearchApi } from '../shared/research.ts'
import { risky, safeName } from './files.ts'
import { PaperLibrary } from './paper-library.ts'
import { researchProxy } from './research-proxy.ts'
import { siteControl, siteText } from './research-site.ts'
import { passwordProtection } from './windows.ts'

export function researchApi(window: () => BrowserWindow, mail: () => Engine): ResearchApi {
  const dir = app.getPath('userData')
  const library = new PaperLibrary(dir)
  return {
    listJournals,
    searchPapers: paperSearch(),
    savePaperPdf: pdfSaver(library),
    parseDeadline: (text, zone) => {
      try { return parseDeadline(text,zone) }
      catch { throw Error('请核对截止日期、时间和时区。') }
    },
    bookmarkPaper: async (a,p,item) => mail().research.bookmark(a,p,item),
    pinTargetJournal: async (a,p,j) => mail().research.target(a,p,targetJournal(j.id)),
    listBookmarks: async(a,p)=>mail().research.bookmarks(a,p),
    listTargetJournals: async(a,p)=>mail().research.targets(a,p),
    ...researchProxy(dir, passwordProtection(safeStorage)),
    siteText,
    researchWeb: (...args) => siteControl(window(), ...args),
    papers: (project, create) => library.list(project, create),
    async importPapers(project, paths) {
      if (!paths) paths = (await dialog.showOpenDialog(window(), { title: '导入投稿文件', properties: ['openFile', 'multiSelections'] })).filePaths
      for (const path of paths) await library.add(project, basename(path), path)
      return library.list(project)
    },
    async savePaper(id, part) {
      const name = safeName(mail().attachmentMeta(id, part).name)
      if (risky.test(name) || /^desktop\.ini$/i.test(name)) throw new Error('此类附件无法存入科研箱，请核实来源后另存为。')
      return library.add('邮件附件', name, (await mail().attachment(id, part)).data)
    },
    async showPapers(project, file) {
      if (file) return shell.showItemInFolder(await library.path(project, file))
      if (await shell.openPath(await library.folder(project))) throw new Error('无法打开项目文件夹。')
    },
    async attachPapers(draftId, project, names) {
      const paths = await Promise.all(names.map(name => library.path(project, name)))
      return mail().attachPaths(draftId, paths)
    },
    async bundlePapers(draftId, project, names) {
      const { archiveName, data, manifestHtml } = await library.bundle(project, names)
      const attachment = mail().attachData(draftId, archiveName, 'application/zip', data)
      return { attachment, manifestHtml, archiveName }
    },
  }
}

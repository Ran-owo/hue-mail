import { listJournals, targetJournal } from './journal-catalog.ts'
import { paperSearch } from './paper-search.ts'
import { pdfSaver } from './paper-pdf.ts'
import { parseDeadline } from '../core/deadline.ts'
import { basename } from 'node:path'
import { app, dialog, safeStorage, shell } from 'electron'
import type { Engine } from '../core/engine.ts'
import type { ResearchApi } from '../shared/research.ts'
import { risky, safeName } from './files.ts'
import { PaperLibrary } from './paper-library.ts'
import { researchProxy } from './research-proxy.ts'
import { siteControl, siteText } from './research-site.ts'
import { passwordProtection } from './windows.ts'
import { revisionWorkflow } from './revision-workflow.ts'

import type { ResearchWorkspace } from './research-workspace.ts'

export function researchApi(workspace: ResearchWorkspace, mail: () => Engine): ResearchApi {
  const dir = app.getPath('userData')
  const library = new PaperLibrary(dir, () => mail().research)
  const revision = revisionWorkflow(mail, library, workspace.current)
  return {
    revisionSource: revision.revisionSource,
    saveRevision: revision.saveRevision,
    revisionReply: revision.revisionReply,
    revisionList: account => mail().research.revisions(account).map(({ accountId, threadId, messageRowId, msgid, todoId }) =>
      ({ accountId, threadId, messageRowId, msgid, todoId })),
    async revisionAttachment(source, project, part) {
      const { m } = revision.confirmed(source, project)
      const file = m.attachments.find(a => a.part === part && !a.inline)
      if (!file) throw Error('未找到原信附件。')
      const name = safeName(file.name)
      if (risky.test(name) || /^desktop\.ini$/i.test(name)) throw Error('此类附件无法存入科研箱。')
      const { data } = await mail().attachment(m.id, part)
      revision.confirmed(source, project)
      return library.add(project, name, data)
    },
    researchWindow: workspace.command,
    setPapersHidden: (project, fileIds, hidden) => library.setHidden(project, fileIds, hidden),
    listJournals,
    searchPapers: paperSearch(),
    savePaperPdf: pdfSaver(library),
    parseDeadline: (text, zone) => {
      try { return parseDeadline(text,zone) }
      catch { throw Error('请核对截止日期、时间和时区。') }
    },
    bookmarkPaper: async (a,p,item) => mail().research.bookmark(a,p,item),
    pinTargetJournal: async (a,p,j) => mail().research.target(a,p,targetJournal(j.id)),
    listTargetJournals: async(a,p)=>mail().research.targets(a,p),
    ...researchProxy(dir, passwordProtection(safeStorage)),
    siteText,
    researchWeb: (...args) => siteControl(workspace.view(), workspace.bindKeys, ...args),
    papers: (project, create) => library.list(project, create),
    async importPapers(project, paths) {
      if (!paths) paths = (await dialog.showOpenDialog(workspace.owner(), { title: '导入投稿文件', properties: ['openFile', 'multiSelections'] })).filePaths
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

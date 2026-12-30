import type { Engine } from '../core/engine.ts'
import { escapeHtml, htmlToText } from '../core/mime.ts'
import { messageId } from '../core/hue-sync.ts'
import type { ResearchContext, RevisionRef, RevisionReply, RevisionSource } from '../shared/research.ts'
import type { RevisionInput } from '../shared/revision.ts'
import type { PaperLibrary } from './paper-library.ts'

// 科研窗口不能任意读取邮件。仅接受主窗口指定的那一封，或本账号已保存的返修。
export function revisionWorkflow(mail: () => Engine, library: PaperLibrary, context: () => ResearchContext | undefined) {
  function original(ref: RevisionRef) {
    const current = context()
    const { accountId, threadId, messageRowId, msgid } = ref
    if (current?.accountId !== accountId || current.draftId) throw Error('请在原邮箱中打开返修。')
    const granted = current.revision
    if ((!granted || granted.messageRowId !== messageRowId || granted.threadId !== threadId || granted.msgid !== msgid)
      && !mail().research.revision(accountId, messageRowId)) throw Error('请从返修来信重新进入。')
    const m = mail().thread(threadId).find(m => m.id === messageRowId && m.accountId === accountId && m.msgid === msgid)
    if (!m || ['sent', 'trash', 'junk', 'drafts'].includes(m.folderRole ?? '')) throw Error('找不到返修来信，请检查原邮件是否已移走。')
    return m
  }

  function confirmed(ref: RevisionRef, project: string) {
    const m = original(ref)
    const record = mail().research.revision(ref.accountId, ref.messageRowId)
    if (!record || record.project !== project) throw Error('请先保存返修课题，或从待办重新打开。')
    return { m, record }
  }

  async function revisionSource(ref: RevisionRef): Promise<RevisionSource> {
    const m = original(ref)
    if (!m.bodyLoaded) await mail().loadBody(m.id)
    const loaded = original(ref)
    const text = loaded.text?.trim() || htmlToText(loaded.html ?? '')
    return {
      ref, subject: m.subject, from: m.from.addr, text,
      recipients: (m.replyTo.length ? m.replyTo : [m.from]).map(a => a.addr),
      attachments: loaded.attachments.filter(a => !a.inline).map(({ name, part }) => ({ name, part })),
      saved: mail().research.revision(m.accountId, m.id),
    }
  }

  async function saveRevision(input: RevisionInput) {
    original(input)
    const project = input.project.trim().normalize('NFC')
    await library.folder(project, true)
    original(input)
    return mail().research.saveRevision({ ...input, project })
  }

  async function revisionReply(input: RevisionReply) {
    const { source, files, project, body, language, todoId } = input
    const check = () => {
      const { m, record } = confirmed(source, project)
      if (record.todoId !== todoId) throw Error('返修待办已变更，请重新打开。')
      return m
    }
    check()
    if (!['en', 'zh'].includes(language) || !body?.trim() || body.length > 100000)
      throw Error('请核对回复正文，最多 10 万字。')
    if (!Array.isArray(files) || !files.length) throw Error('请选择要发给编辑的材料。')
    const current = await library.list(project)
    const chosen = files.map(f => {
      const hit = current.files.find(x => x.fileId === f.fileId && x.size === f.size && x.modified === f.modified)
      if (!hit) throw Error('所选材料已更改，请刷新后重新勾选。')
      return hit.name
    })
    const archive = await library.bundle(project, chosen)
    // 打包期间可能切换了账号、删除了待办或原信；不要从当前会话猜测收件人。
    const m = check()
    const engine = mail()
    const account = engine.accounts().find(a => a.id === source.accountId)
    if (!account) throw Error('原邮箱已移除。')
    const draft = engine.newDraft(account.id)
    draft.subject = /^\s*(re|回复|答复)\s*[:：]/i.test(m.subject) ? m.subject : `Re: ${m.subject}`
    draft.to = m.replyTo.length ? m.replyTo : [m.from]
    draft.replyToMessageId = m.id
    draft.inReplyTo = messageId(m.msgid) ? m.msgid : null
    draft.references = [...new Set([...m.references, m.msgid].filter(id => !!messageId(id)))]
    const manifest = language === 'zh' ? archive.manifestHtml :
      `<p>Attachment: <strong>${escapeHtml(archive.archiveName)}</strong></p><ul>${chosen.map(name => `<li>${escapeHtml(name)}</li>`).join('')}</ul>`
    draft.html = body.trim().split(/\r?\n/).map(s => `<p>${escapeHtml(s)}</p>`).join('') + manifest +
      (account.signature ? `<p></p>${account.signature}` : '')
    try {
      draft.attachments = [engine.attachData(draft.id, archive.archiveName, 'application/zip', archive.data)]
      engine.saveDraft(draft)
      return draft.id
    } catch (error) {
      engine.deleteDraft(draft.id)
      throw error
    }
  }

  return { revisionSource, saveRevision, revisionReply, confirmed }
}

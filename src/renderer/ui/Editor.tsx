import { tr } from '../i18n.ts'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import TextAlign from '@tiptap/extension-text-align'
import { TextStyleKit } from '@tiptap/extension-text-style'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
  AlignCenter, AlignLeft, AlignRight, Baseline, Bold, ImagePlus, Italic, Link, List, ListOrdered, Quote, RemoveFormatting, Strikethrough, Type, Underline,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { fail, openModal } from '../store.ts'
import { IconButton, useMenu } from './controls.tsx'

const MAX_WIDTH = 1200

/** 大图缩小后内嵌，避免一张手机照片就让邮件超限。 */
async function toDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  if (file.size < 400_000 && bitmap.width <= MAX_WIDTH) {
    return new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result as string)
      r.onerror = () => reject(r.error)
      r.readAsDataURL(file)
    })
  }
  const scale = Math.min(1, MAX_WIDTH / bitmap.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const g = canvas.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, canvas.width, canvas.height)
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export function insertImages(editor: Editor, files: File[]): void {
  for (const f of files) {
    toDataUrl(f).then((src) => editor.chain().focus().setImage({ src }).run(), () => fail(new Error(`无法读取图片“${f.name}”`)))
  }
}

export function useMailEditor(content: string, onUpdate: (html: string) => void, placeholder: string): Editor {
  const callback = useRef(onUpdate)
  callback.current = onUpdate
  return useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, defaultProtocol: 'https' } }),
      TextStyleKit, Image.configure({ allowBase64: true }), TextAlign.configure({ types: ['heading', 'paragraph'] }), Placeholder.configure({ placeholder }),
    ],
    content,
    onUpdate: ({ editor }) => callback.current(editor.getHTML()),
    editorProps: {
      attributes: { class: 'prose', role: 'textbox', 'aria-multiline': 'true', 'aria-label': tr('正文') },
      handlePaste(_view, event) {
        const images = [...event.clipboardData?.files ?? []].filter((f) => f.type.startsWith('image/'))
        // Word、Excel 复制内容时会附带一张截图，此时应粘贴文字
        if (!images.length || event.clipboardData!.getData('text/html')) return false
        insertImages(editorRef.current!, images)
        return true
      },
    },
  })
}
const editorRef: { current: Editor | null } = { current: null }

const sizes = [['小', '12px'], ['正常', ''], ['大', '18px'], ['特大', '24px']]
const colors = [['默认', ''], ['红', '#c0392b'], ['橙', '#c46a12'], ['绿', '#1f7a52'], ['蓝', '#2463ad'], ['紫', '#7a4a9e'], ['灰', '#7a857f']]

export function EditorArea({ editor }: { editor: Editor }) {
  useEffect(() => {
    const claim = () => { editorRef.current = editor }
    claim()
    editor.on('focus', claim)
    return () => { editor.off('focus', claim) }
  }, [editor])
  return <EditorContent editor={editor} className="editor" />
}

export function Toolbar({ editor }: { editor: Editor }) {
  const [menu, openMenu] = useMenu()
  const picker = useRef<HTMLInputElement>(null)
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), link: e.isActive('link'),
      bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), quote: e.isActive('blockquote'),
      size: (e.getAttributes('textStyle').fontSize as string | undefined) ?? '', color: (e.getAttributes('textStyle').color as string | undefined) ?? '',
    }),
  })
  const c = () => editor.chain().focus()
  const link = () => openModal({
    kind: 'prompt', title: tr('链接地址'), value: (editor.getAttributes('link').href as string | undefined) ?? '', submit: tr('确定'),
    run: async (href) => {
      const url = /^[a-z][\w+.-]*:/i.test(href) ? href : `https://${href}`
      if (editor.state.selection.empty && !on.link) c().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href: url } }] }).run()
      else c().extendMarkRange('link').setLink({ href: url }).run()
    },
  })
  return (
    <div className="toolbar" role="toolbar" aria-label={tr('格式')}>
      <IconButton icon={Type} size={15} label={tr('字号')} onClick={(e) => openMenu(e, {
        items: sizes.map(([label, v]) => ({ label: tr(label), checked: on.size === v, run: () => (v ? c().setFontSize(v).run() : c().unsetFontSize().run()) })),
      })} />
      <IconButton icon={Bold} size={15} label={tr('加粗')} keys="Ctrl B" active={on.bold} onClick={() => c().toggleBold().run()} />
      <IconButton icon={Italic} size={15} label={tr('斜体')} keys="Ctrl I" active={on.italic} onClick={() => c().toggleItalic().run()} />
      <IconButton icon={Underline} size={15} label={tr('下划线')} keys="Ctrl U" active={on.underline} onClick={() => c().toggleUnderline().run()} />
      <IconButton icon={Strikethrough} size={15} label={tr('删除线')} active={on.strike} onClick={() => c().toggleStrike().run()} />
      <IconButton icon={Baseline} size={15} label={tr('文字颜色')} onClick={(e) => openMenu(e, {
        items: colors.map(([label, v]) => ({ label: tr(label), checked: on.color === v, run: () => (v ? c().setColor(v).run() : c().unsetColor().run()) })),
      })} />
      <i className="sep" />
      <IconButton icon={List} size={15} label={tr('项目符号')} active={on.bullet} onClick={() => c().toggleBulletList().run()} />
      <IconButton icon={ListOrdered} size={15} label={tr('编号')} active={on.ordered} onClick={() => c().toggleOrderedList().run()} />
      <IconButton icon={Quote} size={15} label={tr('引用')} active={on.quote} onClick={() => c().toggleBlockquote().run()} />
      <IconButton icon={AlignLeft} size={15} label={tr('对齐')} onClick={(e) => openMenu(e, {
        items: [
          { label: tr('左对齐'), icon: AlignLeft, run: () => c().setTextAlign('left').run() },
          { label: tr('居中'), icon: AlignCenter, run: () => c().setTextAlign('center').run() },
          { label: tr('右对齐'), icon: AlignRight, run: () => c().setTextAlign('right').run() },
        ],
      })} />
      <i className="sep" />
      <IconButton icon={Link} size={15} label={on.link ? tr('取消链接') : tr('插入链接')} active={on.link} onClick={() => (on.link ? c().extendMarkRange('link').unsetLink().run() : link())} />
      <IconButton icon={ImagePlus} size={15} label={tr('插入图片')} onClick={() => picker.current!.click()} />
      <IconButton icon={RemoveFormatting} size={15} label={tr('清除格式')} onClick={() => c().unsetAllMarks().clearNodes().run()} />
      <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => { insertImages(editor, [...e.target.files!]); e.target.value = '' }} />
      {menu}
    </div>
  )
}

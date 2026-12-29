import assert from 'node:assert/strict'
import { test } from 'node:test'
import { baseSubject, decodeText, decodeTransfer, htmlToText, makeSnippet, readStructure, unflow } from '../src/core/mime.ts'
import { parseSearch } from '../src/core/search.ts'

const gb = Buffer.from([0xb9, 0xd8, 0xd3, 0xda, 0xb7, 0xc5, 0xbc, 0xd9]) // “关于放假” GBK

test('字符集缺失或写错时仍能正确解码中文', () => {
  assert.equal(decodeText(gb, 'gb2312'), '关于放假')
  assert.equal(decodeText(gb, ''), '关于放假')
  assert.equal(decodeText(gb, 'utf-8'), '关于放假')
  assert.equal(decodeText(Buffer.from('关于放假'), 'us-ascii'), '关于放假')
  assert.equal(decodeText(Buffer.from('关于放假'), 'x-unknown'), '关于放假')
})

test('传输编码', () => {
  assert.equal(decodeTransfer(Buffer.from('=E4=BD=A0=\r\n=E5=A5=BD'), 'quoted-printable').toString(), '你好')
  assert.equal(decodeTransfer(Buffer.from('5L2g\r\n5aW9'), 'base64').toString(), '你好')
})

test('主题去前缀', () => {
  assert.equal(baseSubject('Re: 回复：转发: 教学安排'), '教学安排')
  assert.equal(baseSubject('回复[2]: 通知'), '通知')
  assert.equal(baseSubject('Research plan'), 'Research plan')
})

test('纯文本与摘要', () => {
  assert.equal(htmlToText('<style>p{}</style><p>第一段&nbsp;&amp;</p><p>第二段</p>'), '第一段 &\n第二段')
  assert.equal(makeSnippet('收到，谢谢\n> 原文\n------------------ 原始邮件 ------------------\n旧内容'), '收到，谢谢')
  assert.equal(unflow('hello \nworld\n\nbye'), 'hello world\n\nbye')
})

test('摘要在回复头处结束，不带入未加 > 的旧正文', () => {
  assert.equal(makeSnippet('收到。\r\n  王老师 <teacher@example.invalid> 在 12月2日 周三 9:30 写道：\r\n旧正文'), '收到。')
  assert.equal(makeSnippet('第一段\n 第二段 \n\u200babc@example.invalid 在昨天 写道:旧内容'), '第一段 第二段')
  assert.equal(makeSnippet(htmlToText('<p>已完成</p><div>李同学 &lt;li@example.invalid&gt; 在 9:30 写道：</div><blockquote>旧内容</blockquote>')), '已完成')
  assert.equal(makeSnippet('On Fri, Alex <a@example.invalid> wrote:\nold'), '')
  assert.equal(makeSnippet('附件见下。\n---------- 转发的邮件 ----------\n旧内容'), '附件见下。')
})

test('摘要保留正常叙述、内联答复和字数上限', () => {
  assert.equal(makeSnippet('他在文章中写道：\n  > 引用\n下面是我的回答。'), '他在文章中写道： 下面是我的回答。')
  assert.equal(makeSnippet('联系 教务处 <office@example.invalid> 在周一提交。'), '联系 教务处 <office@example.invalid> 在周一提交。')
  assert.equal(makeSnippet('字'.repeat(205)), '字'.repeat(200))
})

test('正文与附件结构', () => {
  const r = readStructure({
    type: 'multipart/mixed', childNodes: [
      { type: 'multipart/alternative', childNodes: [
        { part: '1.1', type: 'text/plain' },
        { part: '1.2', type: 'multipart/related', childNodes: [
          { part: '1.2.1', type: 'text/html', parameters: { charset: 'gbk' } },
          { part: '1.2.2', type: 'image/png', id: '<logo@x>', encoding: 'base64', size: 400 },
        ] },
      ] },
      { part: '2', type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: '通知.pdf' }, encoding: 'base64', size: 1000 },
    ],
  })
  assert.deepEqual(r.bodies.map((b) => b.part), ['1.2.1'])
  assert.deepEqual(r.attachments.map((a) => [a.part, a.name, a.inline, a.cid]), [['1.2.2', '附件 1.png', true, 'logo@x'], ['2', '通知.pdf', false, null]])
})

test('搜索语法', () => {
  const p = parseSearch('from:张 is:unread "期末 考试" -广告 in:inbox after:2026/01/02 has:attachment 12:30')
  assert.equal(p.scope, 'inbox')
  assert.equal(p.conditions.length, 7)
  assert.match(p.conditions[3].sql, /^NOT /)
  assert.deepEqual(p.conditions[2].args, ['"期末 考试"'])
  assert.deepEqual(p.conditions[6].args, ['"12:30"'])
})

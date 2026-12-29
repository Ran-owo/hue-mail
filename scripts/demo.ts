/** 启动本机测试邮箱（Dovecot + SMTP）并灌入示例邮件，用于在不接触真实账户的情况下运行界面。 */
import { startMailServer } from '../test/mailserver.ts'

const server = await startMailServer(12143, 12587)
const me = 'demo@example.com'
const c = await server.other(me)
const b64 = (s: string) => Buffer.from(s).toString('base64')
const word = (s: string) => `=?utf-8?B?${b64(s)}?=`
const HOUR = 3_600_000

interface M {
  id: string; from: [string, string]; subject: string; html: string; ago: number; refs?: string; to?: string; cc?: string; seen?: boolean; star?: boolean
  file?: [string, number]; files?: [string, number][]; folder?: string; headers?: string[]
}

async function add(m: M) {
  const files = m.files ?? (m.file ? [m.file] : [])
  const date = new Date(Date.now() - m.ago * HOUR)
  const raw = [
    `Message-ID: <${m.id}@demo>`, `From: ${word(m.from[0])} <${m.from[1]}>`, `To: ${m.to ?? `${word('陈老师')} <${me}>`}`, ...(m.cc ? [`Cc: ${m.cc}`] : []),
    `Subject: ${word(m.subject)}`, `Date: ${date.toUTCString()}`, ...(m.refs ? [`In-Reply-To: <${m.refs}@demo>`, `References: <${m.refs}@demo>`] : []), ...(m.headers ?? []),
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=BB', '', '--BB', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(m.html),
    ...files.flatMap(([n, size]) => ['--BB', `Content-Type: application/octet-stream; name="${word(n)}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${word(n)}"`, '', Buffer.alloc(size, 65).toString('base64')]),
    '--BB--', '',
  ].join('\r\n')
  await c.append(m.folder ?? 'INBOX', raw, [...(m.seen ? ['\\Seen'] : []), ...(m.star ? ['\\Flagged'] : [])], date)
}

await c.mailboxCreate('毕业论文')
await c.mailboxCreate('教研室')

await add({ id: 'n1', from: ['教务处', 'jwc@example.com'], subject: '关于期末考试监考安排的通知', ago: 0.4, file: ['2026年秋季学期监考安排表.xlsx', 48200], html: '<p>各位老师：</p><p>本学期期末考试定于 <b>1 月 11 日至 1 月 17 日</b>进行，监考安排见附件。请在本周五前核对自己的场次，如有冲突请直接回复本邮件，我们会协调调换。</p><p>几点提醒：</p><ul><li>开考前 20 分钟到考务办公室领取试卷。</li><li>考场内请将手机调为静音，并统一放在讲台。</li><li>考试结束后当场清点，密封后交回。</li></ul><p>感谢各位老师的支持。</p><p>教务处</p>' })
await add({ id: 'n2', from: ['李思远', 'lisiyuan@stu.example.com'], subject: '论文第三章修改稿，请老师审阅', ago: 5, star: true, files: [['第三章_修改稿_v4.docx', 182000], ['访谈提纲.pdf', 64000]], html: '<p>陈老师好：</p><p>第三章已经按您上次的意见改完了，主要改了抽样方法的说明，并补充了两所学校的访谈数据。</p><p>有一处我不太确定：3.2 节的信度分析放在正文还是附录更合适？想听听您的意见。</p><p>思远</p>', seen: true })
await add({ id: 'n3', from: ['陈老师', me], subject: 'Re: 论文第三章修改稿，请老师审阅', refs: 'n2', to: `${word('李思远')} <lisiyuan@stu.example.com>`, ago: 3, seen: true, folder: 'Sent Messages', html: '<p>思远：</p><p>信度分析留在正文，但压缩到一张表。访谈数据补得很好，注意给受访者编号，不要出现真实姓名。</p>' })
await add({ id: 'n4', from: ['李思远', 'lisiyuan@stu.example.com'], subject: 'Re: 论文第三章修改稿，请老师审阅', refs: 'n2', ago: 1.2, html: '<p>明白了，我今晚就改。受访者已经统一编号为 T01 到 T12。</p><p>另外，周四下午您方便的话，我想当面请教第四章的框架。</p><div class="gmail_quote"><div>陈老师 写道：</div><blockquote type="cite"><p>信度分析留在正文，但压缩到一张表。</p></blockquote></div>' })
await add({ id: 'n5', from: ['图书馆', 'library@example.com'], subject: '您借阅的 3 本图书将于下周到期', ago: 8, html: '<style>.c{background:#f4f1ea;padding:28px;font-family:sans-serif}.b{background:#fff;padding:24px;border-radius:8px}</style><div class="c"><div class="b"><h2 style="color:#7a4b1e;margin:0 0 12px">归还提醒</h2><p>《教育研究方法》《质性研究导论》《课程与教学论》将于 1 月 5 日到期，可在线续借一次。</p><img src="https://example.com/track.png" width="1" height="1"><p><a href="https://example.com/renew">在线续借</a></p></div></div>', headers: ['List-Unsubscribe: <https://example.com/unsub>'] })
await add({ id: 'n6', from: ['王敏', 'wangmin@example.com'], subject: '周三教研室活动改到下午三点', ago: 26, seen: true, cc: `${word('刘畅')} <liuchang@example.com>`, html: '<p>各位老师：</p><p>因会议室冲突，周三的教研室活动改到下午 3 点，地点不变，仍在行政楼 402。</p><p>王敏</p>' })
await add({ id: 'n7', from: ['科研处', 'kyc@example.com'], subject: '省教育科学规划课题申报开始', ago: 30, seen: true, star: true, file: ['申报指南.pdf', 230000], html: '<p>本年度课题申报已启动，校内截止时间为 1 月 20 日，请有意申报的老师提前准备材料。</p>' })
await add({ id: 'n8', from: ['Emily Carter', 'e.carter@example.edu'], subject: 'Workshop programme and travel details', ago: 52, seen: true, html: '<p>Dear Dr Chen,</p><p>Please find the draft programme below. Your session is on Thursday at 10:30.</p><p>Kind regards,<br>Emily</p>' })
await add({ id: 'n9', from: ['网络中心', 'nic@example.com'], subject: '校园网维护通知（周六 0:00 至 6:00）', ago: 75, seen: true, html: '<p>周六凌晨将进行核心设备升级，期间校园网会短暂中断。</p>' })
await add({ id: 'n10', from: ['人事处', 'rsc@example.com'], subject: '年度考核表提交提醒', ago: 98, seen: true, file: ['年度考核登记表.docx', 36000], html: '<p>请于本月底前提交纸质版至行政楼 305。</p>' })
await add({ id: 'n11', from: ['后勤集团', 'hq@example.com'], subject: '教职工餐厅元旦营业时间', ago: 130, seen: true, html: '<p>元旦当天营业时间为 7:00 至 19:00。</p>' })
for (let i = 0; i < 160; i++) {
  await add({ id: `o${i}`, from: [['刘畅', '周凯', '财务处', '学生工作处'][i % 4], `${['liuchang', 'zhoukai', 'cwc', 'xsc'][i % 4]}@example.com`], subject: `${['课程大纲修订', '班级周报', '报销单据补充', '活动场地申请'][i % 4]}（${160 - i}）`, ago: 220 + i * 19, seen: true, html: '<p>请查收，如有问题请联系我。</p>' })
}
await add({ id: 'j1', from: ['中奖通知', 'win@example.top'], subject: '您的账户异常，请立即验证', ago: 9, folder: 'Junk', html: '<p>点击 <a href="https://evil.example/login">https://mail.example.com</a> 验证。</p>' })
await add({ id: 'p1', from: ['赵婷', 'zhaoting@stu.example.com'], subject: '开题报告终稿', ago: 60, folder: '毕业论文', seen: false, html: '<p>老师，终稿已完成。</p>' })
await c.logout()
console.log('ready')

const stop = () => void server.close().then(() => process.exit(0))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)

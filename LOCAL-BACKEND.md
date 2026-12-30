# Hue Mail 科研后端 · 本地交接

本地工作树为 `D:\HUE-Mail` 的 `backend` 分支，基线为 `67972cd`。桌面端 1.4.1，Android 2.2（versionCode 8）。本轮仅本地开发。公开仓库历史、可见性和旧下载链接未调整。安卓分发文件只从本地 Git 索引移除，磁盘原件仍在。

## 使用与联调

应用首次运行会自动迁移 SQLite。旧版 V2 数据库和早期 V3 数据库均走 `migrationV3`，补齐后标为 `user_version=4`，保留已有事件与待发修改，重新扫描旧同步目录。真实数据试运行前应在退出应用后备份数据目录，回退时使用原备份。

### 前端接入

`src/shared/research.ts` 定义 AtlasApi、ResearchTodo、Deadline 等类型。`src/shared/types.ts` 的 Api 包含同步开关、状态、课题和待办。接口经主进程和 preload 暴露。课题空间中选择的课题用于同一窗口内的目标期刊、收藏和 PDF，默认使用「投稿资料」。

| 组件属性 | 传入内容 |
| --- | --- |
| JournalAtlas.loadPublishers | window.hueResearch.listJournals |
| JournalAtlas.onPinTargetJournal | 捕获当前账号和课题，调用 pinTargetJournal |
| PaperSearch.searchPapers | window.hueResearch.searchPapers |
| PaperSearch.savePaperPdf | window.hueResearch.savePaperPdf |
| PaperSearch.onBookmarkPaper | 捕获当前账号和课题，调用 saveBookmark |
| onSearchJournal / initialJournal | 前端切到检索页并携带期刊的 issn 和 name |
| onOpenSubmissionSite / onOpenBuiltInWeb | 前端复用原有 researchWeb 隔离浏览视图 |
| onComposeRequestCode | 前端复用写信草稿，发送前让用户确认 |

```ts
// accountId 来自当前邮箱，project 取用户选中的课题名。调用前检查两者。
const api = window.hueResearch
const { listJournals: loadPublishers, searchPapers, savePaperPdf } = api
const onBookmarkPaper = async (item: PaperSearchItem) => {
  await api.saveBookmark({accountId, project, kind: 'paper', paperId: item.id,
    title: item.title, url: item.landingUrl, doi: item.doi, venue: item.venue})
}
const onPinTargetJournal = async (journal: JournalNode) => {
  await api.pinTargetJournal(accountId, project, journal)
}
const saved = await api.listBookmarks(accountId, project)
const targets = await api.listTargetJournals(accountId, project)
```

主进程目录和 Android 题录共 6 组 15 刊。暂不展示仅能确认 HTTP 投稿地址的《中国电机工程学报》，保留已存题录。分区提示与投稿入口需定期由维护者核对。目标刊写入时由主进程按 ID 重查目录。检索支持 DOI、关键词、ISSN、yearFrom、yearTo、minCitations、排序与来源。单源预算 9 秒，含排队与响应读取。按期刊筛选时走 OpenAlex，arXiv 返回限制说明。请展示返回值的 `warnings`，避免把限流误报成“没有论文”。OpenAlex 密钥可选，启动主进程前通过环境变量 `OPENALEX_API_KEY` 提供。检索条件会发给选中的服务。Scholar 只生成链接。缓存位于主进程内存，最长 5 分钟。

开放 PDF 经 HTTPS 下载，逐跳检查地址，单文件上限 50 MiB。保存到原有本机课题文件库，同名文件自动避让。返回 `savedPath`、`fileName`、`size`。桌面下载的 PDF 不自动上传。浏览器登录态及密钥不进同步目录。

### 科研同步

默认关闭，按设备和账号分别启用，仅供主域 `@hue.edu.cn` 且使用官方 IMAP TLS（imap.exmail.qq.com，993）的账号。桌面在「科研箱 → 科研待办」开启，Android 在「科研 → 科研同步」开启。学校账号的普通邮件列表隐藏专用目录，网页端或其他客户端仍可能显示。**服务器中的同步记录没有端到端加密。** 标题、备注、课题、时间、邮件标识、收藏发件人、主动速传内容、收藏论文元数据和目标刊可被具有相应邮箱访问权限的人读取。请勿在备注里粘贴敏感正文。关闭开关保留本地及服务器历史，删除待办只追加删除标记。

```ts
const status = await window.hueResearch.syncStatus(accountId)
// 用户明确开启后执行
await window.hue.call('setHueSyncEnabled', accountId, true)
await window.hue.call('createResearchProject', accountId, '光储预测')
const task = await window.hue.call('saveResearchTodo', {
  accountId, project: '光储预测', title: '提交返修稿',
  deadlineText: '2027-05-01 17:00 America/New_York',
  // 有来源邮件时提供真实 messageId 或该账户下的本机会话 threadId
})
await window.hueResearch.syncNow(accountId)
```

`syncNow` 立即请求一轮正常同步，返回时网络任务可能尚未完成。刷新 `syncStatus` 检查 enabled、pending、lastSync 和 error。pending 是本地待发送的对象数，可包含开关关闭期间所做的修改。无账号的待办只在本机保存。原 researchTodos 接口保留跨账号汇总行为，单账号界面需按 accountId 过滤。先用 `parseDeadline` 预览时间再保存。优先传 deadlineText，dueTimezone 可指定缺省时区，兼容 timeZone。

Android 端使用底部右侧「科研」。记住登录的校园账号可以在不开启同步时使用本地课题与待办。点「科研同步」可另行开启。登录授权失效时保留加密科研记录并关闭同步，重新登录后可恢复。支持手动同步、新建和勾选待办、查看目标期刊和收藏，邮件详情 → 更多 → 转为科研待办可关联原信。刷新邮件及已开启的新邮件提醒任务会尝试同步。新增待办先写本机，离线时保留至下次能连接服务器。退出账号会清除本机该账号的记录，未上传的改动也会丢失。安卓端支持 DOI 收藏和选择目标期刊，暂不提供完整论文检索页。课题页可切换课题、查看关联邮件标识并解除关联。

## HueSync v1 约定

- 两端分别用 TypeScript 和 Java 定义 `SyncTransport`，接口包含账号标识、按游标拉取一页和追加一条记录。当前适配器为 `ImapSyncTransport`。未来替换传输实现时复用合并、校验和持久化逻辑。仓库已有的 Cloudflare 代理没有接入同步。
- 复用名为 `HueMail-Sync` 的目录，优先根目录同名路径。首次缺少时按邮箱层级在“其他文件夹”下或根目录创建。按 UID 拉取、APPEND 已读记录，用户修改后防抖 4 秒。同步不通过 SMTP 发信。两个客户端在校园邮箱文件夹列表与未读计数中隐藏此目录。
- MIME 头含 `X-Hue-Sync-Version: 1`、`X-Hue-Sync-Type: ops|capture|snapshot`、`X-Hue-Device-Id`、`X-Hue-Updated-At`，兼容旧 `X-HueSync: 1`。正文为 Base64 封装的 UTF-8 JSON，单条操作最多 32 KiB。字段为 v、account、deviceId、eventId、kind、id、updatedAt、data。支持 project、todo、project_thread（内部 link）、favorite_sender、bookmark、target、capture。data 为 null 表示删除。软删除课题不会级联删除任务和文件。
- 手机主动选择单个文件（原始内容不超过 10 MiB）或 HTTPS 链接。桌面按账号与事件 UUID 去重，链接保存为文本，文件采用安全文件名，不自动打开。速传不参加快照，原始记录会占用邮箱配额。Android 的加密科研文件有 16 MiB 总容量限制，大文件需等上一条上传成功再添加。
- 桌面每累计超过 60 条 ops 会合并最多 64 条并保留删除标记。仅在 UIDPLUS、同一 UIDVALIDITY、取得 APPENDUID、快照成功回读且内容一致时才按受覆盖的 UID 清理。无 UIDPLUS 时保留旧操作，绝不对整个邮箱执行普通 EXPUNGE。快照及速传记录保留。
- 以账号、kind、id 为键，比较 updatedAt 的 UTC 毫秒值，相同时依次按 deviceId 和 eventId 的字典序取较大者。删除标记保留以抵抗旧事件重放。同一对象离线多次编辑合并为最新待发版本。设备时钟需准确，过度超前的事件会被忽略。
- 设备、事件和待办用随机 UUID。课题、邮件关联、收藏和目标刊用确定性 UUIDv8。依次将小写账号、kind、课题名和可选标识做 NFC 规范化，以 NUL 连接，对 UTF-8 做 SHA-256，取前 16 字节设置版本与变体位。可选标识分别为 Message-ID、小写 DOI 或 paperId、journalId。保留 Message-ID 本地部分大小写，仅域名小写。无可信 ID 时不依据标题猜测原信。IMAP UID 和本地数值 ID 不用于跨设备认信。
- 游标为 UIDVALIDITY 和最后处理的 UID。代次变化从头重放。每页最多跨 64 个 UID，每轮最多拉 8 页、上传 64 条修改，后续轮次继续。SQLite 事务和 Android Keystore 加密的独立原子文件保存游标和待同步状态。失败后可重试，重复事件通过相同版本消重。
- 归档优先采用服务器的 Archive 特殊用途标记，其次按 Archive、归档、Archives、已归档、归档邮件顺序查找。同优先级按完整路径排序。无匹配时第一次实际归档才创建“归档”。保留原有目录和历史邮件。
- 时间保存原文、UTC 毫秒、时区、是否仅日期。支持 IANA 时区、UTC 偏移、北京时间和 AoE。未指定时区默认 Asia/Shanghai，仅日期按当地 23:59:59。夏令时跳过或重复的本地时刻需给出明确偏移。旧版备注保留截止原文时尝试恢复，不能可靠解析则保留原文、待确认时间。

## 本地复验

本轮使用 Node 26.14.0、JDK、Python 3、OpenSSL、keytool、Android SDK 35 和构建工具。互测首次运行从 Maven Central 取 `org.json 20250517` 并核对 SHA-256，也可用 JSON_JAR 指向对应的本地文件。

```bash
npm run build
npm run test:local
npm run test:interop
(cd android && python3 tests/test.py && bash tests/refresh/run.sh)
(cd android && bash build.sh)
```

| 项目 | 此次结果 |
| --- | --- |
| 桌面端 | `npm run typecheck`、`npm run build`、`npm run test:local` 均退出 0。59 项通过，失败、跳过、取消均为 0，用时 13785.5023 ms |
| 双端互通 | `python test/interop.py` 退出 0。回环 TLS IMAP，6 次独立连接，16 次 APPEND，含 10 MiB 合成文件、链接、61 条操作压缩和新手机仅从快照恢复 |
| Android | `python android/tests/test.py` 退出 0，含 IMAP、SMTP、错误证书拒绝和缓存测试。SpringProbe、PhaseProbe、DockProbe 通过。Windows 下按 build.sh 等价步骤使用 Android SDK 35 和 JBR 25 编译，zipalign 和 APK v2、v3 验签通过，使用一次性测试签名 |
| 尚未实测 | 真实腾讯企业邮、邮箱配额和限频、真机 Keystore、后台限制与安装覆盖、线上检索与真实全文下载、逐刊登录及投稿。未运行额外的 Dovecot 套件 |

## 核对依据

检索参数参照 [OpenAlex 筛选文档](https://help.openalex.org/api/filtering/) 和 [arXiv API 手册](https://info.arxiv.org/help/api/user-manual.html)。期刊目录中的 submissionUrl 指向各刊投稿入口或作者指南，投稿清单用于自查，实际要求以当期页面为准。可复核 [IEEE Sensors Journal](https://ieee-sensors.org/ieee-sensors-journal/for-authors/)、[Applied Energy](https://www.sciencedirect.com/journal/applied-energy/publish/guide-for-authors)、[Nature Energy](https://www.nature.com/nenergy/submission-guidelines)、[PACM HCI](https://cscw.acm.org/2027/submit/)、[Science](https://www.science.org/content/page/science-information-authors)、[教育研究](https://jyyj.cnaes.edu.cn/post/2)。[中国电机工程学报的征稿说明](https://epjournal.csee.org.cn/zh/news/502679/)列出的投稿地址为 HTTP。

## 本轮文件清单

路径相对 D:\HUE-Mail。下列清单包括本说明。Research.tsx、JournalAtlas.tsx、PaperSearch.tsx 以接力时未提交的前端为基础增量适配。test/paper-search.test.ts 为本轮新建。

- `.gitignore`
- `LOCAL-BACKEND.md`
- `android/README.md`
- `android/app/src/main/java/io/localmail/huemail/HueSync.java`
- `android/app/src/main/java/io/localmail/huemail/ImapSyncTransport.java`
- `android/app/src/main/java/io/localmail/huemail/MailActivity.java`
- `android/app/src/main/java/io/localmail/huemail/Mailbox.java`
- `android/app/src/main/java/io/localmail/huemail/ResearchPanel.java`
- `android/app/src/main/res/raw/journals.tsv`
- `android/tests/HueSyncInterop.java`
- `package.json`
- `src/core/db.ts`
- `src/core/deadline.ts`
- `src/core/engine.ts`
- `src/core/folder-policy.ts`
- `src/core/hue-sync.ts`
- `src/core/imap-sync-transport.ts`
- `src/core/research-store.ts`
- `src/core/threads.ts`
- `src/main/journal-catalog.ts`
- `src/main/main.ts`
- `src/main/paper-library.ts`
- `src/main/paper-pdf.ts`
- `src/main/paper-search.ts`
- `src/main/preload.ts`
- `src/main/research.ts`
- `src/renderer/ui/JournalAtlas.tsx`
- `src/renderer/ui/PaperSearch.tsx`
- `src/renderer/ui/Research.tsx`
- `src/renderer/ui/ResearchMail.tsx`
- `src/shared/research.ts`
- `src/shared/types.ts`
- `test/atlas.test.ts`
- `test/hue-sync.test.ts`
- `test/interop.py`
- `test/interop.ts`
- `test/paper-search.test.ts`

### 仅从 Git 索引移除，未删除磁盘文件

- `android/downloads/hmail-2.1.apk`
- `android/downloads/hmail-2.2.apk`
- `android/downloads/hmail-Source-2.1.zip`
- `android/downloads/hmail-Source-2.2.zip`

### 本轮开始前已有改动，保持原样

- `src/renderer/main.tsx`
- `src/renderer/store.ts`
- `src/renderer/styles/journal-atlas.css`

### 本地验收产物

以下产物均在 Git 忽略目录 `.agent_tmp/hue-v1/` 中。测试程序仅使用合成数据与本地回环网络。

- `acceptance-typecheck.log`、`acceptance-build.log`、`acceptance-test-local.log`
- `interop.log`、`android.log`、`SpringProbe.log`、`PhaseProbe.log`、`DockProbe.log`
- `build-android.py`、`apk.log`、`apk-v1/test.apk` 及中间编译产物。此 APK 包名与原应用一致，测试密钥已销毁，可能无法覆盖既有安装。请保留原客户端与本机数据。

# Hue Mail 科研后端 · 本地交接

本地基线取自 Ran-owo/hue-mail 的 ed621a903015050db44f9c2115f558b46cf61115，源树为 4575c340b78896891e2b4fca155a784f555a6497。桌面端为 1.4.1，该提交已经在 `android/` 下包含 2.2 源码（versionCode 8）。这份改动直接沿用该目录，不包含 3.0，也不含旧安装包和签名材料。未发布、未推送，保留原仓库的许可证文件。本轮未改 `src/renderer/`。

## 使用与联调

压缩包中有完整工作树和针对上述基线的 Git 补丁。使用已有桌面仓库且前端正在改动时，优先在本地开发分支检查补丁。已经使用包内完整源码时无需再次应用补丁。

```bash
git apply --check ../Hue-Mail-backend.patch
git apply ../Hue-Mail-backend.patch
npm ci
npm run build
```

桌面端升级时会将 SQLite 结构迁至第 3 版。用真实数据试运行前，请在应用完全退出后留存原数据目录副本。恢复旧版时使用原副本，避免混用新旧版数据库。

### 前端接入

`src/shared/research.ts` 定义 AtlasApi、ResearchTodo、Deadline 等类型。`src/shared/types.ts` 的 Api 包含同步开关、状态、课题和待办。接口经主进程和 preload 暴露，给定的 JournalAtlas、PaperSearch 两个组件已在隔离目录验证 Props 兼容性。界面挂载、切换标签、按钮状态与反馈留给前端。

| 组件属性 | 传入内容 |
| --- | --- |
| JournalAtlas.loadPublishers | window.hueResearch.listJournals |
| JournalAtlas.onPinTargetJournal | 捕获当前账号和课题，调用 pinTargetJournal |
| PaperSearch.searchPapers | window.hueResearch.searchPapers |
| PaperSearch.savePaperPdf | window.hueResearch.savePaperPdf |
| PaperSearch.onBookmarkPaper | 捕获当前账号和课题，调用 bookmarkPaper |
| onSearchJournal / initialJournal | 前端切到检索页并携带期刊的 issn 和 name |
| onOpenSubmissionSite / onOpenBuiltInWeb | 前端复用原有 researchWeb 隔离浏览视图 |
| onComposeRequestCode | 前端复用写信草稿，发送前让用户确认 |

```ts
// accountId 来自当前邮箱，project 取用户选中的课题名。调用前检查两者。
const api = window.hueResearch
const { listJournals: loadPublishers, searchPapers, savePaperPdf } = api
const onBookmarkPaper = async (item: PaperSearchItem) => {
  await api.bookmarkPaper(accountId, project, item)
}
const onPinTargetJournal = async (journal: JournalNode) => {
  await api.pinTargetJournal(accountId, project, journal)
}
const saved = await api.listBookmarks(accountId, project)
const targets = await api.listTargetJournals(accountId, project)
```

首批目录取自提供的组件数据，共 4 组 14 刊。分区提示与投稿入口需定期由维护者核对。目标刊写入时由主进程按 ID 重查目录。检索支持 DOI、关键词、年份、排序与来源。按期刊筛选时走 OpenAlex，arXiv 返回限制说明。请展示返回值的 `warnings`，避免把限流误报成“没有论文”。OpenAlex 密钥可选，启动主进程前通过环境变量 `OPENALEX_API_KEY` 提供。检索条件会发给选中的服务。Scholar 只生成链接。缓存位于主进程内存，最长 5 分钟。

开放 PDF 经 HTTPS 下载，逐跳检查地址，单文件上限 32 MiB。保存到原有本机课题文件库，同名文件自动避让。返回 `savedPath`、`fileName`、`size`。PDF 文件、浏览器登录态及密钥不进同步目录。

### 科研同步

默认关闭，按设备和账号分别启用，仅供主域 `@hue.edu.cn` 且使用官方 IMAP TLS（imap.exmail.qq.com，993）的账号。请在界面解释数据范围并让用户主动开启。学校账号的普通邮件列表隐藏专用目录，网页端或其他客户端仍可能显示。**服务器中的同步记录没有端到端加密。** 标题、备注、课题、时间、邮件标识、收藏论文元数据和目标刊可被具有相应邮箱访问权限的人读取。请勿在备注里粘贴敏感正文。关闭开关保留本地及服务器历史，删除待办只追加删除标记。

```ts
const status = await window.hue.call('hueSyncStatus', accountId)
// 用户明确开启后执行
await window.hue.call('setHueSyncEnabled', accountId, true)
await window.hue.call('createResearchProject', accountId, '光储预测')
const task = await window.hue.call('saveResearchTodo', {
  accountId, project: '光储预测', title: '提交返修稿',
  deadlineText: '2027-05-01 17:00 America/New_York',
  // 有来源邮件时提供真实 messageId 或该账户下的本机会话 threadId
})
await window.hue.call('syncResearch', accountId)
```

`syncResearch` 触发一轮正常同步，返回时网络任务可能尚未完成。刷新 `hueSyncStatus` 检查 enabled、pending、lastSync 和 error。pending 是本地待发送的对象数，可包含开关关闭期间所做的修改。无账号的待办只在本机保存。原 researchTodos 接口保留跨账号汇总行为，单账号界面需按 accountId 过滤。先用 `parseDeadline` 预览时间再保存。优先传 deadlineText，timeZone 可指定缺省时区。

Android 端使用底部右侧「科研」。记住登录的校园账号可以在不开启同步时使用本地课题与待办。点「科研同步」可另行开启。登录授权失效时保留加密科研记录并关闭同步，重新登录后可恢复。支持手动同步、新建和勾选待办、查看目标期刊和收藏，邮件详情 → 更多 → 转为科研待办可关联原信。刷新邮件及已开启的新邮件提醒任务会尝试同步。新增待办先写本机，离线时保留至下次能连接服务器。退出账号会清除本机该账号的记录，未上传的改动也会丢失。安卓端支持 DOI 收藏和选择目标期刊，暂不提供完整论文检索页。课题页可切换课题、查看关联邮件标识并解除关联。

## HueSync v1 约定

- 两端分别用 TypeScript 和 Java 定义 `SyncTransport`，接口包含账号标识、按游标拉取一页和追加一条记录。当前适配器为 `ImapSyncTransport`。未来替换传输实现时复用合并、校验和持久化逻辑。仓库已有的 Cloudflare 代理没有接入同步。
- 复用名为 `HueMail-Sync` 的目录，优先根目录同名路径。首次缺少时按邮箱层级在“其他文件夹”下或根目录创建。只读 EXAMINE、按 UID 拉取、APPEND 已读记录。同步代码不向他人发信，不修改既有事件，不清理邮箱历史。目录会占用邮箱配额。
- 邮件头带 `X-HueSync: 1` 和 `Content-Transfer-Encoding: base64`，内容为 UTF-8 JSON。每封最多 32 KiB。字段有 v=1、account、deviceId、eventId、kind、id、updatedAt、data。kind 可为 project、todo、link、bookmark、target。data=null 代表删除，当前不支持删除课题。接收时按账号、版本、字段、长度和时间校验。
- 以账号、kind、id 为键，比较 updatedAt 的 UTC 毫秒值，相同时依次按 deviceId 和 eventId 的字典序取较大者。删除标记保留以抵抗旧事件重放。同一对象离线多次编辑合并为最新待发版本。设备时钟需准确，过度超前的事件会被忽略。
- 设备、事件和待办用随机 UUID。课题、邮件关联、收藏和目标刊用确定性 UUIDv8。依次将小写账号、kind、课题名和可选标识做 NFC 规范化，以 NUL 连接，对 UTF-8 做 SHA-256，取前 16 字节设置版本与变体位。可选标识分别为 Message-ID、小写 DOI 或 paperId、journalId。保留 Message-ID 本地部分大小写，仅域名小写。无可信 ID 时不依据标题猜测原信。IMAP UID 和本地数值 ID 不用于跨设备认信。
- 游标为 UIDVALIDITY 和最后处理的 UID。代次变化从头重放。每页最多跨 64 个 UID，每轮最多拉 8 页、上传 64 条修改，后续轮次继续。SQLite 事务和 Android Keystore 加密的独立原子文件保存游标和待同步状态。失败后可重试，重复事件通过相同版本消重。
- 归档优先采用服务器的 Archive 特殊用途标记，其次按 Archive、归档、Archives、已归档、归档邮件顺序查找。同优先级按完整路径排序。无匹配时第一次实际归档才创建“归档”。保留原有目录和历史邮件。
- 时间保存原文、UTC 毫秒、时区、是否仅日期。支持 IANA 时区、UTC 偏移、北京时间和 AoE。未指定时区默认 Asia/Shanghai，仅日期按当地 23:59:59。夏令时跳过或重复的本地时刻需给出明确偏移。旧版备注保留截止原文时尝试恢复，不能可靠解析则保留原文、待确认时间。

## 本地复验

环境使用 Node 24、JDK、Python 3、OpenSSL、keytool、Android SDK 35 和构建工具。互测首次运行从 Maven Central 取 `org.json 20250517` 并核对 SHA-256，也可用 JSON_JAR 指向对应的本地文件。

```bash
npm run build
npm run test:local
npm run test:interop
(cd android && python3 tests/test.py && bash tests/refresh/run.sh)
(cd android && bash build.sh)
```

| 项目 | 此次结果 |
| --- | --- |
| 桌面构建、类型检查、所给组件的接口兼容检查 | 通过，未修改桌面渲染层 |
| 本地测试 | 50 项通过，含旧库升级、归档、冲突、离线重试、限流与 PDF 保存 |
| 双端传输 | 本地 TLS IMAP 服务，4 次独立连接、10 条追加，含手机端收藏论文和新增目标期刊。桌面创建、安卓勾选和新增、桌面回读再删除、安卓重启回读通过 |
| Android | IMAP/SMTP 回环、错误证书拒绝、v1/v2 缓存、60/120/144 Hz 动画数值模拟通过。测试 APK 构建及签名校验通过，临时测试签名不能保证覆盖已安装版本 |
| 尚未实测 | 真实校邮、Windows 和安卓设备实机联调。OpenAlex、arXiv 在线试查均遇到 HTTP 429，已用固定响应测试解析及降级。额外 Dovecot 套件因环境不允许创建 Unix 套接字未运行 |

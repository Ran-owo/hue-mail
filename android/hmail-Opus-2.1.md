# hmail 2.1 前端接入说明

这份工程直接运行在 Android 上。请在保留现有邮件协议、账号与存储代码的前提下重做界面。源码根目录为 app/src/main/java/io/localmail/huemail，包名为 io.localmail.huemail。现有类大多为包内可见，新页面或适配器放在同一包即可复用。现版未启动中转服务或暴露 HTTP 接口。

## 分层

| 代码 | 职责 | 接入方式 |
| --- | --- | --- |
| Mailbox.java | 单账号 IMAP、SMTP、分页、搜索、读信、附件、草稿与移动 | 每个账号持有独立实例。一个实例只在一个串行后台执行器上使用，切换时关闭旧连接。勿将凭据写入日志或路由参数。 |
| MailRules.java | 本地教务、快递、验证码标签，数字码提取，新邮件游标 | 用 category、code 和 Delta，不需要额外服务。 |
| SessionPolicy.java | 判断首次启动、缓存恢复、认证失败和重试 | 在构造登录页之前先完成 start 判断。 |
| Vault.java | 多账号授权信息读写和旧版记录兼容 | accounts 返回已保存账号，第一项为优先恢复账号。save 保存并置前，remove 只移除指定账号。 |
| MailSnapshot.java、OfflineStore.java | 收件箱记录、已看正文、置顶、账号专属加密文件 | replace、remember、toggle 更新快照。后台加载、写入，退出时清除。 |
| NewMailJob.java | Android 定时检查、渠道、通知与去重 | 保留清单里的服务声明。用户授权后用 notificationPage 建基准，再调 enable。退出只调用对应账号的 disable。 |
| MailActivity.java | 连接上述模块的页面控制器、后台任务、样例邮箱和系统文件选择器 | 重做页面时先保留编排代码，逐步将回调迁到自己的状态管理中。 |
| Screen、Glass、Press、Symbol | 主题、玻璃渲染、按压、图标 | 可以独立替换，服务端接口不依赖这些类。 |

## 启动与消息流

1. 入口使用 startup，先展示启动状态。后台读取 Vault 和当前账号的 OfflineStore。没有可用保存记录才创建登录表单。用户未勾选记住登录时不会留存授权码。
2. 存在缓存时走 CACHED，直接展示只读列表并调用 syncCached。连接成功后通过 acceptSync 切换为服务器返回的 Item。已有打开的阅读页时等关闭后再切换。只有保存信息而无缓存时走 CONNECTING。连接失败保留重试入口，明确认证失败清理对应账号并登录。
3. MailActivity.task 在单线程池处理请求，使用版本号忽略失效结果。不要在主线程进行 IMAP、SMTP 或文件加密。外观切换时保留阅读位置和正在编辑的内容。不要将口令、正文或附件写进保存页面状态的 Bundle。
4. 通过 list(folder,limit) 取最近若干封，limit 每次增加 PAGE。search(folder,query,limit) 搜索邮件头。moreFolders 发现自定义文件夹，badge 获取服务器数量。星标是虚拟视图，操作使用每封邮件原始文件夹。列表摘要通过有界 PEEK 批量取样，缺失时回退到发件信息。
5. 阅读页用 openAndRead(item)。Body.seen 是服务器已读写入结果。失败时仍可显示已获取的正文。flag(item,false,false) 标为未读，flag(item,true,true) 添加星标。open(item) 用于只读场景。save(item,file,stream) 要求附件来自这一封邮件。不要从离线缓存伪造可写 Item。
6. batch(items,action,dest) 支持 READ、UNREAD、STAR、UNSTAR、MOVE。先检查账号范围、文件夹、UID 和 UIDVALIDITY，去重后逐封执行。BatchResult 记录 requested、completed、skipped、failure。失败后刷新并展示已确认数量，不自动重放。移动优先使用 MOVE，其次使用 UIDPLUS 限定单封清除，缺少两项能力时保留原邮件。
7. 写信绑定 Mailbox.Outgoing，地址先用 addresses 校验，附件按 names、parts 成对添加。reply(item,me,all) 设置回复目标和引用关系，全部回复会排除本人、重复地址和密送。draft(out) 只存草稿。用户核对后才能 send(out)。连接超时不得盲目重发。
8. 分类仅对已加载数据生效，邮件不会被自动移动。置顶随本地快照保存，星标才是服务器端状态。点击复制按钮才向剪贴板写入验证码。预览账号只操作内存样例，不能调用 send、draft 或后台检查。

## 复测

- 在项目根目录运行 python3 tests/test.py。脚本自建回环 TLS 服务与临时测试信任库，模拟 MOVE、仅 UIDPLUS、缺少两项能力三类服务器。不会连接校园账号。测试覆盖首启判断、缓存编解码、提醒去重、分类与数字码、IMAP 收信、失败时读取、账号隔离、批量中止、SMTP 密送和附件等。
- 用 bash build.sh 构建。自行打包请使用自己的测试签名，原签名私钥不在交接包中。签名不同不能覆盖原安装包，建议用空白模拟器联调。
- 设备测试使用独立的 tests/device/build.sh。先给两个构建脚本配置相同的 SIGN_STORE 和 KEY_PASS，再在空白测试模拟器安装主 APK 及 out/hmail-checks.apk。测试包用 adb install -t 安装。安卓 13 及以上先为测试应用授权通知。运行 adb shell am instrument -w io.localmail.huemail.checks/io.localmail.huemail.DeviceChecks。测试检查 Android Keystore 账号隔离、离线存取和后台任务注册与取消。测试专用 APK 不参与正式打包。
- 回归时重点检查首次启动、保存后重启、无网络、授权被拒绝、切账号后操作旧邮件、邮件列表左右滑动、长按多选、开信自动已读和改回未读、主题切换、附件选择取消以及发信确认。真实邮箱权限、真机后台送达和厂商省电策略仍需单独联调。

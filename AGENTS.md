# Hue Mail

面向湖北第二师范学院邮箱（腾讯企业邮）的 Windows 邮件客户端。Electron + React + TypeScript + 内置 SQLite（`node:sqlite`）。界面文字和报错一律用中文。

## 分工

| 分支 | 负责范围 |
| --- | --- |
| `backend` | `src/core`、`src/main`、`test`、`scripts`、`build`、`package.json` |
| `frontend` | `src/renderer` |

- `src/shared/types.ts` 是两边的接口约定，改动时在提交说明里写清楚。
- 新增引擎接口要改三处：`types.ts` 的 `Api`、`engine.ts`、`main.ts` 的 `engineMethods` 名单。
- 界面引用了 `src/core/mime.ts` 的 `escapeHtml`，不要改名或移走。
- 主进程和预加载脚本由 `scripts/build-main.mjs` 打包成 `dist/main.cjs`、`dist/preload.cjs`，依赖已打进去，安装包不需要带 `node_modules`。

## 命令

- `npm ci`：安装依赖。Electron 本体没装上时运行 `npx install-electron`。
- `npm test`：引擎测试，会启动本机 Dovecot 和测试 SMTP，需要系统装有 Dovecot 2.4。
- `npm run build`：类型检查并构建到 `dist/`。
- `node scripts/demo.ts`：启动演示邮箱。登录用完整地址 `demo@example.com`，密码 `test-pass`，收信 `127.0.0.1:12143`，发信 `127.0.0.1:12587`。登录页会给不带 @ 的用户名补上 `@hue.edu.cn`。
- `npm run dist`：打 Windows 包。electron-builder 的配置还没写。

Linux 上没有系统密钥环时 `safeStorage` 不可用，登录会失败。调试时可在主进程调用 `safeStorage.setUsePlainTextEncryption(true)`，不要写进产品代码。

## 邮件服务器

- 收信 `imap.exmail.qq.com:993`，发信 `smtp.exmail.qq.com:465`。
- `mail.hue.edu.cn` 和 `imap.hue.edu.cn` 的证书与域名不符，不要使用，也不要为此关闭证书校验。
- 开启“安全登录”的账号必须使用客户端专用密码。
- 除 localhost 外，连接必须加密（`imap.ts` 的 `mustEncrypt`）。

## 后端待办

1. 打包：配置 electron-builder，产出安装版和便携版，在 Windows 上安装并运行。目前从未在 Windows 上运行过。
2. 真实账号：验证登录、首次同步、收发，以及“已发送”会不会出现两份。目前只用本机测试服务器验证过。密码由用户自己输入，不要写进仓库。
3. mailto：在安装时注册到 Windows“默认应用”。现在 `main.ts` 只调用了 `setAsDefaultProtocolClient`。
4. 摘要：`mime.ts` 的 `makeSnippet` 会带出“某某 <地址> 在 … 写道：”之后的引用，应去掉，并补单元测试。
5. 密码加密不可用时，界面直接显示 Electron 的英文报错，改成中文提示。
6. 附件缓存（`engine.ts` 的 `cacheDir`）没有上限，需要清理策略。

## 前端待办

- 在 Windows 上检查：系统通知、托盘、任务栏未读角标、窗口按钮、半透明背景。
- 补测打印，以及从文件管理器拖入附件。

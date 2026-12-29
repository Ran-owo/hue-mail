import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

// 直接使用 CLI 并继承终端，避免 Windows 受限环境禁止 esbuild 服务所需的命名管道。
const cli = createRequire(import.meta.url).resolve('esbuild/bin/esbuild')
const windows = process.platform === 'win32'
execFileSync(windows ? process.execPath : cli, [
  ...(windows ? [cli] : []), 'src/main/main.ts', 'src/main/preload.ts',
  '--bundle', '--platform=node', '--format=cjs', '--target=node24', '--external:electron',
  '--minify', '--legal-comments=none', '--log-level=warning', '--outdir=dist', '--out-extension:.js=.cjs',
], { stdio: 'inherit' })

import { copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { build, Platform, Arch } from 'electron-builder'
import { getMakeNsisPath } from 'app-builder-lib/out/toolsets/windows.js'
import pkg from '../package.json' with { type: 'json' }

// Windows 的 cmd 包装器会丢失含空格的 NSIS 版本信息引号，直接使用同一工具包的编译器。
if (process.platform === 'win32' && !process.env.ELECTRON_BUILDER_NSIS_DIR) {
  const compiler = await getMakeNsisPath(pkg.build.toolsets.nsis)
  const bundle = dirname(compiler.path)
  const windows = join(bundle, 'windows')
  // 指定 NSIS 目录后，便携版也会从该目录查找工具包自带的辅助程序。
  copyFileSync(join(bundle, 'elevate.exe'), join(windows, 'elevate.exe'))
  process.env.ELECTRON_BUILDER_NSIS_DIR = windows
}

// 交接目录可能带有 Windows 低完整性标签，NSIS 和 Electron 都需要可信的可执行文件目录。
const config = process.platform === 'win32'
  ? { directories: { output: join(process.env.LOCALAPPDATA, 'HueMailBuild', 'release') } }
  : {}
await build({ config, targets: Platform.WINDOWS.createTarget(null, Arch.x64), publish: 'never' })

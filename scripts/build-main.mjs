import { build } from 'esbuild'

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], minify: true, legalComments: 'none', logLevel: 'warning' }
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' })
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' })

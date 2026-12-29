// Build the shippable kernel: dist/hearth.mjs (single file) + dist/skills + dist/package.json.
// Uses the esbuild already vendored by the NoefLare project; no network needed.
import {createRequire} from 'node:module'
import {cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const esbuildCandidates = [
  join(root, '../node_modules/esbuild/lib/main.js'),
  join(root, '../../node_modules/esbuild/lib/main.js'),
]
const esbuildPath = esbuildCandidates.find(p => existsSync(p))
if (!esbuildPath) throw new Error('esbuild not found')
const {build} = await import(pathToFileURL(esbuildPath).href)
const out = join(root, 'dist')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
rmSync(out, {recursive: true, force: true})
mkdirSync(out, {recursive: true})

const result = await build({
  entryPoints: [join(root, 'src/cli/noe.ts')],
  outfile: join(out, 'hearth.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: 'linked',
  legalComments: 'eof',
  metafile: true,
  banner: {js: `// Hearth ${pkg.version} — NoefLare agent kernel. Bundled with cordis (MIT), cosmokit (MIT).\nimport {createRequire as __hearthRequire} from 'node:module'; const require = __hearthRequire(import.meta.url);`},
})
cpSync(join(root, 'skills'), join(out, 'skills'), {recursive: true})
await build({
  entryPoints: [join(root, 'web/hearth-web.ts')],
  outfile: join(out, 'hearth-web.js'),
  bundle: true, platform: 'browser', format: 'esm', target: ['safari17'],
  banner: {js: `// Hearth ${pkg.version} — WebView client for noe/1.`},
})
mkdirSync(join(out, 'mcp'), {recursive: true})
for (const mcpName of ['feishu-mcp', 'qq-mail-mcp', 'susie-host-mcp']) {
  await build({
    entryPoints: [join(root, `src/mcp-servers/${mcpName}.ts`)],
    outfile: join(out, `mcp/${mcpName}.mjs`),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    banner: {js: `// NoefLare built-in MCP server: ${mcpName} (zero external deps)`},
  })
}
writeFileSync(join(out, 'package.json'), JSON.stringify({name: pkg.name, version: pkg.version, type: 'module', private: true}, null, 2) + '\n')
const licenses = ['cordis', '@deepseek-ai/cosmokit', 'cosmokit', 'schemastery', '@standard-schema/spec']
  .filter(n => existsSync(join(root, 'node_modules', n, 'package.json')))
  .map(n => {
    const p = JSON.parse(readFileSync(join(root, 'node_modules', n, 'package.json'), 'utf8'))
    return `${p.name} ${p.version} — ${p.license}`
  })
writeFileSync(join(out, 'THIRD_PARTY.txt'), licenses.join('\n') + '\n')
const bytes = Object.values(result.metafile.outputs).reduce((n, o) => n + o.bytes, 0)
console.log(`dist/hearth.mjs ${(bytes / 1024).toFixed(0)} KB · ${Object.keys(result.metafile.inputs).length} modules · v${pkg.version}`)

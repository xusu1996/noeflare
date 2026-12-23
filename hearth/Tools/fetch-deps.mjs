// Reproducible dependency fetch without npm. Every tarball is verified against
// the sha512 integrity pinned in deps.lock.json before it is extracted.
import {createHash} from 'node:crypto'
import {mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, renameSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const lock = JSON.parse(readFileSync(join(root, 'deps.lock.json'), 'utf8'))
const modules = join(root, 'node_modules')
mkdirSync(modules, {recursive: true})

for (const pkg of lock.packages) {
  const target = join(modules, pkg.name)
  const stamp = join(target, '.hearth-integrity')
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === pkg.integrity) {
    console.log('ok      ', pkg.name + '@' + pkg.version)
    continue
  }
  const res = await fetch(pkg.tarball)
  if (!res.ok) throw new Error(`download failed ${pkg.tarball}: ${res.status}`)
  const data = Buffer.from(await res.arrayBuffer())
  const [algo, expected] = pkg.integrity.split('-')
  const actual = createHash(algo).update(data).digest('base64')
  if (actual !== expected) throw new Error(`integrity mismatch for ${pkg.name}`)
  const work = join(tmpdir(), 'hearth-dep-' + process.pid + '-' + pkg.name.replace(/\W/g, '_'))
  rmSync(work, {recursive: true, force: true})
  mkdirSync(work, {recursive: true})
  writeFileSync(join(work, 'pkg.tgz'), data)
  execFileSync('tar', ['-xzf', join(work, 'pkg.tgz'), '-C', work])
  rmSync(target, {recursive: true, force: true})
  mkdirSync(dirname(target), {recursive: true})
  renameSync(join(work, 'package'), target)
  writeFileSync(stamp, pkg.integrity)
  rmSync(work, {recursive: true, force: true})
  console.log('fetched ', pkg.name + '@' + pkg.version)
}

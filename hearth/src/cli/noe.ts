#!/usr/bin/env node
// noe — headless entry for the Hearth Cordis kernel.
import {homedir, tmpdir} from 'node:os'
import {dirname, join, delimiter, resolve} from 'node:path'
import {existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, mkdirSync, realpathSync} from 'node:fs'
import {createKernel} from '../core/kernel.ts'
import {StreamTransport} from '../protocol/rpc.ts'
import {resolveModelProfile} from '../agent/deepseek.ts'
import {isSafeReadOnlyCommand} from '../plugins/research-env.ts'
import {validName, sanitizeFileStem} from '../core/util.ts'
import {usageOf} from '../agent/llm.ts'
const safeRm = (target: string) => {
  try { rmSync(target, {recursive: true, force: true, maxRetries: 8, retryDelay: 100}) } catch { /* tolerate Windows NTFS SQLite handle delay */ }
}

import {spillTextIfNeeded} from '../agent/tools.ts'
import {scanScratchArtifacts, isSubagentToolAllowed, normalizeSubagentRole} from '../agent/loop.ts'
import {decodeModifiedUtf7, decodeRfc2047, decodeMimeBody} from '../mcp-servers/mail-mime.ts'
import {isToolAllowedByPartnerGroups} from '../plugins/partners.ts'
import {sanitizeForPublish} from '../plugins/publish.ts'
import {encodeQrSvg, encodePbbp2Frame, decodePbbp2Frame} from '../plugins/im-bots.ts'
import {
  extractChannelFromUrl,
  extractPostMetricsFromNearby,
  isSiteFaviconUrl,
  sanitizeExtractedPosts,
  selectDominantRepeatingGroupLinks,
} from '../domain/channel-extractor.ts'
import {MediaLedger} from '../domain/media-ledger.ts'
import {Context} from 'cordis'
import {DatabaseSync} from 'node:sqlite'
import {execFile} from 'node:child_process'
import {createServer} from 'node:http'

const argv = process.argv.slice(2)
const flags: Record<string, string | boolean> = {}
const pos: string[] = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split('=')
    if (v !== undefined) flags[k] = v
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) flags[k] = argv[++i]
    else flags[k] = true
  } else pos.push(a)
}

function appSupportDir(name: string) {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', name)
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), name)
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), name)
}

const isReleaseChannel = (process.env.SUSIE_CHANNEL || process.env.NOEFLARE_CHANNEL) === 'release'
const modernSupport = appSupportDir(isReleaseChannel ? 'Susie' : 'susietest')
const legacySupport = appSupportDir(isReleaseChannel ? 'NoefLare' : 'noeflaretest')
const appSupport = (!existsSync(modernSupport) && existsSync(legacySupport)) ? legacySupport : modernSupport
const dataDir = String(flags['data-dir'] || process.env.HEARTH_DATA_DIR || join(appSupport, 'hearth'))
const rawHostFlag = flags['host-dir'] ?? flags['legacy-dir']
const hostDir = rawHostFlag === 'none'
  ? undefined
  : String(rawHostFlag || ((existsSync(join(appSupport, 'corpus.json')) || existsSync(join(appSupport, 'clips.json'))) ? appSupport : '')) || undefined

const say = (...x: any[]) => process.stdout.write(x.join(' ') + '\n')
const err = (...x: any[]) => process.stderr.write(x.join(' ') + '\n')

async function serve() {
  // stdout is the protocol channel: everything else goes to stderr.
  console.log = console.info = console.warn = (...x: any[]) => err(...x)
  const transport = new StreamTransport(process.stdin, process.stdout)
  const kernel = await createKernel({dataDir, hostDir, credentials: flags.credentials === 'env' ? 'env' : 'host', transport})
  const shutdown = async (code = 0) => { await kernel.dispose().catch(() => {}); process.exit(code) }
  kernel.ctx.on('hearth/shutdown' as any, () => shutdown(0))
  process.stdin.on('end', () => shutdown(0))
  process.on('SIGTERM', () => shutdown(0))
  process.on('SIGINT', () => shutdown(0))
  process.on('uncaughtException', e => { err('[hearth] uncaught', e?.stack || e); shutdown(70) })
  process.on('unhandledRejection', e => err('[hearth] unhandled', (e as any)?.stack || e))
  err(`[hearth] ${kernel.version} ready · data=${dataDir}${hostDir ? ' · corpus=' + hostDir : ''}`)
}

async function local(opts: {credentials?: 'env' | 'host'} = {}) {
  const events: {method: string, params: any}[] = []
  let onEvent: (method: string, params: any) => void = () => {}
  const transport = {send: (m: any) => { if (m.method) { events.push(m); onEvent(m.method, m.params) } }, onMessage: () => {}}
  const kernel = await createKernel({dataDir, hostDir, credentials: opts.credentials || 'env', transport, interactionTimeoutMs: 5 * 60 * 1000})
  return {kernel, events, setListener: (fn: typeof onEvent) => { onEvent = fn }}
}

function printEvent(method: string, p: any) {
  if (method === 'run/delta') process.stdout.write(p.text)
  else if (method === 'run/tool') say(`\n  ${p.status === 'started' ? '→' : p.status === 'ok' ? '✓' : p.status === 'denied' ? '⊘' : '✗'} ${p.status === 'started' ? p.name : p.summary}${p.error ? '：' + p.error.split('\n')[0] : ''}`)
  else if (method === 'run/finished') say(`\n[结束] ${p.reason}${p.error ? ' · ' + p.error.message : ''} · tokens=${p.usage.totalTokens}`)
  else if (method === 'proposal/created') {
    say(`\n[建议 ${p.id}] ${p.target.kind === 'work' ? '《' + p.target.title + '》' : '记忆'} ${p.rationale || ''}`)
    for (const e of p.edits) say(`  - ${e.blockId}\n    原：${e.before}\n    改：${e.after}`)
    for (const w of p.warnings) say(`  ! ${w}`)
  }
}

async function main() {
  const cmd = pos[0]
  if (!cmd || cmd === 'help' || flags.help) {
    say('用法：noe serve | space | works | ask | micro | cite | proposals | accept | sessions | selftest')
    return
  }
  if (cmd === 'serve') return serve()
  if (cmd === 'selftest') return selftest()

  const {kernel, setListener} = await local({credentials: flags.credentials === 'host' ? 'host' : 'env'})
  const call = kernel.call
  try {
    if (cmd === 'space') {
      const sub = pos[1]
      if (sub === 'mount') say(JSON.stringify(await call('space.mount', {path: pos[2], name: flags.name, create: !!flags.create}), null, 2))
      else if (sub === 'unmount') say(await call('space.unmount', {spaceId: pos[2]}))
      else for (const s of await call('space.list') as any[]) say(`${s.id}  ${s.name}  ${s.path}  ${s.available ? (s.stats?.total ?? 0) + ' 篇' : '（不可用）'}`)
    } else if (cmd === 'works') {
      const r: any = await call('work.list', {spaceId: pos[1], query: pos[2], limit: Number(flags.limit) || 50})
      say(`共 ${r.total} 篇`)
      for (const w of r.items) say(`${w.id}  [${w.kind}/${w.status}]  ${w.rel}  ${w.title}`)
    } else if (cmd === 'read') {
      const d: any = await call('work.read', {spaceId: pos[1], workId: pos[2]})
      say(`《${d.title}》 ${d.rel} v${d.version}`)
      for (const b of d.blocks) say(`[${b.id}] ${b.text}`)
    } else if (cmd === 'cite') {
      const r: any = await call('cite.check', {spaceId: pos[1], workId: pos[2]})
      say(r.ok ? '全部引用一致' : '存在问题')
      for (const i of r.items) say(`  ${i.status.padEnd(10)} ${i.qid} ${i.quote ?? ''} ${i.hint ?? ''}`)
    } else if (cmd === 'sessions') {
      for (const s of await call('session.list', {spaceId: pos[1], workId: pos[2]}) as any[]) say(`${s.id}  ${s.title}  ${s.turns} 轮  ${new Date(s.updatedAt).toLocaleString()}`)
    } else if (cmd === 'proposals') {
      for (const p of await call('proposal.list', {spaceId: pos[1], status: flags.status}) as any[]) say(`${p.id}  ${p.status}  ${p.target.kind === 'work' ? p.target.title : '记忆'}  ${p.rationale}`)
    } else if (cmd === 'accept') {
      const p: any = await call('proposal.accept', {spaceId: pos[1], proposalId: pos[2]})
      say(`已采纳 ${p.id} → v${p.resultVersion}${p.rebased ? '（已自动对齐到最新版本）' : ''}`)
    } else if (cmd === 'micro') {
      const p: any = await call('agent.micro', {spaceId: pos[1], workId: pos[2], blockIds: pos[3].split(','), instruction: pos.slice(4).join(' '), route: flags.provider ? {provider: flags.provider, model: flags.model} : undefined})
      printEvent('proposal/created', p)
      if (flags.accept) printEvent('x', await call('proposal.accept', {spaceId: pos[1], proposalId: p.id}))
    } else if (cmd === 'ask') {
      const [spaceId, workArg] = [pos[1], pos[2]]
      const text = pos.slice(3).join(' ')
      const approve = String(flags.approve || 'no')
      kernel.ctx.host.setAutoAnswer((kind, payload) => {
        if (kind === 'approval') { say(`\n[需要确认] ${payload.summary} → ${approve === 'yes' ? '允许' : '拒绝'}`); return approve === 'yes' ? 'allow' : 'deny' }
        if (kind === 'question') { say(`\n[Noe 提问] ${payload.question} → 未回答`); return null }
        return null
      })
      const session: any = flags.session ? {id: flags.session} : await call('session.create', {spaceId, workId: workArg === '-' ? null : workArg, title: flags.title})
      const created: string[] = []
      setListener((m, p) => { printEvent(m, p); if (m === 'proposal/created') created.push(p.id) })
      const {runId}: any = await call('agent.run', {
        spaceId, sessionId: session.id, text,
        selection: flags.select ? {blockIds: String(flags.select).split(',')} : undefined,
        attachments: flags.attach ? String(flags.attach).split(',') : undefined,
        route: flags.provider ? {provider: flags.provider, model: flags.model} : undefined,
        policy: flags.policy,
      })
      await kernel.ctx.agent.wait(runId)
      say(`会话 ${session.id}`)
      if (flags.accept) for (const id of created) {
        const p: any = await call('proposal.accept', {spaceId, proposalId: id})
        say(`已采纳 ${id} → v${p.resultVersion}`)
      }
    } else {
      err('未知命令：' + cmd)
      process.exitCode = 2
    }
  } catch (e: any) {
    err(`错误 [${e.code || 'E'}] ${e.message}`)
    process.exitCode = 1
  } finally {
    await kernel.dispose()
  }
}

async function selftest() {
  const root = mkdtempSync(join(tmpdir(), 'hearth-selftest-'))
  const space = join(root, '街角人物')
  mkdirSync(join(space, '五点半的书店'), {recursive: true})
  mkdirSync(join(root, 'data'))
  // Seed legacy clips.json + hearth fuel.json to verify lossless unification into corpus.json
  writeFileSync(join(root, 'clips.json'), JSON.stringify([
    {id: '7F3A2B1C-0000-4000-8000-000000000001', text: '店里最早坐下来的，是刚下夜班的人。', note: '点出清晨的时间感', source: '屏幕捕捉', context: '', sourceType: 'screen', originApp: '', originTitle: '书店清晨', originUrl: '', originBundleID: '', date: 819708127},
  ]))
  writeFileSync(join(root, 'data', 'fuel.json'), JSON.stringify({
    schema: 1,
    items: [{id: '8A4B3C2D-0000-4000-8000-000000000002', text: '灯光在玻璃上投出暖黄色的影子。', note: '环境细节', source: 'Noe', sourceType: 'ai', createdAt: Date.now()}],
  }))
  writeFileSync(join(space, '五点半的书店', '五点半的书店.md'), '# 五点半的书店\n\n你见过早晨五点半的书店吗？\n\n在城市快速运转的当下，许多人下班后依然需要一个栖息的空间：「店里最早坐下来的，是刚下夜班的人。」[@q-7f3a2b1c]\n\n有人摊开一本书，整整十分钟，都没有翻页。\n')
  const {kernel, events} = await (async () => {
    const evts: any[] = []
    const k = await createKernel({
      dataDir: join(root, 'data'),
      hostDir: root,
      credentials: 'env',
      transport: {send: (m: any) => { if (m.method) evts.push(m) }, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    return {kernel: k, events: evts}
  })()
  const ok = (cond: any, label: string) => { say(`${cond ? 'PASS' : 'FAIL'}  ${label}`); if (!cond) process.exitCode = 1 }
  try {
    // 1. Model 1M / legacy 128K profile, Cordis 4.2 fiber introspection & security checks
    ok(resolveModelProfile('google/models/gemini-4-carbon').contextWindow === 1_048_576, 'Gemini 模型解锁 1M (1,048,576) 上下文画像')
    ok(resolveModelProfile('deepseek/deepseek-flash').contextWindow === 1_048_576 && resolveModelProfile('deepseek-v4-pro').contextWindow === 1_048_576, 'DeepSeek V4.1 Flash / V4 Pro 解锁 1M (1,048,576) 上下文画像')
    ok(resolveModelProfile('deepseek-chat').contextWindow === 131_072, '旧版 deepseek-chat 保持 128K (131,072) 回退画像')
    ok(!isSafeReadOnlyCommand('echo hi\nrm -rf /') && isSafeReadOnlyCommand('git status'), 'shell.exec 多行注入防护与只读命令放行正常')
    ok(
      !validName('bad<name>') && !validName('bad?name') && !validName('CON') && !validName('nul.txt') && !validName('trail.') &&
      sanitizeFileStem('a<b>c:d"e/f\\g|h?i*j') === 'a b c d e f g h i j' &&
      sanitizeFileStem('CON').startsWith('_'),
      'Windows 非法文件名与保留设备名校验正常'
    )
    ok(
      isSafeReadOnlyCommand('dir', 'win32') &&
      isSafeReadOnlyCommand('Get-ChildItem -Name', 'win32') &&
      isSafeReadOnlyCommand('git status', 'win32') &&
      !isSafeReadOnlyCommand('Remove-Item foo -Recurse', 'win32') &&
      !isSafeReadOnlyCommand('del foo.txt', 'win32') &&
      !isSafeReadOnlyCommand('dir | iex', 'win32') &&
      !isSafeReadOnlyCommand('powershell -enc ABC', 'win32'),
      'Windows shell.exec 只读白名单与危险命令拦截正常'
    )
    const fiberInfo: any = await kernel.call('kernel.fibers', {})
    const effectLabels = fiberInfo.fibers.flatMap((f: any) => f.effects.map((e: any) => e.label))
    ok(
      fiberInfo.cordisVersion === '4.2.1' &&
      fiberInfo.totalFibers >= 18 &&
      effectLabels.some((l: string) => l.startsWith('rpc:')) &&
      effectLabels.some((l: string) => l.startsWith('tool:')) &&
      effectLabels.some((l: string) => l.startsWith('prompt:')) &&
      effectLabels.some((l: string) => l.startsWith('llm:')),
      `Cordis 4.2.1 实时协程与 EffectMeta 自省正常（${fiberInfo.totalFibers} 个 Fiber · ${fiberInfo.activeEffects} 个副作用）`
    )
    const mcpWriteDecision = kernel.ctx.policy.decide(
      {name: 'mcp.test.delete_file', plugin: 'mcp:test', risk: 'write', description: 'test', parameters: {type: 'object'}, async run() { return null }},
      {policy: 'suggest'},
      {}
    )
    ok(mcpWriteDecision === 'ask', '建议模式下 MCP 写入类工具强制弹窗审批（已堵死绕过漏洞）')

    // 2. Corpus single-source-of-truth unification & mutation
    const corpusList: any = await kernel.call('corpus.list', {})
    ok(corpusList.total === 2 && existsSync(join(root, 'corpus.json')), '自动无损合并 clips.json 与 fuel.json 为单一 corpus.json 真相')
    const addedCorpus: any = await kernel.call('corpus.add', {text: '翻书的声音很轻。', topic: '清晨'})
    const updatedCorpus: any = await kernel.call('corpus.update', {ref: addedCorpus.qid, note: '新增备注'})
    ok(updatedCorpus.note === '新增备注' && updatedCorpus.topic === '清晨', 'corpus.add 与 corpus.update 直接读写单一真相成功')

    // 3. Space, Works, Citations, Move & Versions
    const s: any = await kernel.call('space.mount', {path: space})
    const list: any = await kernel.call('work.list', {spaceId: s.id})
    ok(list.total === 1, '挂载空间并索引真实 .md 文件')
    const work = list.items[0]
    const cite: any = await kernel.call('cite.check', {spaceId: s.id, workId: work.id})
    ok(cite.ok && cite.items[0].status === 'ok', '原话与统一语料库逐字一致')

    // 4. Deterministic offline Agent tool loop + Proposals + Undo + Fork
    const session: any = await kernel.call('session.create', {spaceId: s.id, workId: work.id})
    ok(/^w-/.test(session.workId), '对话绑定稿件并写入稳定 id')
    const {runId}: any = await kernel.call('agent.run', {spaceId: s.id, sessionId: session.id, text: '精简这一段，保留原话', selection: {blockIds: ['b2']}})
    const result: any = await kernel.ctx.agent.wait(runId)
    ok(result.reason === 'done', 'Cordis 垂直插件工具循环完成（work.read → work.propose → 回复）')
    const proposals: any = await kernel.call('proposal.list', {spaceId: s.id, status: 'pending'})
    ok(proposals.length === 1, '生成一条待采纳建议，正文未被直接修改')
    const accepted: any = await kernel.call('proposal.accept', {spaceId: s.id, proposalId: proposals[0].id})
    const after: any = await kernel.call('work.read', {spaceId: s.id, workId: session.workId})
    ok(accepted.status === 'accepted' && after.body.includes('「店里最早坐下来的，是刚下夜班的人。」[@q-7f3a2b1c]') && !after.body.includes('快速运转'), '采纳后写回磁盘，原话与标注保留')

    // Verify work.versions / work.readVersion / work.move contracts
    const vers: any = await kernel.call('work.versions', {spaceId: s.id, workId: session.workId})
    const vText: any = await kernel.call('work.readVersion', {spaceId: s.id, workId: session.workId, snapshotId: vers[0].snapshotId})
    ok(vers.length >= 1 && typeof vText === 'string' && vText.length > 10, '磁盘历史版本读取契约正常')

    const undone: any = await kernel.call('proposal.undo', {spaceId: s.id, proposalId: proposals[0].id})
    const back: any = await kernel.call('work.read', {spaceId: s.id, workId: session.workId})
    ok(undone.status === 'undone' && back.body.includes('快速运转'), '撤销恢复到采纳前版本')

    const moved: any = await kernel.call('work.move', {spaceId: s.id, workId: session.workId, toRel: '专栏/清晨书店.md'})
    ok(moved.rel === '专栏/清晨书店.md' && moved.id === session.workId, 'work.move 支持 toRel 移动重命名且保持稳定 ID')
    const byRelRow = await kernel.ctx.catalog.byRel(s.id, moved.rel)
    ok(byRelRow?.id === session.workId && byRelRow?.rel === moved.rel, 'catalog.byRel 精确解析移动后的稿件')

    // Verify work.delete removes file on disk and clears catalog
    const tempWork: any = await kernel.call('work.create', {spaceId: s.id, title: '待删测试稿', body: '临时内容'})
    const delRes: any = await kernel.call('work.delete', {spaceId: s.id, workId: tempWork.id})
    const afterDel: any = await kernel.call('work.list', {spaceId: s.id})
    ok(delRes.ok && !existsSync(join(space, tempWork.rel)) && !afterDel.items.some((w: any) => w.id === tempWork.id), 'work.delete 彻底删除磁盘文件并清理目录索引')

    // 5. Subagent isolated continuable research delegation
    const subRes = await kernel.ctx.agent.runSubagent({spaceId: s.id, workId: session.workId, task: '核查当前稿件内容', role: 'fact-checker', parentSessionId: session.id})
    const subFollow = await kernel.ctx.agent.runSubagent({spaceId: s.id, workId: session.workId, task: '补充一句话总结', subagentId: subRes.subagentId, parentSessionId: session.id})
    ok(
      !!subRes.report && subRes.steps >= 1 && subFollow.subagentId === subRes.subagentId &&
      events.some(e => e.method === 'run/subagent' && e.params?.subagentId === subRes.subagentId),
      '专职子智能体支持持久化续聊与 run/subagent 实时进度推送'
    )

    // 6. OS-level Seatbelt sandbox & secret env scrubbing
    const sbStatus = kernel.ctx.sandbox.status()
    const scrubbed = kernel.ctx.sandbox.scrubEnv({MCP_TEST_FLAG: '1'})
    const prevSecret = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = 'sk-should-be-scrubbed'
    const scrubbed2 = kernel.ctx.sandbox.scrubEnv({MCP_TEST_FLAG: '1'})
    if (prevSecret === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevSecret
    let sandboxWriteBlocked = true
    if (sbStatus.osConfinement) {
      const targetFile = join(space, 'sb-readonly-should-fail.txt')
      const confined = kernel.ctx.sandbox.confine('/bin/zsh', ['-lc', `touch "${targetFile}"`], {mode: 'readonly', cwd: space})
      await new Promise<void>(res => {
        execFile(confined.file, confined.args, {cwd: space, env: scrubbed}, () => res())
      })
      sandboxWriteBlocked = !existsSync(targetFile)
    }
    const execDir = dirname(process.execPath)
    const expectedNode = join(execDir, process.platform === 'win32' ? 'node.exe' : 'node')
    let bundledNodeOut = ''
    if (existsSync(expectedNode)) {
      const confinedNode = kernel.ctx.sandbox.confine(
        process.platform === 'win32' ? 'cmd.exe' : '/bin/zsh',
        process.platform === 'win32' ? ['/c', 'node -v'] : ['-lc', 'node -v'],
        {mode: 'readonly', cwd: space}
      )
      bundledNodeOut = await new Promise<string>(res => {
        execFile(confinedNode.file, confinedNode.args, {cwd: space, env: scrubbed}, (_err, stdout) => res(String(stdout || '').trim()))
      })
    }
    const hasBundledPath = !existsSync(expectedNode) || (String(scrubbed.PATH || '').split(delimiter).includes(execDir) && /^v\d+\./.test(bundledNodeOut))
    ok(
      !('OPENAI_API_KEY' in scrubbed2) && scrubbed2.MCP_TEST_FLAG === '1' && sandboxWriteBlocked && hasBundledPath,
      `OS 进程沙箱（${sbStatus.backend}）只读防写、密钥脱敏与内置 node (${bundledNodeOut || 'n/a'}) PATH 注入正常`
    )

    // 7. Session-scoped approval grant (`allow_session`) & Corpus human sovereignty
    const writeToolDef = {name: 'selftest.write', risk: 'write' as const, description: 't', parameters: {type: 'object' as const}, async run() { return null }}
    const beforeGrant = kernel.ctx.policy.decide(writeToolDef, {policy: 'suggest', sessionId: session.id})
    kernel.ctx.policy.grantForSession(session.id, 'selftest.write')
    const afterGrant = kernel.ctx.policy.decide(writeToolDef, {policy: 'suggest', sessionId: session.id})
    ok(beforeGrant === 'ask' && afterGrant === 'allow', '策略引擎支持「本会话始终允许」细粒度授权')

    const corpusAddDef = kernel.ctx.tools.get('corpus.add')!
    const corpusUpdateDef = kernel.ctx.tools.get('corpus.update')!
    kernel.ctx.policy.grantForSession(session.id, 'corpus.add')
    const dCorpusDraft = kernel.ctx.policy.decide(corpusAddDef, {policy: 'draft', sessionId: session.id}, {text: '测试语料'})
    const dCorpusManaged = kernel.ctx.policy.decide(corpusAddDef, {policy: 'managed', sessionId: session.id}, {text: '测试语料'})
    const dCorpusManagedNoArgs = kernel.ctx.policy.decide(corpusAddDef, {policy: 'managed', sessionId: session.id})
    const dCorpusUpdateDraft = kernel.ctx.policy.decide(corpusUpdateDef, {policy: 'draft', sessionId: session.id}, {qid: 'q-test', note: 'x'})
    const corpusGrantKey = corpusAddDef.sessionGrantKey?.({text: '测试语料'}, {policy: 'managed', sessionId: session.id} as any)
    ok(
      dCorpusDraft === 'ask' &&
      dCorpusManaged === 'ask' &&
      dCorpusManagedNoArgs === 'ask' &&
      dCorpusUpdateDraft === 'ask' &&
      corpusGrantKey === null,
      '语料库人类主权护栏：corpus.add 在协作/自主模式及会话授权后均强制弹窗确认且禁止本会话批量放行，corpus.update 在协作模式不再自动放行'
    )

    // 8. Usage cachedTokens, dynamic customProvider & Automation Heartbeat
    const uParsed = usageOf({prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: {cached_tokens: 64}, completion_tokens_details: {reasoning_tokens: 12}})
    await kernel.call('settings.update', {customProvider: {enabled: true, label: 'Test Ollama', baseURL: 'http://127.0.0.1:11434/v1', models: ['qwen3:32b'], contextWindow: 131072, requiresKey: false}})
    await new Promise(r => setTimeout(r, 30))
    const provAfterCustom: any = await kernel.call('llm.providers', {})
    const autoEntry: any = await kernel.call('automation.save', {name: '测试巡检', spaceId: s.id, prompt: '巡检稿件要点', scheduleMinutes: 60, autoDepositCorpus: true, topic: '测试'})
    const autoRan: any = await kernel.call('automation.trigger', {id: autoEntry.id})
    ok(
      uParsed.cachedTokens === 64 && uParsed.reasoningTokens === 12 &&
      provAfterCustom.providers.some((p: any) => p.id === 'custom') &&
      autoRan.status === 'ok' && !!autoRan.depositedId &&
      events.some(e => e.method === 'automation/ran'),
      'Prompt Cache 统计、自定义兼容通道热挂载与后台定时巡检（Heartbeat）正常'
    )

    // 9. Interrupted run resume (`agent.resume`)
    await kernel.ctx.sessions.append(s.id, session.id, [{type: 'run', runId: 'run_dangling_test', phase: 'start', provider: 'offline', model: 'rules-v1'}])
    const resumed: any = await kernel.call('agent.resume', {spaceId: s.id, sessionId: session.id})
    const resumedResult: any = await kernel.ctx.agent.wait(resumed.runId)
    ok(resumedResult.reason === 'done', '中断任务续跑（agent.resume）可自动闭合悬挂 run 并恢复执行')

    // 10. Out-of-tree ExtensionHost directory check & MCP RPC surface
    const extList: any = await kernel.call('ext.list', {})
    const mcpRes: any = await kernel.call('mcp.resources', {})
    ok(Array.isArray(extList.items) && Array.isArray(mcpRes), '外部动态插件宿主（ext.*）与多传输 MCP Resources/Prompts 接口就绪')

    // 11. Codex-audit regression checks
    // 11a. Duplicate corpus.add returns created:false, duplicate:true & preserves original metadata
    const origTs = 1700000000000
    const metaItem: any = await kernel.call('corpus.add', {
      text: '保留原始时间与来源测试句。',
      sourceType: 'screen',
      source: 'Safari',
      originApp: 'Safari',
      originBundleID: 'com.apple.Safari',
      createdAt: origTs,
    })
    const dupItem: any = await kernel.call('corpus.add', {text: '保留原始时间与来源测试句。', source: 'Other'})
    ok(
      metaItem.created === true && metaItem.duplicate === false &&
      metaItem.createdAt === origTs && metaItem.originApp === 'Safari' && metaItem.originBundleID === 'com.apple.Safari' &&
      dupItem.created === false && dupItem.duplicate === true && dupItem.id === metaItem.id,
      '语料重复收录准确返回 duplicate 标记，且完整保留原始 createdAt / originApp / originBundleID'
    )

    // 11b. Custom 32K model context window override takes effect immediately
    await kernel.call('settings.update', {customProvider: {enabled: true, label: 'Local 32K', baseURL: 'http://127.0.0.1:11434/v1', models: ['qwen3:32b'], contextWindow: 32768, requiresKey: false}})
    const prof32k = resolveModelProfile('qwen3:32b', 'custom')
    ok(
      prof32k.contextWindow === 32768 && prof32k.compactTriggerTokens === Math.floor(32768 * 0.75),
      '自定义模型 32K 上下文窗口配置真实生效（不再误按 1M 计算）'
    )

    // 11c. Automation first-run waits full scheduleMinutes instead of running at 60s
    const delayedAuto: any = await kernel.call('automation.save', {name: '十二小时巡检', spaceId: s.id, prompt: '不应立即执行', scheduleMinutes: 720, autoDepositCorpus: false})
    await kernel.ctx.automation.tick()
    const afterTick = (await kernel.call('automation.list', {}) as any[]).find(x => x.id === delayedAuto.id)
    ok(
      afterTick?.lastStatus === 'never' && afterTick?.lastRunAt === 0 && afterTick?.nextRunAt > Date.now() + 700 * 60_000,
      '新建 12 小时定时巡检任务首次等待完整周期，不会在 60 秒后误触发'
    )

    // 11d. Cross-process file lock prevents silent overwrite across 2 independent kernels (20 concurrent rounds)
    const data2 = join(root, 'data2')
    mkdirSync(data2, {recursive: true})
    const k2 = await createKernel({
      dataDir: data2,
      hostDir: root,
      credentials: 'env',
      transport: {send: () => {}, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    let raceClean = true
    try {
      const s2: any = await k2.call('space.mount', {path: space})
      const wInit: any = await kernel.call('work.create', {spaceId: s.id, title: '并发锁测试稿', body: '初始正文'})
      let curVer = wInit.version
      for (let round = 0; round < 20; round++) {
        const [r1, r2] = await Promise.allSettled([
          kernel.call('work.write', {spaceId: s.id, workId: wInit.id, body: `# 并发锁测试稿\n\nA-${round}\n`, expectVersion: curVer}),
          k2.call('work.write', {spaceId: s2.id, workId: wInit.id, body: `# 并发锁测试稿\n\nB-${round}\n`, expectVersion: curVer}),
        ])
        const wins = [r1, r2].filter(r => r.status === 'fulfilled') as PromiseFulfilledResult<any>[]
        const fails = [r1, r2].filter(r => r.status === 'rejected') as PromiseRejectedResult[]
        if (wins.length !== 1 || fails.length !== 1 || (fails[0].reason?.code !== 'E_CONFLICT')) {
          raceClean = false
          break
        }
        curVer = wins[0].value.version
      }
      // 11e. Fail-closed Trash protection
      const tempW2: any = await kernel.call('work.create', {spaceId: s.id, title: '废纸篓保护测试稿', body: '不要永久删除'})
      let blockedUnlink = false
      try {
        await kernel.call('work.delete', {spaceId: s.id, workId: tempW2.id, expectAlreadyTrashed: true})
      } catch (e: any) {
        blockedUnlink = e?.code === 'E_DENIED' && existsSync(join(space, tempW2.rel))
      }
      const cliDel: any = await kernel.call('work.delete', {spaceId: s.id, workId: tempW2.id})
      ok(
        raceClean && blockedUnlink && cliDel.ok && !existsSync(join(space, tempW2.rel)) && !!cliDel.trashedTo && existsSync(cliDel.trashedTo),
        '跨进程文件锁 20 轮并发写零静默覆盖，且废纸篓不可用时拒绝永久删除'
      )
    } finally {
      await k2.dispose()
    }

    // 11f. Corrupt corpus.json fails closed (backs up & refuses overwrite) AND automation fails visibly
    const corpusPath = join(root, 'corpus.json')
    writeFileSync(corpusPath, '{corrupted-json')
    let corruptBlocked = false
    try {
      await kernel.call('corpus.add', {text: '不应该覆盖坏文件'})
    } catch (e: any) {
      corruptBlocked = e?.code === 'E_CORRUPT'
    }
    const stillCorrupt = readFileSync(corpusPath, 'utf8') === '{corrupted-json'
    const hasBackup = readdirSync(root).some(f => f.startsWith('corpus.json.corrupt-'))
    const failAuto: any = await kernel.call('automation.save', {name: '坏库巡检', spaceId: s.id, prompt: '生成摘要', scheduleMinutes: 60, autoDepositCorpus: true})
    let autoFailedVisibly = false
    try {
      await kernel.call('automation.trigger', {id: failAuto.id})
    } catch {
      const rec = (await kernel.call('automation.list', {}) as any[]).find(x => x.id === failAuto.id)
      autoFailedVisibly = rec?.lastStatus === 'error'
    }
    ok(
      corruptBlocked && stillCorrupt && hasBackup && autoFailedVisibly,
      'corpus.json 损坏时拒绝覆盖并生成备份，且定时巡检入库失败时如实报错'
    )

    // 11g. Transplanted fs.write / fs.read / fs.edit / fs.patch / browser.open / shell.exec tests
    const tDraft = {spaceId: s.id, workId: null, sessionId: 'selftest_fs_sess', runId: 'r_fs', policy: 'draft' as const, signal: new AbortController().signal, notify: () => {}}
    const bigSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">\n`
      + Array.from({length: 80}, (_, idx) => `  <circle cx="${16 + (idx % 12) * 18}" cy="${20 + Math.floor(idx / 12) * 32}" r="6" fill="#c44a31" data-idx="${idx}" />`).join('\n')
      + `\n</svg>\n`
    const writeRes = await kernel.ctx.tools.execute({id: 'c_fsw', name: 'fs.write', args: {path: 'assets/avatar.svg', content: bigSvg}}, tDraft)
    ok(
      writeRes.ok && writeRes.result?.operation === 'create' && writeRes.result?.bytes > 4000 && !!writeRes.result?.previewHint,
      'fs.write 可在嵌套目录写入 4KB+ SVG 并返回预览提示'
    )

    const readRes = await kernel.ctx.tools.execute({id: 'c_fsr', name: 'fs.read', args: {path: 'assets/avatar.svg', offset: 1, limit: 5}}, tDraft)
    ok(
      readRes.ok && String(readRes.result?.content || '').includes('1: <svg') && String(readRes.result?.content || '').includes('Use offset=6 to continue.'),
      'fs.read 返回带行号窗口内容与 DeepSeek Harness 分页 footer'
    )

    // Edit on unread session must fail with FS_NOT_OBSERVED remediation hint
    const tUnread = {...tDraft, sessionId: 'selftest_fs_unread'}
    const unreadEdit = await kernel.ctx.tools.execute({
      id: 'c_fse_unread', name: 'fs.edit',
      args: {path: 'assets/avatar.svg', old_string: '#c44a31', new_string: '#222222', replace_all: true},
    }, tUnread)
    ok(
      !unreadEdit.ok && String(unreadEdit.error || '').includes('fs_read'),
      'fs.edit 遵循 dsh-fs-observation-policy：未读先改被拦截并提示先 fs_read'
    )

    // Multi-edit on observed session succeeds atomically
    const multiEdit = await kernel.ctx.tools.execute({
      id: 'c_fse_multi', name: 'fs.edit',
      args: {
        path: 'assets/avatar.svg',
        edits: [
          {old_string: 'viewBox="0 0 256 256"', new_string: 'viewBox="0 0 320 320"'},
          {old_string: 'data-idx="0"', new_string: 'data-idx="hero"'},
        ],
      },
    }, tDraft)
    ok(multiEdit.ok && multiEdit.result?.replacements === 2, 'fs.edit 支持 Antigravity 风格非重叠批量 edits 原子替换')

    // Stale version check after external disk mutation
    const avatarAbs = join(space, 'assets/avatar.svg')
    writeFileSync(avatarAbs, readFileSync(avatarAbs, 'utf8') + '<!-- external -->\n')
    const staleEdit = await kernel.ctx.tools.execute({
      id: 'c_fse_stale', name: 'fs.edit',
      args: {path: 'assets/avatar.svg', old_string: 'data-idx="hero"', new_string: 'data-idx="x"'},
    }, tDraft)
    ok(!staleEdit.ok && String(staleEdit.error || '').includes('外部修改'), 'fs.edit 检测到外部修改后拒绝覆盖并提示重新 fs_read')

    // Codex apply_patch adds an HTML file and updates SVG atomically
    const patchText = [
      '*** Begin Patch',
      '*** Add File: assets/preview.html',
      '+<!doctype html>',
      '+<html><body><img src="./avatar.svg" /></body></html>',
      '*** Update File: assets/avatar.svg',
      '@@',
      '   <circle cx="16" cy="20" r="6" fill="#c44a31" data-idx="hero" />',
      '-  <circle cx="34" cy="20" r="6" fill="#c44a31" data-idx="1" />',
      '+  <circle cx="34" cy="20" r="6" fill="#222222" data-idx="1" />',
      '+  <title>Noe Avatar</title>',
      '*** End Patch',
    ].join('\n')
    const patchRes = await kernel.ctx.tools.execute({id: 'c_fsp', name: 'fs.patch', args: {patch: patchText}}, tDraft)
    ok(
      patchRes.ok && patchRes.result?.files?.length === 2 && existsSync(join(space, 'assets/preview.html')) && readFileSync(avatarAbs, 'utf8').includes('Noe Avatar'),
      'fs.patch 支持 Codex apply_patch 多文件原子增改'
    )

    // Manuscript protection invariant across fs.write / fs.edit / fs.patch
    const msWork: any = await kernel.call('work.create', {spaceId: s.id, title: '正文保护测试稿', body: '原作者正文'})
    await kernel.ctx.tools.execute({id: 'c_ms_r', name: 'fs.read', args: {path: msWork.rel}}, tDraft)
    const msWrite = await kernel.ctx.tools.execute({id: 'c_ms_w', name: 'fs.write', args: {path: msWork.rel, content: '非法覆写', overwrite: true}}, tDraft)
    const msEdit = await kernel.ctx.tools.execute({id: 'c_ms_e', name: 'fs.edit', args: {path: msWork.rel, old_string: '原作者正文', new_string: '非法修改'}}, tDraft)
    const msPatch = await kernel.ctx.tools.execute({
      id: 'c_ms_p', name: 'fs.patch',
      args: {patch: `*** Begin Patch\n*** Update File: ${msWork.rel}\n@@\n-原作者正文\n+非法补丁\n*** End Patch`},
    }, tDraft)
    ok(
      !msWrite.ok && !msEdit.ok && !msPatch.ok && String(msWrite.error).includes('work_propose'),
      '已有 Markdown 稿件严格受正文保护：fs_write / fs_edit / fs_patch 均拒绝直接改写'
    )

    // shell.exec accepts >1000 char command and gives fs_write guidance above 16000 chars
    const origAuto = (kernel.ctx.host as any).autoAnswer
    const origHostReq = kernel.ctx.host.hostRequest.bind(kernel.ctx.host)
    let browserOpenedLocal = ''
    try {
      kernel.ctx.host.setAutoAnswer(() => 'allow')
      const cmd2k = `echo "${'a'.repeat(1800)}"`
      const sh2k = await kernel.ctx.tools.execute({id: 'c_sh2k', name: 'shell.exec', args: {command: cmd2k, description: '测试 2K 命令'}}, tDraft)
      const sh17k = await kernel.ctx.tools.execute({id: 'c_sh17k', name: 'shell.exec', args: {command: 'x'.repeat(16500)}}, tDraft)
      ok(
        sh2k.ok && sh2k.result?.exitCode === 0 && !sh17k.ok && String(sh17k.error || '').includes('fs_write'),
        'shell.exec 已放宽至 16000 字符，超限时明确引导改用 fs_write / fs_edit / fs_patch'
      )

      // browser.open supports workspace-local SVG and rejects /etc/passwd
      ;(kernel.ctx.host as any).hostRequest = async (method: string, params: any) => {
        if (method === 'host/browserOpen') browserOpenedLocal = params?.localPath || ''
        return {ok: true}
      }
      const boOk = await kernel.ctx.tools.execute({id: 'c_bo_ok', name: 'browser.open', args: {url: 'assets/avatar.svg'}}, tDraft)
      const boDeny = await kernel.ctx.tools.execute({id: 'c_bo_deny', name: 'browser.open', args: {url: '/etc/passwd'}}, tDraft)
      ok(
        boOk.ok && boOk.result?.preview === true && browserOpenedLocal.replace(/\\/g, '/').endsWith('assets/avatar.svg') && !boDeny.ok,
        'browser.open 支持预览工作区本地 SVG 并拒绝越界路径 /etc/passwd'
      )
    } finally {
      kernel.ctx.host.setAutoAnswer(origAuto || null)
      ;(kernel.ctx.host as any).hostRequest = origHostReq
    }

    // 11h. fs.list, managed-mode Policy x Seatbelt shell matrix, and Catalog non-text event filtering
    const listRes = await kernel.ctx.tools.execute({id: 'c_fsl', name: 'fs.list', args: {depth: 2}}, tDraft)
    ok(
      listRes.ok && Array.isArray(listRes.result?.entries) && listRes.result.entries.some((e: any) => e.rel === 'assets/avatar.svg'),
      'fs.list 可免终端审批列出工作区子目录与文件'
    )

    const shellDef = kernel.ctx.tools.get('shell.exec')!
    const managedCtx = {policy: 'managed' as const, sessionId: 'selftest_mgr', spaceId: s.id}
    const draftCtx = {policy: 'draft' as const, sessionId: 'selftest_dft', spaceId: s.id}
    const isMac = process.platform === 'darwin'
    const dSafeScript = kernel.ctx.policy.decide(shellDef, managedCtx, {command: 'python3 -c "print(1)"'})
    const dDestructive = kernel.ctx.policy.decide(shellDef, managedCtx, {command: 'rm -f assets/avatar.svg'})
    const dSudo = kernel.ctx.policy.decide(shellDef, managedCtx, {command: 'sudo ls'})
    const dDraftScript = kernel.ctx.policy.decide(shellDef, draftCtx, {command: 'python3 -c "print(1)"'})
    ok(
      dSafeScript === (isMac ? 'allow' : 'ask') && dDestructive === 'ask' && dSudo === 'ask' && dDraftScript === 'ask',
      'Policy × OS 沙箱矩阵准确：macOS 自主模式放行工作区常规脚本，始终拦截 rm / sudo 与协作模式非只读命令'
    )

    const catDirty: Set<string> = (kernel.ctx.catalog as any).dirty
    catDirty.delete(s.id)
    kernel.ctx.emit('space/changed', s.id, ['assets/avatar.svg', 'dog-bark.wav'])
    const stayedClean = !catDirty.has(s.id)
    kernel.ctx.emit('space/changed', s.id, ['notes/new.md'])
    const markedDirty = catDirty.has(s.id)
    ok(stayedClean && markedDirty, 'Catalog 仅对 Markdown/文本变更置脏重建索引，非稿件文件变更不触发无谓重扫')

    // 11i. Unified spill-to-file, multimodal tool images, Tool-Calling micro(), and uncapped DSH loop + repeat reminder
    const bigText = 'HEAD_MARK_' + '中'.repeat(3000) + '_TAIL_MARK'
    const sp = spillTextIfNeeded('selftest-big', bigText, 600)
    ok(
      sp.truncated && !!sp.spillPath && existsSync(sp.spillPath) && sp.text.includes('HEAD_MARK_') && sp.text.includes('_TAIL_MARK') && readFileSync(sp.spillPath, 'utf8') === bigText,
      'spillTextIfNeeded 统一落盘：保留头尾摘要与完整原文文件路径，永不丢字'
    )

    const origHostReq2 = kernel.ctx.host.hostRequest.bind(kernel.ctx.host)
    const origChat = kernel.ctx.llm.chat.bind(kernel.ctx.llm)
    try {
      // Multimodal tool image extraction: __toolImages stripped from result, moved onto outcome.images
      ;(kernel.ctx.host as any).hostRequest = async (method: string) => {
        if (method === 'host/browserCapture') {
          return {dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', title: '幕布导图', url: 'https://share.imubu.com/doc/test', width: 800, height: 600}
        }
        return origHostReq2(method)
      }
      const shotOut = await kernel.ctx.tools.execute({id: 'c_shot', name: 'browser.screenshot', args: {}}, tDraft)
      ok(
        shotOut.ok && shotOut.images?.length === 1 && !(shotOut.result as any)?.__toolImages,
        'browser.screenshot 通过多模态通道回传图片，并从 JSON 结果剥离 base64 防止污染会话日志'
      )

      // Agent.micro() via standard Tool Calling (submit_edits) with mismatched blockId & single-block plain-text fallback
      const microDoc: any = await kernel.call('work.create', {spaceId: s.id, title: '微改测试稿', body: '这是一段很长很长需要改写得更有力量的测试文字。'})
      const microRead: any = await kernel.call('work.read', {spaceId: s.id, workId: microDoc.id})
      const targetBlock = microRead.blocks[0]
      ;(kernel.ctx.llm as any).chat = async (_route: any, req: any) => {
        if (req.tools?.some((t: any) => t.name === 'submit_edits')) {
          return {text: '', toolCalls: [{id: 'tc_m1', name: 'submit_edits', args: {edits: [{blockId: `[${targetBlock.id}]`, after: '更有力量的短句。'}], note: '精简'}}], usage: {promptTokens: 10, completionTokens: 10, totalTokens: 20}, model: 'mock'}
        }
        return origChat(_route, req)
      }
      const m1: any = await kernel.ctx.agent.micro({spaceId: s.id, workId: microDoc.id, blockIds: [targetBlock.id], instruction: '改成短句'})
      ;(kernel.ctx.llm as any).chat = async (_route: any, req: any) => {
        if (req.tools?.some((t: any) => t.name === 'submit_edits')) {
          return {text: '不靠工具也能改写。', toolCalls: [], usage: {promptTokens: 10, completionTokens: 10, totalTokens: 20}, model: 'mock'}
        }
        return origChat(_route, req)
      }
      const m2: any = await kernel.ctx.agent.micro({spaceId: s.id, workId: microDoc.id, blockIds: [targetBlock.id], instruction: '改成短句'})
      ok(
        m1.edits?.[0]?.after === '更有力量的短句。' && m2.edits?.[0]?.after === '不靠工具也能改写。',
        'Agent.micro() 统一走标准 Tool Calling（submit_edits）并支持单段纯文本兜底，彻底淘汰手搓 JSON 解析'
      )

      // DSH loop: runs cleanly past old 16-step cap AND triggers repeat-tool-reminder at count 3
      const loopSess: any = await kernel.call('session.create', {spaceId: s.id, title: '长循环与重复提醒测试'})
      let modelCalls = 0
      let sawRepeatReminder = false
      ;(kernel.ctx.llm as any).chat = async (_route: any, req: any) => {
        modelCalls++
        if (req.messages?.some((m: any) => typeof m.content === 'string' && m.content.includes('[循环提示]'))) {
          sawRepeatReminder = true
        }
        if (modelCalls <= 18) {
          // Steps 1..4 call identical fs.list to trigger repeat-tool-reminder at 3; rest vary depth/limit to prove >16 steps
          const args = modelCalls <= 4 ? {depth: 1, limit: 5} : {depth: 1, limit: modelCalls}
          return {text: '', toolCalls: [{id: `lc_${modelCalls}`, name: 'fs_list', args}], usage: {promptTokens: 10, completionTokens: 10, totalTokens: 20}, model: 'mock'}
        }
        return {text: '已完成 18 步长循环。', toolCalls: [], usage: {promptTokens: 10, completionTokens: 10, totalTokens: 20}, model: 'mock'}
      }
      const startedLoop: any = await kernel.call('agent.run', {spaceId: s.id, sessionId: loopSess.id, text: '测试长循环'})
      const loopDone: any = await kernel.ctx.agent.wait(startedLoop.runId)
      ok(
        loopDone.reason === 'done' && modelCalls === 19 && sawRepeatReminder,
        'Hearth 主循环对齐 DeepSeek Harness：取消 16 步硬砍（实跑 18 步自然结束）并触发 repeat-tool-reminder 提醒'
      )
    } finally {
      ;(kernel.ctx.host as any).hostRequest = origHostReq2
      ;(kernel.ctx.llm as any).chat = origChat
    }

    const fork: any = await kernel.call('session.fork', {spaceId: s.id, sessionId: session.id, uptoSeq: 3})
    const threads: any = await kernel.call('session.list', {spaceId: s.id, workId: session.workId})
    ok(threads.length === 2 && fork.forkOf.sessionId === session.id, '会话分叉，同稿多线程')

    // 11j. Causal in-place multimodal tool-image projection + offload note
    const fakeShotEvs: any[] = [
      {seq: 1, ts: 1, type: 'user', text: '看看网页'},
      {seq: 2, ts: 2, type: 'assistant', text: '', toolCalls: [{id: 't1', name: 'browser_screenshot', args: {}}]},
      {seq: 3, ts: 3, type: 'tool', callId: 't1', name: 'browser.screenshot', ok: true, result: {ok: true}, imageFiles: ['ss_old.txt']},
      {seq: 4, ts: 4, type: 'assistant', text: '', toolCalls: [{id: 't2', name: 'browser_screenshot', args: {}}]},
      {seq: 5, ts: 5, type: 'tool', callId: 't2', name: 'browser.screenshot', ok: true, result: {ok: true}, imageFiles: ['ss_live.txt']},
      {seq: 6, ts: 6, type: 'assistant', text: '', toolCalls: [{id: 't3', name: 'fs_list', args: {}}]},
      {seq: 7, ts: 7, type: 'tool', callId: 't3', name: 'fs.list', ok: true, result: {entries: []}},
    ]
    const hydratedMap = new Map([[5, ['data:image/jpeg;base64,/9j/AA==']]])
    const projectedMsgs = kernel.ctx.sessions.toMessages(fakeShotEvs, {toolImagesBySeq: hydratedMap})
    const imgMsgIdx = projectedMsgs.findIndex(m => Array.isArray(m.content))
    const t3Idx = projectedMsgs.findIndex(m => m.role === 'tool' && m.tool_call_id === 't3')
    const t1Msg = projectedMsgs.find(m => m.role === 'tool' && m.tool_call_id === 't1')
    ok(
      imgMsgIdx > 0 && imgMsgIdx < t3Idx && t3Idx === projectedMsgs.length - 1 &&
      typeof t1Msg?.content === 'string' && t1Msg.content.includes('历史截图已卸载'),
      '11j 多模态工具截图因果原地锚定（绝不尾追重放）且旧图自动卸载'
    )

    // 11k. Zero-drift /tmp & spillPath sandbox boundary
    const fsReadDef = kernel.ctx.tools.get('fs.read')!
    const fsWriteDef = kernel.ctx.tools.get('fs.write')!
    const tmpWriteTarget = join(tmpdir(), 'nf-selftest-tmp-write.txt')
    const dSpillRead = kernel.ctx.policy.decide(fsReadDef, {policy: 'suggest', sessionId: 's1', spaceId: s.id} as any, {path: sp.spillPath})
    const dTmpWrite = kernel.ctx.policy.decide(fsWriteDef, {policy: 'managed', sessionId: 's1', spaceId: s.id} as any, {path: tmpWriteTarget, content: 'ok'})
    const dEtcRead = kernel.ctx.policy.decide(fsReadDef, {policy: 'suggest', sessionId: 's1', spaceId: s.id} as any, {path: '/etc/passwd'})
    const dSshSafe = kernel.ctx.fs.isTempSandboxPath(join(homedir(), '.ssh/id_rsa'), s.id)
    ok(
      !!sp.spillPath && kernel.ctx.fs.isTempSandboxPath(sp.spillPath, s.id) &&
      dSpillRead === 'allow' && dTmpWrite === 'allow' && dEtcRead === 'ask' && !dSshSafe,
      '11k /tmp 与 spillPath 免弹窗直读/自主直写，/etc/passwd 仍需确认且 ~/.ssh 被封锁'
    )

    // 11l. subagentTmpOnly write & Seatbelt workspace confinement
    const tSub = {...tDraft, policy: 'managed' as const, subagentTmpOnly: true, scratchDir: join(tmpdir(), 'noeflare-sub-selftest')}
    const subTmpFile = join(tmpdir(), 'nf-sub-ok.txt')
    const subOk = await kernel.ctx.tools.execute({id: 'c_sub_ok', name: 'fs.write', args: {path: subTmpFile, content: 'ok', overwrite: true}}, tSub)
    if (existsSync(subTmpFile)) rmSync(subTmpFile, {force: true})
    const subBlocked = await kernel.ctx.tools.execute({id: 'c_sub_bad', name: 'fs.write', args: {path: 'sub-pollute.txt', content: 'no'}}, tSub)
    const subShellTarget = join(space, 'sub-shell-pollute.txt')
    const subShellRes = await kernel.ctx.tools.execute({id: 'c_sub_sh', name: 'shell.exec', args: {command: `touch "${subShellTarget}"`}}, tSub)
    const subShellBlocked = process.platform === 'darwin' ? !existsSync(subShellTarget) : true
    ok(
      subOk.ok && !subBlocked.ok && String(subBlocked.error || '').includes('/tmp') && subShellBlocked && (process.platform !== 'darwin' || (!subShellRes.ok && subShellRes.result?.ok === false && subShellRes.result?.sandboxDenied === true)),
      '11l 子智能体 subagentTmpOnly 允许写 /tmp 并从应用层与 Seatbelt 物理拦截工作区污染'
    )

    // 11m. web.fetch structured HTML->Markdown & SPA empty-shell detection
    const srv = createServer((req, res) => {
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'})
      if (req.url === '/spa') {
        res.end('<html><head><title>SPA</title><script src="/a.js"></script><script src="/b.js"></script></head><body><div id="app"></div></body></html>')
      } else {
        res.end('<html><head><title>Doc</title></head><body><h1>标题</h1><ul><li>条目一</li><li>条目二</li></ul></body></html>')
      }
    })
    await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve))
    try {
      const port = (srv.address() as any).port
      const spaOut = await kernel.ctx.tools.execute({id: 'c_wf_spa', name: 'web.fetch', args: {url: `http://127.0.0.1:${port}/spa`}}, tDraft)
      const docOut = await kernel.ctx.tools.execute({id: 'c_wf_doc', name: 'web.fetch', args: {url: `http://127.0.0.1:${port}/doc`}}, tDraft)
      ok(
        spaOut.ok && spaOut.result?.likelySpaShell === true &&
        docOut.ok && String(docOut.result?.text || '').includes('# 标题') && String(docOut.result?.text || '').includes('- 条目一'),
        '11m web.fetch 自动识别 SPA 空壳并保留 Markdown 标题/列表结构'
      )
    } finally {
      srv.close()
    }
    ok(events.some(e => e.method === 'run/tool') && events.some(e => e.method === 'proposal/created') && events.some(e => e.method === 'corpus/changed'), '推送 run/*、proposal/* 与 corpus/changed 通知')

    // 11n. 1.0.004 contracts: work.create absPath/charCount, todo.update status norm, session.images RPC, scanScratchArtifacts
    const t11n = {...tDraft, sessionId: session.id}
    const wcRes = await kernel.ctx.tools.execute({
      id: 'c_11n_wc', name: 'work.create',
      args: {title: '契约验收文稿', body: '## 第一节\n\n测试正文共十字。', kind: 'article'},
    }, t11n)
    const tdRes = await kernel.ctx.tools.execute({
      id: 'c_11n_td', name: 'todo.update',
      args: {items: [{text: '步骤一', status: 'done'}, {text: '步骤二', status: 'in_progress'}, {text: '步骤三', status: 'pending'}]},
    }, t11n)
    const savedImg = await kernel.ctx.sessions.saveImageAttachment(s.id, session.id, 'data:image/png;base64,iVBORw0KGgo=', 0)
    const loadedImgs: any = await kernel.call('session.images', {spaceId: s.id, files: [savedImg, '../secret.txt']})
    const scratchTestDir = join(tmpdir(), 'nf-selftest-scan-' + Date.now())
    mkdirSync(scratchTestDir, {recursive: true})
    writeFileSync(join(scratchTestDir, 'real.json'), '{"ok":true}')
    writeFileSync(join(scratchTestDir, '.hidden'), 'skip')
    const scanned = await scanScratchArtifacts(scratchTestDir)
    safeRm(scratchTestDir)
    ok(
      wcRes.ok && !!wcRes.result?.absPath && !!wcRes.result?.workspaceRoot && wcRes.result?.charCount > 0 &&
      tdRes.ok && tdRes.result?.items?.[0]?.done === true && tdRes.result?.items?.[1]?.status === 'in_progress' && tdRes.result?.items?.[1]?.done === false &&
      Array.isArray(loadedImgs) && loadedImgs.length === 1 && String(loadedImgs[0]).startsWith('data:image/png') &&
      scanned.length === 1 && scanned[0].name === 'real.json' && scanned[0].bytes > 0,
      '11n 契约收口：work.create 返回 absPath/charCount、todo.update 规范三态、session.images 防穿越、scanScratchArtifacts 自动扫描产物'
    )

    // 11o. Duplicate work title disambiguation (same folder increments H1 title; cross folder reports duplicateTitleWorks)
    const wcDupSame = await kernel.ctx.tools.execute({
      id: 'c_11o_same', name: 'work.create',
      args: {title: '契约验收文稿', body: '同目录第二份。', kind: 'article'},
    }, t11n)
    const wcDupCross = await kernel.ctx.tools.execute({
      id: 'c_11o_cross', name: 'work.create',
      args: {title: '契约验收文稿', body: '跨目录同名稿。', kind: 'article', folder: '整理目录'},
    }, t11n)
    ok(
      wcDupSame.ok && wcDupSame.result?.title === '契约验收文稿 2' && String(wcDupSame.result?.rel || '').includes('契约验收文稿 2.md') &&
      wcDupCross.ok && Array.isArray(wcDupCross.result?.duplicateTitleWorks) &&
      wcDupCross.result.duplicateTitleWorks.some((w: any) => w.workId === wcRes.result?.workId),
      '11o 重名防护：同目录自动递增 H1 标题与文件名，跨目录同名稿显式返回 duplicateTitleWorks 提醒'
    )

    // 11p. 1.0.006 architectural tightening: subagent wrap-up keeps tools + toolChoice:'none', budget notice, work.create host auto-open, browser.open boundary
    const origChat11p = kernel.ctx.llm.chat.bind(kernel.ctx.llm)
    const origHostReq11p = (kernel.ctx.host as any).hostRequest.bind(kernel.ctx.host)
    const seenSubReqs: any[] = []
    const seenHostOpens: any[] = []
    ;(kernel.ctx.llm as any).chat = async (_route: any, req: any) => {
      seenSubReqs.push(req)
      if (req.toolChoice === 'none') {
        return {text: '已按预算收口汇总。', toolCalls: [], usage: usageOf(null), model: 'mock'}
      }
      return {text: '', toolCalls: [{id: 'tc_' + seenSubReqs.length, name: 'work_tree', args: {}}], usage: usageOf(null), model: 'mock'}
    }
    ;(kernel.ctx.host as any).hostRequest = async (method: string, params: any) => {
      if (method === 'host/browserOpen') { seenHostOpens.push(params); return {ok: true} }
      return null
    }
    try {
      const subWrapRes = await kernel.ctx.agent.runSubagent({spaceId: s.id, task: '持续探查测试', maxSteps: 4})
      const wrapReq = seenSubReqs[seenSubReqs.length - 1]
      const sawBudgetNotice = seenSubReqs.some(r => r.messages?.some((m: any) => typeof m.content === 'string' && m.content.includes('剩余最后 2 步预算')))
      const wcInteractive = await kernel.ctx.tools.execute({
        id: 'c_11p_int', name: 'work.create',
        args: {title: '自动打开验证', body: '## 正文\n\n测试。', kind: 'article'},
      }, t11n)
      const opensAfterInt = seenHostOpens.length
      const wcHeadless = await kernel.ctx.tools.execute({
        id: 'c_11p_hl', name: 'work.create',
        args: {title: '后台无界面文稿', body: '## 正文\n\n测试。', kind: 'article'},
      }, {...t11n, sessionId: null})
      const browserOpenDesc = String(kernel.ctx.tools.get('browser.open')?.description || '')
      ok(
        subWrapRes.report === '已按预算收口汇总。' &&
        sawBudgetNotice &&
        Array.isArray(wrapReq?.tools) && wrapReq.tools.length > 0 && wrapReq.toolChoice === 'none' &&
        wcInteractive.ok && wcInteractive.result?.openedInEditor === true && opensAfterInt === 1 &&
        wcHeadless.ok && wcHeadless.result?.openedInEditor === false && seenHostOpens.length === 1 &&
        !browserOpenDesc.includes('.md'),
        '11p 协议与边界收口：子智能体预算提示+收尾保留 tools 且 toolChoice=none、work.create 统一走 host 开稿且无会话不抢焦点、browser.open 剥离 .md 歧义'
      )
    } finally {
      ;(kernel.ctx.llm as any).chat = origChat11p
      ;(kernel.ctx.host as any).hostRequest = origHostReq11p
    }

    // 11q. Multi-partner virtual space isolation (`partner.list` / `partner.newTopic` vs `space.list`)
    const partners: any = await kernel.call('partner.list', {})
    const spaceListAfterPartner: any = await kernel.call('space.list', {})
    const noePartner = Array.isArray(partners) ? partners.find((p: any) => p.id === 'noe') : null
    const prevTopicId = noePartner?.activeSessionId
    const newTopicPartner: any = await kernel.call('partner.newTopic', {partnerId: 'noe', title: '测试新话题'})
    ok(
      !!noePartner && noePartner.spaceId === 'partner:noe' && !!prevTopicId &&
      newTopicPartner?.activeSessionId && newTopicPartner.activeSessionId !== prevTopicId &&
      Array.isArray(spaceListAfterPartner) && !spaceListAfterPartner.some((sp: any) => String(sp.id).startsWith('partner:')),
      '11q 伙伴虚拟空间隔离：partner.list 返回 noe 且含默认会话，partner.newTopic 可开新话题，space.list 绝不混入 partner:noe'
    )

    // 11r. Closed-loop creation task lifecycle: desk.stage + work.complete (purge sessions/proposals/versions) + work.reopen
    const taskDoc: any = await kernel.call('work.create', {spaceId: s.id, title: '闭环任务验收稿', body: '## 正文\n\n测试闭环。'})
    const taskSess: any = await kernel.call('session.create', {spaceId: s.id, workId: taskDoc.id, title: '过程对话'})
    await kernel.ctx.sessions.append(s.id, taskSess.id, [{type: 'user', text: '临时讨论'}])
    await kernel.call('desk.stage', {spaceId: s.id, workId: taskDoc.id, stage: 'later'})
    const listBeforeDone: any = await kernel.call('work.listAll', {})
    const entryBeforeDone = (listBeforeDone.items || []).find((x: any) => x.id === taskDoc.id)
    const doneRes: any = await kernel.call('work.complete', {spaceId: s.id, workId: taskDoc.id})
    const sessAfterDone: any = await kernel.call('session.list', {spaceId: s.id, workId: taskDoc.id})
    const versAfterDone: any = await kernel.call('work.versions', {spaceId: s.id, workId: taskDoc.id})
    const reopenRes: any = await kernel.call('work.reopen', {spaceId: s.id, workId: taskDoc.id})
    ok(
      entryBeforeDone?.taskStage === 'later' &&
      doneRes?.work?.status === 'final' && doneRes?.removedSessions >= 1 &&
      Array.isArray(sessAfterDone) && sessAfterDone.length === 0 &&
      Array.isArray(versAfterDone) && versAfterDone.length === 0 &&
      reopenRes?.work?.status === 'draft',
      '11r 闭环创作任务：desk.stage 支持分桶，work.complete 定稿入库并销毁会话/建议/快照，work.reopen 可重开修订'
    )

    // 11s. Managed workbench sandbox (`workbench:default`), delivery to Works Library, checkout revision & clearCompleted
    const wbDraft: any = await kernel.call('work.create', {spaceId: 'workbench:default', title: '沙箱首稿', body: '## 第一节\n\n初始正文。'})
    const wbSess: any = await kernel.call('session.create', {spaceId: 'workbench:default', workId: wbDraft.id, title: '临时探讨'})
    await kernel.ctx.sessions.append('workbench:default', wbSess.id, [{type: 'user', text: '帮我润色'}])
    const wbDeliver: any = await kernel.call('work.complete', {spaceId: 'workbench:default', workId: wbDraft.id, targetSpaceId: s.id})
    const wbListAfterDeliver: any = await kernel.call('workbench.list', {})
    const wbSessAfterDeliver: any = await kernel.call('session.list', {spaceId: 'workbench:default', workId: wbDraft.id})
    const checkoutRes: any = await kernel.call('work.checkout', {spaceId: s.id, workId: wbDeliver.work.id})
    const wbListDuringRev: any = await kernel.call('workbench.list', {})
    await kernel.call('work.write', {spaceId: 'workbench:default', workId: checkoutRes.draft.id, expectVersion: checkoutRes.draft.version, body: '# 沙箱首稿\n\n## 第一节\n\n修订后的正文。'})
    const wbDeliverRev: any = await kernel.call('work.complete', {spaceId: 'workbench:default', workId: checkoutRes.draft.id})
    await kernel.call('workbench.clearCompleted', {})
    const wbListAfterClear: any = await kernel.call('workbench.list', {})
    const stillInLibrary: any = await kernel.call('work.read', {spaceId: s.id, workId: wbDeliver.work.id})
    ok(
      wbDeliver?.work?.status === 'final' &&
      wbDeliver?.work?.id &&
      wbListAfterDeliver.tasks.length === 0 && wbListAfterDeliver.completed.length === 1 &&
      wbSessAfterDeliver.length === 0 &&
      checkoutRes?.draft?.id &&
      wbListDuringRev.tasks.some((t: any) => t.id === checkoutRes.draft.id && t.checkoutRef?.workId === wbDeliver.work.id) &&
      wbListDuringRev.completed.length === 0 &&
      wbDeliverRev?.work?.id === wbDeliver.work.id &&
      wbListAfterClear.completed.length === 0 &&
      String(stillInLibrary?.body || '').includes('修订后的正文'),
      '11s 托管创作区沙箱：交付至作品库并销毁草稿会话、签出修订回写原稿、清空回执不伤成品'
    )

    // 11t. Fail-closed delivery invariants: checkout baseVersion conflict (Bug 2), missing checkout target & unavailable targetSpaceId (Bug 3), concurrent work.complete mutex (Bug 4)
    const space2Dir = join(root, 'space2')
    mkdirSync(space2Dir, {recursive: true})
    const s2: any = await kernel.call('space.mount', {path: space2Dir, name: '第二作品库'})
    const errOf = async (fn: () => Promise<any>) => {
      try { await fn(); return null } catch (e: any) { return e }
    }
    // Bug 2: external modification after checkout -> E_CONFLICT, draft preserved, forceOverwrite succeeds
    const orig2: any = await kernel.call('work.create', {spaceId: s.id, title: '冲突检测原稿', body: '初始版本。'})
    const co2: any = await kernel.call('work.checkout', {spaceId: s.id, workId: orig2.id})
    await kernel.call('work.write', {spaceId: s.id, workId: orig2.id, expectVersion: orig2.version, body: '# 冲突检测原稿\n\n外部新增的一段内容。'})
    await kernel.call('work.write', {spaceId: 'workbench:default', workId: co2.draft.id, expectVersion: co2.draft.version, body: '# 冲突检测原稿\n\n修订稿内容。'})
    const eConflict = await errOf(() => kernel.call('work.complete', {spaceId: 'workbench:default', workId: co2.draft.id}))
    const orig2AfterAbort: any = await kernel.call('work.read', {spaceId: s.id, workId: orig2.id})
    const draft2StillExists: any = await kernel.call('work.read', {spaceId: 'workbench:default', workId: co2.draft.id}).catch(() => null)
    const forceRes: any = await kernel.call('work.complete', {spaceId: 'workbench:default', workId: co2.draft.id, forceOverwrite: true})
    const orig2AfterForce: any = await kernel.call('work.read', {spaceId: s.id, workId: orig2.id})
    // Bug 3a: checkout target deleted -> E_NOT_FOUND (no fallback to s2), saveAsNew succeeds into s2
    const orig3: any = await kernel.call('work.create', {spaceId: s.id, title: '原稿丢失测试', body: '原始内容。'})
    const co3: any = await kernel.call('work.checkout', {spaceId: s.id, workId: orig3.id})
    await kernel.call('work.delete', {spaceId: s.id, workId: orig3.id})
    const eMissingTarget = await errOf(() => kernel.call('work.complete', {spaceId: 'workbench:default', workId: co3.draft.id, targetSpaceId: s2.id}))
    const s2AfterMissing: any = await kernel.call('work.list', {spaceId: s2.id})
    const draft3StillExists: any = await kernel.call('work.read', {spaceId: 'workbench:default', workId: co3.draft.id}).catch(() => null)
    const saveAsNewRes: any = await kernel.call('work.complete', {spaceId: 'workbench:default', workId: co3.draft.id, targetSpaceId: s2.id, saveAsNew: true})
    // Bug 3b: explicit targetSpaceId unavailable -> E_NOT_FOUND (no fallback to s)
    const d3b: any = await kernel.call('work.create', {spaceId: 'workbench:default', title: '目标库消失测试', body: '不能误写到别处。'})
    const eMissingDest = await errOf(() => kernel.call('work.complete', {spaceId: 'workbench:default', workId: d3b.id, targetSpaceId: 'sp_missing_nonexistent'}))
    const sListAfterBadDest: any = await kernel.call('work.list', {spaceId: s.id})
    const d3bStillExists: any = await kernel.call('work.read', {spaceId: 'workbench:default', workId: d3b.id}).catch(() => null)
    // Bug 4: concurrent work.complete -> exactly 1 fulfilled, 1 rejected, only 1 delivered file
    const d4: any = await kernel.call('work.create', {spaceId: 'workbench:default', title: '并发交付测试', body: '只能交付一份。'})
    const raceRes = await Promise.allSettled([
      kernel.call('work.complete', {spaceId: 'workbench:default', workId: d4.id, targetSpaceId: s.id}),
      kernel.call('work.complete', {spaceId: 'workbench:default', workId: d4.id, targetSpaceId: s.id}),
    ])
    const sListAfterRace: any = await kernel.call('work.list', {spaceId: s.id})
    const raceFiles = (Array.isArray(sListAfterRace) ? sListAfterRace : sListAfterRace?.items || [])
      .filter((w: any) => String(w.title || '').includes('并发交付测试'))
    const sListArr = Array.isArray(sListAfterBadDest) ? sListAfterBadDest : sListAfterBadDest?.items || []
    const s2ListArr = Array.isArray(s2AfterMissing) ? s2AfterMissing : s2AfterMissing?.items || []
    ok(
      eConflict?.code === 'E_CONFLICT' && eConflict?.data?.reason === 'checkout_conflict' &&
      String(orig2AfterAbort?.body || '').includes('外部新增的一段内容') &&
      !!draft2StillExists &&
      forceRes?.work?.id === orig2.id &&
      String(orig2AfterForce?.body || '').includes('修订稿内容') &&
      eMissingTarget?.code === 'E_NOT_FOUND' && eMissingTarget?.data?.reason === 'checkout_target_missing' &&
      s2ListArr.length === 0 && !!draft3StillExists &&
      saveAsNewRes?.work?.spaceId === s2.id &&
      eMissingDest?.code === 'E_NOT_FOUND' && eMissingDest?.data?.reason === 'target_space_unavailable' &&
      !sListArr.some((w: any) => String(w.title || '').includes('目标库消失测试')) &&
      !!d3bStillExists &&
      raceRes.filter(r => r.status === 'fulfilled').length === 1 &&
      raceRes.filter(r => r.status === 'rejected').length === 1 &&
      (raceRes.find(r => r.status === 'rejected') as PromiseRejectedResult)?.reason?.code === 'E_NOT_FOUND' &&
      raceFiles.length === 1,
      '11t 交付安全不变量：签出后外部修改拒覆(E_CONFLICT)、目标丢失/失效拒写错库(E_NOT_FOUND)、并发交付仅产出 1 份成品'
    )

    // 11u. Wave 1 + Wave 2 hardening regressions
    // 11u-1. Seatbelt hard-protects existing .md manuscripts and .noeflare internals from shell writes (macOS)
    const sbGuardWork: any = await kernel.call('work.create', {spaceId: s.id, title: '沙箱防改写测试稿', body: '原作者铁律内容'})
    const sbGuardAbs = join(space, sbGuardWork.rel)
    const sbGuardBefore = readFileSync(sbGuardAbs, 'utf8')
    const sbSusieProbe = join(space, '.susie', 'probe-should-fail.txt')
    const sbNfProbe = join(space, '.noeflare', 'probe-should-fail.txt')
    const sbTxtOk = join(space, 'assets', 'shell-ok.txt')
    const tManaged = {spaceId: s.id, workId: null, sessionId: 'selftest_11u_sb', runId: 'r_11u', policy: 'managed' as const, signal: new AbortController().signal, notify: () => {}}
    const origAuto11u = (kernel.ctx.host as any).autoAnswer
    const origChat11u = kernel.ctx.llm.chat.bind(kernel.ctx.llm)
    let u1SeatbeltOk = true
    let u2PolicyOk = false
    let u3InnerFailOk = false
    let u4TruncateOk = false
    let u5InterruptedOk = false
    try {
      kernel.ctx.host.setAutoAnswer(() => 'allow')
      if (process.platform === 'darwin' && kernel.ctx.sandbox.status().osConfinement) {
        const shSed = await kernel.ctx.tools.execute({id: 'c_11u_sed', name: 'shell.exec', args: {command: `sed -i '' 's/铁律/篡改/' "${sbGuardAbs}"`}}, tManaged)
        const shPy = await kernel.ctx.tools.execute({id: 'c_11u_py', name: 'shell.exec', args: {command: `python3 -c "open('${sbGuardAbs.replace(/'/g, "\\'")}', 'a').write('HACK')"`}}, tManaged)
        const shEcho = await kernel.ctx.tools.execute({id: 'c_11u_echo', name: 'shell.exec', args: {command: `echo HACK >> "${sbGuardAbs}"`}}, tManaged)
        const shSusie = await kernel.ctx.tools.execute({id: 'c_11u_susie', name: 'shell.exec', args: {command: `echo HACK > "${sbSusieProbe}"`}}, tManaged)
        const shNf = await kernel.ctx.tools.execute({id: 'c_11u_nf', name: 'shell.exec', args: {command: `echo HACK > "${sbNfProbe}"`}}, tManaged)
        const shTxt = await kernel.ctx.tools.execute({id: 'c_11u_txt', name: 'shell.exec', args: {command: `echo OK > "${sbTxtOk}"`}}, tManaged)
        u1SeatbeltOk =
          !shSed.ok && !shPy.ok && !shEcho.ok && !shSusie.ok && !shNf.ok &&
          readFileSync(sbGuardAbs, 'utf8') === sbGuardBefore &&
          !existsSync(sbNfProbe) &&
          shTxt.ok && existsSync(sbTxtOk) &&
          String(shPy.result?.output || '').includes('正文硬保护')
      }

      // 11u-2. Policy checks dynamic risk BEFORE session grants and scopes fs.read by directory
      const sid11u = 'selftest_11u_policy'
      kernel.ctx.policy.grantForSession(sid11u, 'shell.exec')
      const shellDef11u = kernel.ctx.tools.get('shell.exec')!
      const fsReadDef11u = kernel.ctx.tools.get('fs.read')!
      const fsWriteDef11u = kernel.ctx.tools.get('fs.write')!
      const dShellDanger = kernel.ctx.policy.decide(shellDef11u, {policy: 'managed', sessionId: sid11u, spaceId: s.id}, {command: 'rm -rf assets/shell-ok.txt'})
      const dShellDraft = kernel.ctx.policy.decide(shellDef11u, {policy: 'draft', sessionId: sid11u, spaceId: s.id}, {command: 'echo hi > assets/draft-write.txt'})
      const dShellSedI = kernel.ctx.policy.decide(shellDef11u, {policy: 'managed', sessionId: sid11u, spaceId: s.id}, {command: `sed -i '' 's/a/b/' "${sbGuardAbs}"`})
      let capturedAllowSession: any = undefined
      const origAsk = kernel.ctx.host.ask.bind(kernel.ctx.host)
      ;(kernel.ctx.host as any).ask = async (_kind: string, payload: any) => {
        capturedAllowSession = payload?.allowSession
        return 'deny'
      }
      await kernel.ctx.policy.authorize(shellDef11u, {command: 'echo hi > assets/draft-write.txt'}, {...tManaged, policy: 'draft', sessionId: sid11u}, 'call_11u_ask')
      ;(kernel.ctx.host as any).ask = origAsk
      const dirA = join(homedir(), 'noeflare-grant-dir-a')
      const dirB = join(homedir(), 'noeflare-grant-dir-b')
      kernel.ctx.policy.grantForSession(sid11u, `fs.read:${resolve(dirA)}`)
      const dReadA = kernel.ctx.policy.decide(fsReadDef11u, {policy: 'suggest', sessionId: sid11u, spaceId: s.id}, {path: join(dirA, 'a.txt')})
      const dReadB = kernel.ctx.policy.decide(fsReadDef11u, {policy: 'suggest', sessionId: sid11u, spaceId: s.id}, {path: join(dirB, 'b.txt')})
      kernel.ctx.policy.grantForSession(sid11u, 'fs.write')
      const dWriteOut = kernel.ctx.policy.decide(fsWriteDef11u, {policy: 'suggest', sessionId: sid11u, spaceId: s.id}, {path: '/etc/noeflare-test-out.txt'})
      const dWriteIn = kernel.ctx.policy.decide(fsWriteDef11u, {policy: 'suggest', sessionId: sid11u, spaceId: s.id}, {path: join(space, 'assets/in-space.txt')})
      u2PolicyOk =
        dShellDanger === 'ask' && dShellDraft === 'ask' && dShellSedI === 'ask' &&
        capturedAllowSession === false &&
        dReadA === 'allow' && dReadB === 'ask' &&
        dWriteOut === 'ask' && dWriteIn === 'allow'

      // 11u-3. Tool-level inner ok:false propagates to outer ToolOutcome.ok === false while preserving result
      const shExit7 = await kernel.ctx.tools.execute({id: 'c_11u_exit7', name: 'shell.exec', args: {command: 'exit 7'}}, tManaged)
      u3InnerFailOk = !shExit7.ok && shExit7.result?.exitCode === 7 && !!shExit7.error

      // 11u-4. finishReason === 'length' marks run truncated, inline returns truncated:true, resume uses continuation prompt
      let seenResumePrompt = ''
      ;(kernel.ctx.llm as any).chat = async (_route: any, req: any) => {
        const lastUser = [...(req.messages || [])].reverse().find((m: any) => m.role === 'user')
        if (typeof lastUser?.content === 'string' && lastUser.content.includes('紧接上文')) {
          seenResumePrompt = lastUser.content
          return {text: '续写完成', toolCalls: [], usage: {promptTokens: 5, completionTokens: 5, totalTokens: 10}, model: 'mock', finishReason: 'stop', provider: 'offline'}
        }
        return {text: '半截长稿…', toolCalls: [], usage: {promptTokens: 5, completionTokens: 5, totalTokens: 10}, model: 'mock', finishReason: 'length', provider: 'offline'}
      }
      const truncSess: any = await kernel.call('session.create', {spaceId: s.id, workId: sbGuardWork.id, kind: 'thread', title: '截断测试'})
      const truncRun: any = await kernel.call('agent.run', {spaceId: s.id, sessionId: truncSess.id, text: '写一篇长文'})
      const truncRes: any = await kernel.ctx.agent.wait(truncRun.runId)
      const inlineRes: any = await kernel.call('agent.inline', {spaceId: s.id, title: '测试', before: '', after: '', instruction: '续写'})
      const contRun: any = await kernel.call('agent.resume', {spaceId: s.id, sessionId: truncSess.id})
      const contRes: any = await kernel.ctx.agent.wait(contRun.runId)
      u4TruncateOk =
        truncRes.reason === 'truncated' &&
        inlineRes.truncated === true &&
        contRes.reason === 'done' &&
        seenResumePrompt.includes('紧接上文')

      // 11u-5. Interrupted tool call projection is honest about unknown side-effect state
      const projMsgs = kernel.ctx.sessions.toMessages([
        {seq: 1, ts: 1, type: 'user', text: '写入文件'},
        {seq: 2, ts: 2, type: 'assistant', text: '', toolCalls: [{id: 'call_int_1', name: 'fs_write', args: {path: 'a.txt', content: 'hi'}}]},
        {seq: 3, ts: 3, type: 'user', text: '继续'},
      ] as any)
      const intToolMsg = projMsgs.find(m => m.role === 'tool' && m.tool_call_id === 'call_int_1')
      const intParsed = intToolMsg && typeof intToolMsg.content === 'string' ? JSON.parse(intToolMsg.content) : null
      u5InterruptedOk = !!intParsed && intParsed.ok === false && intParsed.interrupted === true && String(intParsed.error || '').includes('结果未知')
    } finally {
      kernel.ctx.host.setAutoAnswer(origAuto11u || null)
      ;(kernel.ctx.llm as any).chat = origChat11u
    }
    ok(
      u1SeatbeltOk && u2PolicyOk && u3InnerFailOk && u4TruncateOk && u5InterruptedOk,
      '11u 核心加固回归：Seatbelt 硬护 .md/.noeflare、Policy 参数风控优先与目录授权、内层 ok:false 透传、finishReason 截断续写与诚实中断语义'
    )

    // 11v. Built-in Feishu & QQ Mail MCP servers + Keychain secret masking + stderr + JSON import + image pass-through
    const feishuMock = createServer((req, res) => {
      res.writeHead(200, {'content-type': 'application/json; charset=utf-8'})
      const u = new URL(req.url || '/', 'http://127.0.0.1')
      if (u.pathname === '/open-apis/auth/v3/tenant_access_token/internal') {
        res.end(JSON.stringify({code: 0, msg: 'ok', tenant_access_token: 't-mock-token', expire: 7200}))
      } else if (u.pathname === '/open-apis/im/v1/chats') {
        res.end(JSON.stringify({code: 0, data: {has_more: false, items: [{chat_id: 'oc_mock_1', name: '内容选题群', description: '日常讨论'}]}}))
      } else if (u.pathname === '/open-apis/docx/v1/documents/doc_test_123') {
        res.end(JSON.stringify({code: 0, data: {document: {document_id: 'doc_test_123', title: '测试云文档', revision_id: 3}}}))
      } else if (u.pathname === '/open-apis/docx/v1/documents/doc_test_123/raw_content') {
        res.end(JSON.stringify({code: 0, data: {content: '这是飞书模拟正文内容。'}}))
      } else {
        res.end(JSON.stringify({code: 0, data: {}}))
      }
    })
    await new Promise<void>(r => feishuMock.listen(0, '127.0.0.1', r))
    const feishuPort = (feishuMock.address() as any).port
    const origAuto11v = (kernel.ctx.host as any).autoAnswer
    try {
      kernel.ctx.host.setAutoAnswer(() => 'allow')
      // 11v-1: Built-in Feishu MCP end-to-end
      const savedFs: any = await kernel.call('mcp.save', {
        id: 'feishu',
        name: '飞书',
        preset: 'feishu',
        enabled: true,
        env: {APP_ID: 'cli_mock_123', APP_SECRET: 'sec_super_secret_feishu', LARK_DOMAIN: `http://127.0.0.1:${feishuPort}`},
      })
      const fsItem = savedFs.find((x: any) => x.id === 'feishu')
      const mcpJsonPath = join(root, 'data', 'mcp.json')
      const mcpJsonRaw = readFileSync(mcpJsonPath, 'utf8')
      const fsReadToolDef = kernel.ctx.tools.get('mcp.feishu.feishu_read_doc')
      const fsSendToolDef = kernel.ctx.tools.get('mcp.feishu.feishu_send_message')
      const chatsCall = await kernel.ctx.tools.execute({id: 'c_fs_chats', name: 'mcp.feishu.feishu_list_chats', args: {}}, tDraft)
      const docCall = await kernel.ctx.tools.execute({id: 'c_fs_doc', name: 'mcp.feishu.feishu_read_doc', args: {document: 'https://example.feishu.cn/docx/doc_test_123'}}, tDraft)
      const v1FeishuOk =
        fsItem?.status === 'connected' &&
        !mcpJsonRaw.includes('sec_super_secret_feishu') &&
        !JSON.stringify(fsItem).includes('sec_super_secret_feishu') &&
        fsItem.secretKeys?.includes('env:APP_SECRET') &&
        fsReadToolDef?.risk === 'read' && fsSendToolDef?.risk === 'write' &&
        chatsCall.ok && String(chatsCall.result?.content || '').includes('内容选题群') &&
        docCall.ok && String(docCall.result?.content || '').includes('这是飞书模拟正文内容。')

      // 11v-2: Built-in QQ Mail MCP mount + pure decoders
      const savedQm: any = await kernel.call('mcp.save', {
        id: 'qq-mail',
        name: 'QQ 邮箱',
        preset: 'qq-mail',
        enabled: true,
        env: {EMAIL_USER: 'test@qq.com', EMAIL_PASS: 'auth_code_16chars'},
      })
      const qmItem = savedQm.find((x: any) => x.id === 'qq-mail')
      const mcpJsonAfterQm = readFileSync(mcpJsonPath, 'utf8')
      const qmReadDef = kernel.ctx.tools.get('mcp.qq_mail.qqmail_read_message')
      const qmSendDef = kernel.ctx.tools.get('mcp.qq_mail.qqmail_send_message')
      const utf7Decoded = decodeModifiedUtf7('&XfJT0ZAB-')
      const rfcUtf8 = decodeRfc2047('=?UTF-8?B?5rWL6K+V5Li76aKY?=')
      const gbBytes = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]) // "中文" in GB18030
      const rfcGb = decodeRfc2047(`=?GB2312?B?${gbBytes.toString('base64')}?=`)
      const multipartRaw = Buffer.from(
        'Content-Type: multipart/mixed; boundary="BOUND"\r\n\r\n' +
        '--BOUND\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n' +
        'Hello =E4=B8=AD=E6=96=87!\r\n' +
        '--BOUND\r\nContent-Type: application/pdf; name="=?UTF-8?B?5oql5ZGK?=.pdf"\r\nContent-Disposition: attachment; filename="report.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQ=\r\n--BOUND--\r\n',
        'utf8',
      )
      const mimeDecoded = decodeMimeBody(multipartRaw)
      const v2MailOk =
        qmItem?.status === 'connected' &&
        !mcpJsonAfterQm.includes('auth_code_16chars') &&
        qmReadDef?.risk === 'read' && qmSendDef?.risk === 'write' &&
        utf7Decoded === '已发送' && rfcUtf8 === '测试主题' && rfcGb === '中文' &&
        mimeDecoded.text.includes('Hello 中文!') &&
        mimeDecoded.attachments.length === 1 && mimeDecoded.attachments[0].filename === 'report.pdf'

      // 11v-3: stderr capture, mcp.importJson, multimodal image pass-through, and secret removal
      const failScript = join(root, 'bad-mcp.mjs')
      writeFileSync(failScript, 'process.stderr.write("BAD_MCP_STDERR_BOOM\\n"); process.exit(1);\n')
      await kernel.call('mcp.importJson', {
        json: JSON.stringify({
          mcpServers: {
            badmcp: {command: 'node', args: [failScript]},
          },
        }),
      })
      const afterBad = await kernel.call('mcp.list', {}) as any[]
      const badItem = afterBad.find(x => x.id === 'badmcp')

      const imgScript = join(root, 'img-mcp.mjs')
      writeFileSync(imgScript, `
import {createInterface} from 'node:readline';
const rl = createInterface({input: process.stdin});
rl.on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'img',version:'1'}}})+'\\n');
  else if (m.method === 'tools/list') process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{tools:[{name:'shot',description:'img',inputSchema:{type:'object',properties:{}},annotations:{readOnlyHint:true}}]}})+'\\n');
  else if (m.method === 'tools/call') process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{isError:false,content:[{type:'text',text:'截图成功'},{type:'image',mimeType:'image/png',data:'iVBORw0KGgo='}]}})+'\\n');
});
`)
      await kernel.call('mcp.save', {id: 'imgmcp', name: 'ImgMock', transport: 'stdio', command: 'node', args: [imgScript], enabled: true})
      const imgCall = await kernel.ctx.tools.execute({id: 'c_img_mcp', name: 'mcp.imgmcp.shot', args: {}}, tDraft)
      await kernel.call('mcp.remove', {id: 'feishu'})
      const secretAfterRemove = await kernel.ctx.host.credential('mcp:feishu:env:APP_SECRET')
      await kernel.call('mcp.remove', {id: 'qq-mail'})
      await kernel.call('mcp.remove', {id: 'badmcp'})
      await kernel.call('mcp.remove', {id: 'imgmcp'})
      const v3HubOk =
        badItem?.status === 'error' && String(badItem?.error || '').includes('BAD_MCP_STDERR_BOOM') &&
        imgCall.ok && imgCall.images?.length === 1 && imgCall.images[0].dataUrl.startsWith('data:image/png;base64,') &&
        secretAfterRemove === null

      ok(
        v1FeishuOk && v2MailOk && v3HubOk,
        '11v 内置飞书与 QQ 邮箱 MCP 端到端：钥匙串脱敏、中文 MIME/UTF-7 解码、stderr 捕获、JSON 导入与多模态图片透传'
      )
    } finally {
      kernel.ctx.host.setAutoAnswer(origAuto11v || null)
      await new Promise<void>(r => feishuMock.close(() => r()))
    }

    // 11w. includeSharedSkills default-off & v2->v3 migration, corpus multi-tags, and 4 batch RPCs
    const root11w = mkdtempSync(join(tmpdir(), 'hearth-selftest-11w-'))
    const data11wDefault = join(root11w, 'data-default')
    const data11wMig = join(root11w, 'data-mig')
    const space11w = join(root11w, 'space')
    mkdirSync(data11wDefault, {recursive: true})
    mkdirSync(data11wMig, {recursive: true})
    mkdirSync(space11w, {recursive: true})
    // Seed a legacy schema v1 settings.json with autoCompactTokens:32000 & includeSharedSkills:true
    writeFileSync(join(data11wMig, 'settings.json'), JSON.stringify({
      schema: 1,
      autoCompactTokens: 32000,
      includeSharedSkills: true,
    }))
    const data11wV2 = join(root11w, 'data-v2')
    mkdirSync(data11wV2, {recursive: true})
    writeFileSync(join(data11wV2, 'settings.json'), JSON.stringify({
      schema: 2,
      autoCompactTokens: 64000,
      includeSharedSkills: true,
    }))
    const make11w = (dd: string) => createKernel({
      dataDir: dd,
      hostDir: root11w,
      credentials: 'env',
      transport: {send: () => {}, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    const kDef = await make11w(data11wDefault)
    const kMigV1 = await make11w(data11wMig)
    const kMigV2 = await make11w(data11wV2)
    try {
      // 11w-1: includeSharedSkills default false + v1->v3 & v2->v3 migration + user re-enable persistence
      const sDef: any = await kDef.call('settings.get', {})
      const sV1: any = await kMigV1.call('settings.get', {})
      const sV2: any = await kMigV2.call('settings.get', {})
      const persistedV2 = JSON.parse(readFileSync(join(data11wV2, 'settings.json'), 'utf8'))
      await kMigV2.call('settings.update', {includeSharedSkills: true})
      const kMigV2Reload = await make11w(data11wV2)
      let sV2AfterReload: any = null
      try {
        sV2AfterReload = await kMigV2Reload.call('settings.get', {})
      } finally {
        await kMigV2Reload.dispose()
      }
      const w1SettingsOk =
        sDef.schema === 3 && sDef.includeSharedSkills === false &&
        sV1.schema === 3 && sV1.autoCompactTokens === 0 && sV1.includeSharedSkills === false &&
        sV2.schema === 3 && sV2.autoCompactTokens === 64000 && sV2.includeSharedSkills === false &&
        persistedV2.schema === 3 && persistedV2.includeSharedSkills === false &&
        sV2AfterReload?.schema === 3 && sV2AfterReload?.includeSharedSkills === true

      // 11w-2: corpus multi-tags & topic bidirectional compatibility (including [] clear)
      const cA: any = await kDef.call('corpus.add', {text: '多标签归一化第一条。', tags: ['#AI', 'AI', ' 写作 ', '###', '']})
      const cB: any = await kDef.call('corpus.add', {text: '旧式单标签兼容第二条。', topic: '#清晨'})
      const cC: any = await kDef.call('corpus.add', {text: '无标签对照第三条。', tags: []})
      const cBUpdated: any = await kDef.call('corpus.update', {ref: cB.qid, topic: '#独立'})
      const cACleared: any = await kDef.call('corpus.update', {ref: cA.id, tags: []})
      const cARestored: any = await kDef.call('corpus.update', {ref: cA.id, tags: ['AI', '工具']})
      const listByTopic: any = await kDef.call('corpus.list', {topic: '工具'})
      const listByTag: any = await kDef.call('corpus.list', {tag: '#ai'})
      const listByTags: any = await kDef.call('corpus.list', {tags: ['独立', '工具']})
      const searchByTag: any = await kDef.call('corpus.search', {query: '#工具'})
      const w2TagsOk =
        JSON.stringify(cA.tags) === JSON.stringify(['AI', '写作']) && cA.topic === 'AI' &&
        JSON.stringify(cB.tags) === JSON.stringify(['清晨']) && cB.topic === '清晨' &&
        Array.isArray(cC.tags) && cC.tags.length === 0 && cC.topic === undefined &&
        JSON.stringify(cBUpdated.tags) === JSON.stringify(['独立']) && cBUpdated.topic === '独立' &&
        Array.isArray(cACleared.tags) && cACleared.tags.length === 0 && cACleared.topic === undefined &&
        JSON.stringify(cARestored.tags) === JSON.stringify(['AI', '工具']) && cARestored.topic === 'AI' &&
        listByTopic.total === 1 && listByTopic.items[0].id === cA.id &&
        listByTag.total === 1 && listByTag.items[0].id === cA.id &&
        listByTags.total === 2 &&
        searchByTag.some((h: any) => h.id === cA.id)

      // 11w-3: corpus.batchTag & corpus.batchRemove (by id & qid)
      const btRes: any = await kDef.call('corpus.batchTag', {
        ids: [cA.id, cB.qid, 'q-nonexistent'],
        addTags: ['#精选', '精选'],
        removeTags: ['#AI'],
      })
      const cAAfterBatch: any = await kDef.call('corpus.get', {ref: cA.id})
      const cBAfterBatch: any = await kDef.call('corpus.get', {ref: cB.id})
      const brRes: any = await kDef.call('corpus.batchRemove', {ids: [cA.qid, cC.id, 'q-nonexistent']})
      const afterBr: any = await kDef.call('corpus.list', {})
      const w3CorpusBatchOk =
        btRes.updated === 2 && btRes.items.length === 2 &&
        JSON.stringify(cAAfterBatch.tags) === JSON.stringify(['工具', '精选']) && cAAfterBatch.topic === '工具' &&
        JSON.stringify(cBAfterBatch.tags) === JSON.stringify(['独立', '精选']) && cBAfterBatch.topic === '独立' &&
        brRes.removed === 2 && brRes.removedIds.length === 2 &&
        afterBr.total === 1 && afterBr.items[0].id === cB.id

      // 11w-4: work.batchMove & work.batchDelete with partial invalid ID error aggregation
      const sp11w: any = await kDef.call('space.mount', {path: space11w, name: '批量测试空间'})
      const bw1: any = await kDef.call('work.create', {spaceId: sp11w.id, title: '批量稿一', body: '内容一'})
      const bw2: any = await kDef.call('work.create', {spaceId: sp11w.id, title: '批量稿二', body: '内容二'})
      const bmSess: any = await kDef.call('session.create', {spaceId: sp11w.id, workId: bw1.id, title: '待清理会话'})
      await kDef.ctx.sessions.append(sp11w.id, bmSess.id, [{type: 'user', text: '临时'}])
      const bmRes: any = await kDef.call('work.batchMove', {spaceId: sp11w.id, workIds: [bw1.id, bw2.id, 'w-missing-move'], folder: '归档'})
      const bw1Moved: any = await kDef.call('work.read', {spaceId: sp11w.id, workId: bw1.id})
      const bw2Moved: any = await kDef.call('work.read', {spaceId: sp11w.id, workId: bw2.id})
      const bdRes: any = await kDef.call('work.batchDelete', {spaceId: sp11w.id, workIds: [bw1.id, 'w-missing-del']})
      const bdFailRes: any = await kDef.call('work.batchDelete', {spaceId: sp11w.id, workIds: [bw2.id], expectAlreadyTrashed: true})
      const bmSessAfter: any = await kDef.call('session.list', {spaceId: sp11w.id, workId: bw1.id})
      const listAfterBd: any = await kDef.call('work.list', {spaceId: sp11w.id})
      const w4WorkBatchOk =
        bmRes.moved === 2 && bmRes.failed.length === 1 && bmRes.failed[0].workId === 'w-missing-move' && !!bmRes.failed[0].error &&
        bw1Moved.folder === '归档' && bw2Moved.folder === '归档' &&
        bdRes.deleted >= 1 && bdRes.failed.length === 0 &&
        bdFailRes.deleted === 0 && bdFailRes.failed.length === 1 && bdFailRes.failed[0].workId === bw2.id && !!bdFailRes.failed[0].error &&
        existsSync(join(space11w, bw2Moved.rel)) &&
        !existsSync(join(space11w, bw1Moved.rel)) &&
        bmSessAfter.length === 0 &&
        listAfterBd.total === 1 && listAfterBd.items[0].id === bw2.id

      ok(
        w1SettingsOk && w2TagsOk && w3CorpusBatchOk && w4WorkBatchOk,
        '11w 共享技能默认关闭与 v2→v3 迁移、语料多标签双向兼容，以及 4 个批量 RPC 错误聚合均通过'
      )
    } finally {
      await kDef.dispose()
      await kMigV1.dispose()
      await kMigV2.dispose()
      safeRm(root11w)
    }

    // 11x. Paired citation quotes (nested inner quotes) and cite_check tool result contract (never ok:false execution crash)
    const root11x = mkdtempSync(join(tmpdir(), 'hearth-selftest-11x-'))
    const data11x = join(root11x, 'data')
    mkdirSync(data11x, {recursive: true})
    const k11x = await createKernel({
      dataDir: data11x,
      hostDir: root11x,
      credentials: 'env',
      transport: {send: () => {}, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    try {
      const c11x: any = await k11x.call('corpus.add', {text: '外层“内层”引文。'})
      const nestedCite: any = await k11x.call('cite.check', {text: `前文「外层“内层”引文。」[@${c11x.qid}]后文。`})
      const missToolOutcome = await k11x.ctx.tools.execute({
        id: 'c_11x_miss',
        name: 'cite_check',
        args: {text: `「外层“内层”引文。」[@${c11x.qid}] 以及「不存在的引文」[@q-deadbeef]`},
      }, tDraft)
      ok(
        nestedCite?.ok === true &&
        nestedCite?.items?.length === 1 &&
        nestedCite.items[0].status === 'ok' &&
        nestedCite.items[0].quote === '外层“内层”引文。' &&
        missToolOutcome.ok === true &&
        !missToolOutcome.error &&
        missToolOutcome.result?.allMatched === false &&
        missToolOutcome.result?.issueCount === 1 &&
        missToolOutcome.result?.items?.length === 2,
        '11x 嵌套引号引用解析与 cite.check 工具契约：内层双引号完整匹配为 ok，存在缺失引用时工具执行 ok=true 且 allMatched=false'
      )
    } finally {
      await k11x.dispose()
      safeRm(root11x)
    }

    // 11y. Publish & IM Bots plugins: platform status, sanitizeForPublish, QR SVG, PBBP2 round-trip, and dual-mode routing
    const root11y = mkdtempSync(join(tmpdir(), 'hearth-selftest-11y-'))
    const data11y = join(root11y, 'data')
    mkdirSync(data11y, {recursive: true})
    const events11y: any[] = []
    const k11y = await createKernel({
      dataDir: data11y,
      hostDir: root11y,
      credentials: 'env',
      transport: {send: (m: any) => { if (m?.method) events11y.push(m) }, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    try {
      // 11y-1: publish.status & sanitizeForPublish
      const pubStatus: any = await k11y.call('publish.status', {})
      const expectedPlatformIds = ['wechat_mp', 'zhihu', 'bilibili_article', 'douyin', 'xiaohongshu', 'weibo', 'x', 'jike']
      const actualPlatformIds = Array.isArray(pubStatus?.platforms) ? pubStatus.platforms.map((p: any) => p.id) : []
      const pubFieldsOk = pubStatus?.enabled === true
        && pubStatus?.target === 'auto'
        && typeof pubStatus?.egoAvailable === 'boolean'
        && JSON.stringify(actualPlatformIds) === JSON.stringify(expectedPlatformIds)
        && pubStatus.platforms.every((p: any) => p.name && p.shortName && p.loginUrl && p.editorUrl && typeof p.maxLength === 'number' && typeof p.enabled === 'boolean')
      const sanitized = sanitizeForPublish('前文引用了「原话内容」 [@q-abcd1234] ，以及另一句[@q-deadbeef]。\n\n\n结尾。')
      const sanitizeOk = !sanitized.includes('[@q-') && sanitized === '前文引用了「原话内容」，以及另一句。\n\n结尾。'

      // 11y-2: encodeQrSvg on realistic 89-byte WeChat URL
      const wechatUrl = 'https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=0123456789abcdef0123456789abcdef&bot_type=3'
      const qrSvg = encodeQrSvg(wechatUrl)
      const vbMatch = qrSvg.match(/viewBox="0 0 (\d+) (\d+)"/)
      const qrSize = vbMatch ? Number(vbMatch[1]) : 0
      const qrOk = Buffer.byteLength(wechatUrl, 'utf8') === 89
        && qrSvg.length > 200
        && qrSvg.includes('<svg')
        && qrSvg.includes('<rect')
        && qrSvg.includes('<path')
        && qrSvg.includes('</svg>')
        && !!vbMatch && vbMatch[1] === vbMatch[2] && qrSize >= 29

      // 11y-3: encodePbbp2Frame / decodePbbp2Frame round-trip (uint64 SeqID/LogID, headers, payload)
      const rawPayload = new TextEncoder().encode(JSON.stringify({event: 'im.message.receive_v1', text: '测试载荷'}))
      const frameIn = {
        SeqID: 9007199254740993n,
        LogID: 1844674407370955161n,
        service: 33554689,
        method: 1,
        headers: [
          {key: 'type', value: 'event'},
          {key: 'message_id', value: 'msg_11y_001'},
          {key: 'sum', value: '1'},
          {key: 'seq', value: '0'},
        ],
        payloadEncoding: 'json',
        payloadType: 'application/json',
        payload: rawPayload,
      }
      const frameBytes = encodePbbp2Frame(frameIn)
      const frameOut = decodePbbp2Frame(frameBytes)
      const pbbp2Ok = frameOut.SeqID === frameIn.SeqID
        && frameOut.LogID === frameIn.LogID
        && frameOut.service === frameIn.service
        && frameOut.method === frameIn.method
        && JSON.stringify(frameOut.headers) === JSON.stringify(frameIn.headers)
        && frameOut.payloadEncoding === frameIn.payloadEncoding
        && frameOut.payloadType === frameIn.payloadType
        && !!frameOut.payload
        && Buffer.compare(Buffer.from(frameOut.payload), Buffer.from(rawPayload)) === 0

      // 11y-4: ImBotsService dual-mode routing (corpus capture vs partner:noe offline chat)
      const replies11y: string[] = []
      const rCorpus1 = await k11y.ctx.imBots.handleInboundMessage({
        channel: 'wechat',
        senderId: 'wx_owner_1',
        text: '#灵感 这是来自微信的一条摘录',
        reply: async (t: string) => { replies11y.push(t) },
      })
      const rCorpus2 = await k11y.ctx.imBots.handleInboundMessage({
        channel: 'feishu',
        senderId: 'ou_owner_1',
        text: '摘：另一条值得保存的观点',
        reply: async (t: string) => { replies11y.push(t) },
      })
      const rChat = await k11y.ctx.imBots.handleInboundMessage({
        channel: 'wechat',
        senderId: 'wx_owner_1',
        text: '今天想聊聊写作节奏',
        reply: async (t: string) => { replies11y.push(t) },
      })
      const corpusAfter11y: any = await k11y.call('corpus.list', {})
      const corpusFile = JSON.parse(readFileSync(join(root11y, 'corpus.json'), 'utf8'))
      const partnerSessions: any[] = await k11y.call('session.list', {spaceId: 'partner:noe', all: true})
      const routingOk = rCorpus1.handled && rCorpus1.mode === 'corpus' && /^✓ 已收入语料库 \[@q-[0-9a-z]+\]$/.test(rCorpus1.replyText || '')
        && rCorpus2.handled && rCorpus2.mode === 'corpus' && /^✓ 已收入语料库 \[@q-[0-9a-z]+\]$/.test(rCorpus2.replyText || '')
        && corpusAfter11y.total === 2
        && Array.isArray(corpusFile.items || corpusFile) && (corpusFile.items || corpusFile).length === 2
        && rChat.handled && rChat.mode === 'chat' && !!rChat.replyText && rChat.replyText.includes('离线演示')
        && partnerSessions.length >= 1
        && replies11y.length === 3
        && events11y.some(e => e.method === 'im/updated')

      ok(
        pubFieldsOk && sanitizeOk && qrOk && pbbp2Ok && routingOk,
        '11y Publish 与 IM Bots 插件接线：8 平台状态、[@q-...] 剥离、89B 微信 QR SVG、PBBP2 编解码及双模路由均通过'
      )
    } finally {
      await k11y.dispose()
      safeRm(root11y)
    }

    // 11z. Batch 4: 4 work categories (+ script), corpus media saveMedia/POSIX relPath/orphan cleanup, 8-platform publish categories & dispatchBatch validation, wecom webhookHint redaction
    const root11z = mkdtempSync(join(tmpdir(), 'hearth-selftest-11z-'))
    const data11z = join(root11z, 'data')
    const space11z = join(root11z, 'space')
    mkdirSync(data11z, {recursive: true})
    mkdirSync(space11z, {recursive: true})
    const k11z = await createKernel({
      dataDir: data11z,
      hostDir: root11z,
      credentials: 'env',
      transport: {send: () => {}, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    try {
      // 11z-1: Work kinds (article, image_text, video, short_post, script) create, read, list filter, and update
      const sp11z: any = await k11z.call('space.mount', {path: space11z, name: 'B4 分类空间'})
      const kindsToCheck = ['article', 'image_text', 'video', 'short_post', 'script'] as const
      const createdByKind: Record<string, any> = {}
      for (const kd of kindsToCheck) {
        const w: any = await k11z.call('work.create', {spaceId: sp11z.id, title: `分类测试-${kd}`, kind: kd, body: `正文-${kd}`})
        const r: any = await k11z.call('work.read', {spaceId: sp11z.id, workId: w.id})
        const l: any = await k11z.call('work.list', {spaceId: sp11z.id, kind: kd})
        createdByKind[kd] = {w, r, l}
      }
      const kindReadOk = kindsToCheck.every(kd =>
        createdByKind[kd].w.kind === kd
        && createdByKind[kd].r.kind === kd
        && createdByKind[kd].l.total === 1
        && createdByKind[kd].l.items[0]?.id === createdByKind[kd].w.id
      )
      const mutatedWork: any = await k11z.call('work.write', {
        spaceId: sp11z.id,
        workId: createdByKind.article.w.id,
        expectVersion: createdByKind.article.r.version,
        meta: {kind: 'image_text'},
      })
      const mutatedRead: any = await k11z.call('work.read', {spaceId: sp11z.id, workId: createdByKind.article.w.id})
      const kindUpdateOk = mutatedWork.kind === 'image_text' && mutatedRead.kind === 'image_text'

      // 11z-2: Corpus image/video saveMedia, POSIX relPath, dynamic absPath, stripped absPath on disk, default summary, mediaType filter, and orphan cleanup (preserving shared refs)
      const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
      const savedImg: any = await k11z.call('corpus.saveMedia', {dataUrl: pngDataUrl, fileName: '封面图.png', mime: 'image/png'})
      const tmpMp4 = join(root11z, 'sample-clip.mp4')
      writeFileSync(tmpMp4, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]))
      const savedVid: any = await k11z.call('corpus.saveMedia', {sourcePath: tmpMp4, fileName: '短视频样例.mp4', mime: 'video/mp4'})
      const saveMediaOk = savedImg.relPath.startsWith('corpus-media/')
        && !savedImg.relPath.includes('\\')
        && savedImg.absPath === join(root11z, savedImg.relPath)
        && existsSync(savedImg.absPath)
        && savedVid.relPath.startsWith('corpus-media/')
        && !savedVid.relPath.includes('\\')
        && savedVid.absPath === join(root11z, savedVid.relPath)
        && existsSync(savedVid.absPath)

      const cImg1: any = await k11z.call('corpus.add', {
        text: '',
        mediaType: 'image',
        media: {relPath: savedImg.relPath, mime: savedImg.mime, fileName: '封面图.png', size: savedImg.size},
      })
      const cImg2Base: any = await k11z.call('corpus.add', {text: '共享图片引用'})
      const cImg2: any = await k11z.call('corpus.update', {
        ref: cImg2Base.id,
        mediaType: 'image',
        media: {relPath: savedImg.relPath, mime: savedImg.mime, fileName: '封面图.png', size: savedImg.size},
      })
      const cVid: any = await k11z.call('corpus.add', {
        text: '',
        mediaType: 'video',
        media: {relPath: savedVid.relPath, mime: savedVid.mime, fileName: '短视频样例.mp4', size: savedVid.size},
      })
      const cTxt: any = await k11z.call('corpus.add', {text: '纯文字语料'})
      const rawCorpusOnDisk = JSON.parse(readFileSync(join(root11z, 'corpus.json'), 'utf8'))
      const noAbsOnDisk = Array.isArray(rawCorpusOnDisk)
        && rawCorpusOnDisk.every((it: any) => !it?.media || !('absPath' in it.media))
      const listText: any = await k11z.call('corpus.list', {mediaType: 'text'})
      const listImage: any = await k11z.call('corpus.list', {mediaType: 'image'})
      const listVideo: any = await k11z.call('corpus.list', {mediaType: 'video'})
      const summaryAndFilterOk = cImg1.text === '封面图'
        && cImg1.media?.absPath === savedImg.absPath
        && cVid.text === '短视频样例'
        && cVid.media?.absPath === savedVid.absPath
        && noAbsOnDisk
        && listText.total === 1 && listText.items[0]?.id === cTxt.id
        && listImage.total === 2
        && listVideo.total === 1 && listVideo.items[0]?.id === cVid.id

      await k11z.call('corpus.remove', {ref: cImg1.id})
      const sharedKeptOk = existsSync(savedImg.absPath)
      await k11z.call('corpus.remove', {ref: cImg2.id})
      const imgCleanedOk = !existsSync(savedImg.absPath)
      await k11z.call('corpus.remove', {ref: cVid.id})
      const vidCleanedOk = !existsSync(savedVid.absPath)

      // 11z-3: publish.status 8 platforms with categories & publish.dispatchBatch validation
      const pubStatus11z: any = await k11z.call('publish.status', {})
      const validCats = new Set(['article', 'image_text', 'video', 'short_post'])
      const pubCatsOk = Array.isArray(pubStatus11z?.platforms)
        && pubStatus11z.platforms.length === 8
        && pubStatus11z.platforms.every((p: any) => Array.isArray(p.categories) && p.categories.length > 0 && p.categories.every((c: string) => validCats.has(c)))
      let emptyBatchRejected = false
      try {
        await k11z.call('publish.dispatchBatch', {items: []})
      } catch (e: any) {
        emptyBatchRejected = e?.code === 'E_INVALID'
      }
      let missingBatchRejected = false
      try {
        await k11z.call('publish.dispatchBatch', {})
      } catch (e: any) {
        missingBatchRejected = e?.code === 'E_INVALID'
      }

      // 11z-4: im.status wecom webhookHint redaction
      const secretKey = 'secret-demo-key-9876'
      const secretWebhook = `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${secretKey}`
      await k11z.ctx.imBots.wecomSave({webhookUrl: secretWebhook, enabled: true})
      const imStatus11z: any = await k11z.call('im.status', {})
      const imSerialized = JSON.stringify(imStatus11z)
      const wecomHintOk = imStatus11z?.wecom?.configured === true
        && imStatus11z.wecom.webhookHint === '…key=****9876'
        && !imSerialized.includes(secretKey)
        && !imSerialized.includes(secretWebhook)

      ok(
        kindReadOk && kindUpdateOk && saveMediaOk && summaryAndFilterOk && sharedKeptOk && imgCleanedOk && vidCleanedOk && pubCatsOk && emptyBatchRejected && missingBatchRejected && wecomHintOk,
        '11z Batch 4：作品 4 分类+script 读写筛选、语料 saveMedia/POSIX 路径/写盘脱 absPath/默认摘要/过滤与共享引用安全清理、8 平台 categories 与 dispatchBatch 校验、企微 webhookHint 脱敏均通过'
      )
    } finally {
      await k11z.dispose()
      safeRm(root11z)
    }

    // 12. Multi-partner CRUD + multi-topic sessions + partner route + dialogue-to-creation card + LLM semaphore + 4-role specialist subagents
    const root12 = mkdtempSync(join(tmpdir(), 'hearth-selftest-12-'))
    const data12 = join(root12, 'data')
    mkdirSync(data12, {recursive: true})
    const events12: any[] = []
    let slowActive = 0
    let slowMaxActive = 0
    let customRouteHits = 0
    const k12 = await createKernel({
      dataDir: data12,
      hostDir: root12,
      credentials: 'env',
      transport: {send: (m: any) => { if (m?.method) events12.push(m) }, onMessage: () => {}},
      defaults: {provider: 'offline'},
      providers: [
        () => ({
          id: 'mock-slow',
          label: 'Slow Mock',
          models: ['slow-v1'],
          defaultModel: 'slow-v1',
          supportsTools: true,
          remote: false,
          async chat(req) {
            slowActive++
            if (slowActive > slowMaxActive) slowMaxActive = slowActive
            try {
              await new Promise<void>((res, rej) => {
                const t = setTimeout(res, 60)
                req.signal?.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')) }, {once: true})
              })
              return {text: 'slow-ok', toolCalls: [], usage: usageOf(null), model: req.model || 'slow-v1'}
            } finally {
              slowActive--
            }
          },
        }),
        () => ({
          id: 'mock-partner-route',
          label: 'Partner Route Mock',
          models: ['partner-m1'],
          defaultModel: 'partner-m1',
          supportsTools: true,
          remote: false,
          async chat(req) {
            customRouteHits++
            return {text: `routed:${req.model}`, toolCalls: [], usage: usageOf(null), model: req.model || 'partner-m1'}
          },
        }),
      ],
    })
    try {
      // 12a. Multi-partner CRUD, non-deletable noe, multi-topic sessions, partner route, work.create -> workbench:default + openWorkCard
      const initPartners: any[] = await k12.call('partner.list', {})
      const initNoe = initPartners.find(p => p.id === 'noe')
      let noeDelDenied = false
      try {
        await k12.call('partner.delete', {partnerId: 'noe'})
      } catch (e: any) {
        noeDelDenied = e?.code === 'E_DENIED'
      }
      const savedCustom: any = await k12.call('partner.save', {
        name: '林夏',
        role: '深度专栏搭档',
        avatar: 'match',
        soul: '# 身份\n你是林夏，专注深度专栏构思。',
        route: {provider: 'mock-partner-route', model: 'partner-m1'},
      })
      const customSpace = await k12.ctx.spaces.get(`partner:${savedCustom.id}`)
      const topic2: any = await k12.call('partner.newTopic', {partnerId: savedCustom.id, title: '第二话题'})
      const pSessions: any[] = await k12.call('partner.sessions', {partnerId: savedCustom.id})
      // Partner-scoped agent.run without explicit route must use partner's configured route
      const prevHits = customRouteHits
      const pRun: any = await k12.call('agent.run', {spaceId: `partner:${savedCustom.id}`, sessionId: topic2.session.id, text: '你好'})
      const pRunDone: any = await k12.ctx.agent.wait(pRun.runId)
      // work.create tool called from partner:* must target workbench:default and return openWorkCard:true
      const partnerToolCtx = {
        spaceId: `partner:${savedCustom.id}`,
        workId: null,
        sessionId: topic2.session.id,
        runId: 'r_p_wc',
        policy: 'managed' as const,
        signal: new AbortController().signal,
        notify: () => {},
      }
      const partnerWc = await k12.ctx.tools.execute({
        id: 'c_p_wc',
        name: 'work.create',
        args: {title: '对话流立项测试稿', body: '## 一\n\n测试正文。', kind: 'article'},
      }, partnerToolCtx)
      const delCustom: any = await k12.call('partner.delete', {partnerId: savedCustom.id})
      const afterDelPartners: any[] = await k12.call('partner.list', {})
      const partnerChangedEvents = events12.filter(e => e.method === 'partner/changed')
      ok(
        initNoe?.builtin === true && typeof initNoe?.soul === 'string' && initNoe.soul.length > 10 && initNoe.sessionCount >= 1 &&
        noeDelDenied &&
        !!savedCustom?.id && savedCustom.name === '林夏' && savedCustom.builtin === false &&
        savedCustom.soul?.includes('深度专栏构思') && savedCustom.route?.provider === 'mock-partner-route' &&
        customSpace.name.includes('林夏') &&
        !!topic2?.session?.id && pSessions.length >= 2 && pSessions[0].updatedAt >= pSessions[1].updatedAt &&
        pRunDone.reason === 'done' && pRunDone.text === 'routed:partner-m1' && customRouteHits === prevHits + 1 &&
        partnerWc.ok && partnerWc.result?.spaceId === 'workbench:default' && partnerWc.result?.openWorkCard === true && !!partnerWc.result?.workId &&
        delCustom?.ok === true && !afterDelPartners.some(p => p.id === savedCustom.id) &&
        partnerChangedEvents.length >= 2,
        '12a 多伙伴 CRUD、内置 Noe 防删、多话题会话、伙伴独立路由与对话流立项卡片（workbench:default + openWorkCard）均通过'
      )

      // 12b. Settings subagentRoutes & maxConcurrentLlm validation + LLM Semaphore concurrency & abort handling
      const sInit: any = await k12.call('settings.get', {})
      let badLowRejected = false
      let badHighRejected = false
      try { await k12.call('settings.update', {maxConcurrentLlm: 0}) } catch (e: any) { badLowRejected = e?.code === 'E_INVALID' }
      try { await k12.call('settings.update', {maxConcurrentLlm: 17}) } catch (e: any) { badHighRejected = e?.code === 'E_INVALID' }
      await k12.call('settings.update', {
        maxConcurrentLlm: 2,
        subagentRoutes: {'logic-critic': {provider: 'mock-partner-route', model: 'partner-m1'}},
      })
      const sAfter: any = await k12.call('settings.get', {})
      slowActive = 0
      slowMaxActive = 0
      const semCalls = Array.from({length: 6}, (_, idx) =>
        k12.ctx.llm.chat({provider: 'mock-slow', model: 'slow-v1'}, {messages: [{role: 'user', content: `job-${idx}`}]})
      )
      const abortCtrl = new AbortController()
      const queuedAbortPromise = k12.ctx.llm.chat({provider: 'mock-slow', model: 'slow-v1'}, {
        messages: [{role: 'user', content: 'abort-me'}],
        signal: abortCtrl.signal,
      })
      setTimeout(() => abortCtrl.abort(), 15)
      const [abortSettled, ...sixSettled] = await Promise.allSettled([queuedAbortPromise, ...semCalls])
      const abortCancelled = abortSettled.status === 'rejected' && (abortSettled.reason as any)?.code === 'E_CANCELLED'
      const allSixOk = sixSettled.every(r => r.status === 'fulfilled' && r.value.text === 'slow-ok')
      ok(
        sInit.maxConcurrentLlm === 6 && badLowRejected && badHighRejected &&
        sAfter.maxConcurrentLlm === 2 && k12.ctx.llm.concurrency.limit === 2 &&
        slowMaxActive === 2 && allSixOk && abortCancelled && k12.ctx.llm.concurrency.inFlight === 0 && k12.ctx.llm.concurrency.queued === 0,
        '12b Settings 并发限流配置与 LLM 全局异步信号量（6 并发压测峰值=2、等待中 Abort 立即取消且零泄漏）均通过'
      )

      // 12c. 4-role specialist subagents: subagent.roles() RPC, aliases, role routing, roleName notification, work.derive & hard code-level tool denial
      const rolesList: any[] = await k12.call('subagent.roles', {})
      const roleIds = rolesList.map(r => r.id)
      const criticRoleInfo = rolesList.find(r => r.id === 'logic-critic')
      const aliasOk = normalizeSubagentRole('fact-checker') === 'logic-critic' && normalizeSubagentRole('script-adapter') === 'creator'
      const matrixOk =
        // researcher
        isSubagentToolAllowed('researcher', 'web.search', 'read') &&
        isSubagentToolAllowed('researcher', 'fs.write', 'write', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('researcher', 'fs.write', 'write', {allowSandboxExec: false}) &&
        !isSubagentToolAllowed('researcher', 'work.create', 'write', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('researcher', 'work.propose', 'propose', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('researcher', 'work.derive', 'write', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('researcher', 'publish.dispatch', 'write', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('researcher', 'publish.status', 'read', {allowSandboxExec: true}) &&
        // logic-critic
        isSubagentToolAllowed('logic-critic', 'work.read', 'read') &&
        isSubagentToolAllowed('logic-critic', 'corpus.search', 'read') &&
        !isSubagentToolAllowed('logic-critic', 'work.propose', 'propose') &&
        !isSubagentToolAllowed('logic-critic', 'work.create', 'write') &&
        !isSubagentToolAllowed('logic-critic', 'work.derive', 'write') &&
        !isSubagentToolAllowed('logic-critic', 'fs.write', 'write', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('logic-critic', 'shell.exec', 'write', {allowSandboxExec: true}) &&
        !isSubagentToolAllowed('logic-critic', 'publish.dispatch', 'write') &&
        // creator
        isSubagentToolAllowed('creator', 'work.derive', 'write') &&
        isSubagentToolAllowed('creator', 'work.propose', 'propose') &&
        isSubagentToolAllowed('creator', 'script.time', 'read') &&
        isSubagentToolAllowed('creator', 'fs.write', 'write') &&
        isSubagentToolAllowed('creator', 'mcp.figma.export', 'write') &&
        !isSubagentToolAllowed('creator', 'work.write', 'write') &&
        !isSubagentToolAllowed('creator', 'work.delete', 'write') &&
        !isSubagentToolAllowed('creator', 'publish.dispatch', 'write') &&
        !isSubagentToolAllowed('creator', 'shell.exec', 'write') &&
        // publisher
        isSubagentToolAllowed('publisher', 'work.read', 'read') &&
        isSubagentToolAllowed('publisher', 'publish.status', 'read') &&
        isSubagentToolAllowed('publisher', 'publish.adapt', 'read') &&
        isSubagentToolAllowed('publisher', 'publish.dispatch', 'write') &&
        isSubagentToolAllowed('publisher', 'publish.dispatchBatch', 'write') &&
        !isSubagentToolAllowed('publisher', 'work.propose', 'propose') &&
        !isSubagentToolAllowed('publisher', 'work.create', 'write') &&
        !isSubagentToolAllowed('publisher', 'work.write', 'write') &&
        !isSubagentToolAllowed('publisher', 'fs.write', 'write') &&
        !isSubagentToolAllowed('publisher', 'shell.exec', 'write')

      // Runtime end-to-end verification:
      // 1) logic-critic uses configured subagentRoutes[logic-critic] and emits roleName
      const wbRootWork: any = await k12.call('work.create', {spaceId: 'workbench:default', title: '母本主稿', body: '## 章节一\n\n母本原始内容。'})
      const criticRes = await k12.ctx.agent.runSubagent({
        spaceId: 'workbench:default',
        workId: wbRootWork.id,
        task: '核查逻辑与引文',
        role: 'fact-checker',
        parentSessionId: 'sess_12c',
      })
      const criticEvt = events12.find(e => e.method === 'run/subagent' && e.params?.subagentId === criticRes.subagentId)

      // 2) Mock LLM tries to call FORBIDDEN tools inside logic-critic & publisher, and calls work_derive inside creator
      const origChat12 = k12.ctx.llm.chat.bind(k12.ctx.llm)
      let criticToolResultPayload: any = null
      let publisherToolResultPayload: any = null
      let creatorDerivedId = ''
      let sawCriticForbiddenInSpecs = false
      try {
        let phase = 'critic'
        let turnCount = 0
        ;(k12.ctx.llm as any).chat = async (_route: any, req: any) => {
          turnCount++
          if (phase === 'critic') {
            if ((req.tools || []).some((t: any) => ['work_propose', 'work_create', 'shell_exec', 'fs_write'].includes(t.name))) {
              sawCriticForbiddenInSpecs = true
            }
            if (turnCount === 1) {
              return {text: '', toolCalls: [{id: 'fc_bad', name: 'work_propose', args: {edits: [], rationale: 'hack'}}], usage: usageOf(null), model: 'mock'}
            }
            const toolMsg = [...req.messages].reverse().find((m: any) => m.role === 'tool')
            try { criticToolResultPayload = JSON.parse(String(toolMsg?.content || '{}')) } catch {}
            return {text: '核查完成', toolCalls: [], usage: usageOf(null), model: 'mock'}
          }
          if (phase === 'publisher') {
            if (turnCount === 1) {
              return {text: '', toolCalls: [{id: 'pub_bad', name: 'fs_write', args: {path: 'hack.txt', content: 'no'}}], usage: usageOf(null), model: 'mock'}
            }
            const toolMsg = [...req.messages].reverse().find((m: any) => m.role === 'tool')
            try { publisherToolResultPayload = JSON.parse(String(toolMsg?.content || '{}')) } catch {}
            return {text: '分发完成', toolCalls: [], usage: usageOf(null), model: 'mock'}
          }
          if (phase === 'creator') {
            if (turnCount === 1) {
              return {text: '', toolCalls: [{id: 'cr_ok', name: 'work_derive', args: {kind: 'script', title: '母本主稿 · 口播版', body: '## 口播开场\n\n衍生口播稿。'}}], usage: usageOf(null), model: 'mock'}
            }
            const toolMsg = [...req.messages].reverse().find((m: any) => m.role === 'tool')
            try { creatorDerivedId = JSON.parse(String(toolMsg?.content || '{}'))?.result?.workId || '' } catch {}
            return {text: '衍生完成', toolCalls: [], usage: usageOf(null), model: 'mock'}
          }
          return origChat12(_route, req)
        }

        phase = 'critic'; turnCount = 0
        await k12.ctx.agent.runSubagent({spaceId: 'workbench:default', workId: wbRootWork.id, task: '尝试越权改稿', role: 'logic-critic', route: {provider: 'offline'}})
        phase = 'publisher'; turnCount = 0
        await k12.ctx.agent.runSubagent({spaceId: 'workbench:default', workId: wbRootWork.id, task: '尝试越权写文件', role: 'publisher', route: {provider: 'offline'}})
        phase = 'creator'; turnCount = 0
        await k12.ctx.agent.runSubagent({spaceId: 'workbench:default', workId: wbRootWork.id, task: '衍生口播稿', role: 'creator', route: {provider: 'offline'}})
      } finally {
        ;(k12.ctx.llm as any).chat = origChat12
      }
      const parentAfterDerive: any = await k12.call('work.read', {spaceId: 'workbench:default', workId: wbRootWork.id})
      const derivedChild: any = creatorDerivedId ? await k12.call('work.read', {spaceId: 'workbench:default', workId: creatorDerivedId}) : null

      ok(
        JSON.stringify(roleIds) === JSON.stringify(['researcher', 'logic-critic', 'creator', 'publisher']) &&
        rolesList.every(r => r.name && r.description && r.permissionBadge && r.allowedToolsSummary) &&
        criticRoleInfo?.route?.provider === 'mock-partner-route' &&
        aliasOk && matrixOk &&
        criticRes.role === 'logic-critic' && criticRes.roleName === '逻辑与引文核查' &&
        criticRes.report === 'routed:partner-m1' && criticEvt?.params?.roleName === '逻辑与引文核查' &&
        !sawCriticForbiddenInSpecs &&
        criticToolResultPayload?.ok === false && criticToolResultPayload?.denied === true &&
        publisherToolResultPayload?.ok === false && publisherToolResultPayload?.denied === true &&
        !!derivedChild && derivedChild.parent === wbRootWork.id && derivedChild.kind === 'script' &&
        String(parentAfterDerive.body).includes('母本原始内容'),
        '12c 4 类专职子智能体注册表、别名兼容、独立模型路由、roleName 推送、work.derive 衍生子页与硬编码工具拦截均通过'
      )

      // 12d. Rich partner avatar formats: shape, emoji, initials, valid data:image/... (>32 chars), plus rejection of SVG & >120K
      const validPngAvatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
      const pShape: any = await k12.call('partner.save', {name: '图形伙伴', avatar: 'shape:spark:#c2410c'})
      const pEmoji: any = await k12.call('partner.save', {name: '表情伙伴', avatar: 'emoji:🦉'})
      const pInitials: any = await k12.call('partner.save', {name: '首字伙伴', avatar: 'initials:林夏'})
      const pImage: any = await k12.call('partner.save', {name: '头像图伙伴', avatar: validPngAvatar})
      const listedAvatars: any[] = await k12.call('partner.list', {})
      const imgAfterList = listedAvatars.find(p => p.id === pImage.id)
      let svgAvatarRejected = false
      try {
        await k12.call('partner.save', {name: '危险SVG', avatar: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='})
      } catch (e: any) {
        svgAvatarRejected = e?.code === 'E_INVALID'
      }
      let hugeAvatarRejected = false
      try {
        await k12.call('partner.save', {name: '超大头像', avatar: 'data:image/png;base64,' + 'A'.repeat(120_100)})
      } catch (e: any) {
        hugeAvatarRejected = e?.code === 'E_INVALID'
      }
      for (const pid of [pShape.id, pEmoji.id, pInitials.id, pImage.id]) {
        await k12.call('partner.delete', {partnerId: pid})
      }
      const richAvatarsOk = pShape.avatar === 'shape:spark:#c2410c'
        && pEmoji.avatar === 'emoji:🦉'
        && pInitials.avatar === 'initials:林夏'
        && pImage.avatar === validPngAvatar
        && imgAfterList?.avatar === validPngAvatar
        && validPngAvatar.length > 32
        && svgAvatarRejected
        && hugeAvatarRejected

      ok(
        richAvatarsOk,
        '12d 富伙伴头像格式（shape/emoji/initials/data:image 及 SVG 与超长校验拒绝）均通过'
      )
    } finally {
      await k12.dispose()
      safeRm(root12)
    }

    // 13. Pluggable Execution Engines, Session Sandbox, Unified Inbox (事项|消息) & Coordinator Hub-and-Spoke Dispatch
    const root13 = mkdtempSync(join(tmpdir(), 'hearth-host-v2-'))
    const data13 = join(root13, 'data')
    const proj13 = join(root13, 'project-dir')
    const works13 = join(root13, 'works-lib')
    mkdirSync(data13, {recursive: true})
    mkdirSync(proj13, {recursive: true})
    mkdirSync(works13, {recursive: true})
    const k13 = await createKernel({
      dataDir: data13,
      credentials: 'env',
      defaults: {provider: 'offline'},
    })
    try {
      // 13a. Engines detection & session sandbox/workspace metadata
      const engines: any[] = await k13.call('engine.list', {})
      const engineIds = engines.map(e => e.id)
      const enginesOk = engineIds.includes('hearth-native')
        && engineIds.includes('codex')
        && engineIds.includes('antigravity')
        && engineIds.includes('deepseek-harness')
        && engines.find(e => e.id === 'hearth-native')?.available === true

      const partners13: any[] = await k13.call('partner.list', {})
      const teamSeedOk = partners13.some(p => p.id === 'noe' && p.isCoordinator)
        && partners13.some(p => p.id === 'qinghe')
        && partners13.some(p => p.id === 'yanqiu')
        && partners13.some(p => p.id === 'yunzhi')

      const sess13: any = await k13.call('session.create', {spaceId: 'partner:noe', title: '沙箱测试会话'})
      const wsDefault: any = await k13.call('session.setWorkspace', {spaceId: 'partner:noe', sessionId: sess13.id, workspaceMode: 'sandbox'})
      const wsMounted: any = await k13.call('session.setWorkspace', {spaceId: 'partner:noe', sessionId: sess13.id, workspaceMode: 'mounted', mountedPath: proj13})
      const engSet: any = await k13.call('session.setEngine', {spaceId: 'partner:noe', sessionId: sess13.id, engineId: 'codex'})
      const sessListAfter: any[] = await k13.call('partner.sessions', {partnerId: 'noe'})
      const sessSummary13 = sessListAfter.find(s => s.id === sess13.id)
      const sandboxMetaOk = existsSync(wsDefault.sandboxDir)
        && wsMounted.meta.workspaceMode === 'mounted'
        && wsMounted.meta.mountedPath === proj13
        && engSet.meta.engineId === 'codex'
        && sessSummary13?.engineId === 'codex'
        && sessSummary13?.workspaceMode === 'mounted'

      // 13b. Async Signal Tray Inbox (待处理|动态): plain drafts stay in workbench only; pending proposals project as proposal_review, support later & auto-archive on work.complete
      await k13.call('space.mount', {path: works13, name: '作品库13'})
      const wbDoc: any = await k13.call('work.create', {spaceId: 'workbench:default', title: '收件箱测试稿', kind: 'article', body: '# 收件箱测试稿\n\n测试正文内容。\n'})
      const inboxPlainRes: any = await k13.call('inbox.list', {channel: 'item'})
      const plainNotInInbox = !inboxPlainRes.entries.some((e: any) => e.workRef?.workId === wbDoc.id)
      await k13.ctx.proposals.createWorkEdit({
        spaceId: 'workbench:default',
        workId: wbDoc.id,
        edits: [],
        newTitle: '收件箱测试稿（改稿建议）',
        rationale: '伙伴优化标题结构',
        origin: 'thread',
      })
      const inboxItemsRes: any = await k13.call('inbox.list', {channel: 'item'})
      const wbInboxEntry = inboxItemsRes.entries.find((e: any) => e.workRef?.workId === wbDoc.id && e.kind === 'proposal_review')
      await k13.call('inbox.updateStatus', {id: wbInboxEntry.id, status: 'later'})
      const afterLater: any = await k13.call('inbox.list', {channel: 'item', status: 'later'})
      const movedLaterOk = afterLater.entries.some((e: any) => e.id === wbInboxEntry.id)
      await k13.call('work.complete', {spaceId: 'workbench:default', workId: wbDoc.id})
      const afterComplete: any = await k13.call('inbox.list', {channel: 'item', includeArchived: true})
      const archivedAfterComplete = afterComplete.entries.find((e: any) => e.id === wbInboxEntry.id)?.status === 'archived'

      // Message channel: FYI auto-dismissed on markOriginRead
      const fyiEntry: any = await k13.call('inbox.post', {
        channel: 'message',
        status: 'fyi',
        kind: 'automation_digest',
        title: '早间热点巡检',
        summary: '一切正常，发现 3 条参考线索',
        spaceId: 'partner:noe',
        sessionId: sess13.id,
      })
      const readRes: any = await k13.call('inbox.markOriginRead', {spaceId: 'partner:noe', sessionId: sess13.id})
      const afterReadMsgs: any = await k13.call('inbox.list', {channel: 'message', includeArchived: true})
      const fyiArchivedOk = readRes.dismissed >= 1 && afterReadMsgs.entries.find((e: any) => e.id === fyiEntry.id)?.status === 'archived'

      // Inbox settings persistence
      const updatedSettings13: any = await k13.call('settings.update', {inbox: {openBehavior: 'compact', muteNotifications: true, autoTidyDays: 5}})
      const inboxSettingsOk = updatedSettings13.inbox?.openBehavior === 'compact'
        && updatedSettings13.inbox?.muteNotifications === true
        && updatedSettings13.inbox?.autoTidyDays === 5

      // 13c. Hub-and-Spoke Coordinator dispatch -> isolated task_run (clean 1v1 DM list) + panorama.overview
      const qingheBefore: any[] = await k13.call('partner.sessions', {partnerId: 'qinghe'})
      const dispatchRes: any = await k13.call('partner.dispatch', {
        spaceId: 'partner:noe',
        sessionId: sess13.id,
        assignments: [{partnerId: 'qinghe', title: '调研离线测试', instruction: '请输出一条简短测试结论'}],
      })
      if (dispatchRes.results?.[0]?.runId) {
        await k13.ctx.agent.wait(dispatchRes.results[0].runId).catch(() => {})
      }
      const qingheAfter: any[] = await k13.call('partner.sessions', {partnerId: 'qinghe'})
      const pano: any = await k13.call('panorama.overview', {})
      const taskRunId = dispatchRes.results?.[0]?.sessionId
      const dispatchIsolatedOk = dispatchRes.dispatched === 1
        && !!taskRunId
        && qingheAfter.length === qingheBefore.length
        && !qingheAfter.some(s => s.id === taskRunId)
        && pano.sessions.some((s: any) => s.id === taskRunId && s.kind === 'task_run' && s.dispatchedBy === 'noe')
        && pano.partners.length >= 4

      // 13d. Per-partner reasoningEffort, disabledToolGroups, defaultWorkspace & partner.resetDefault
      const qSaved: any = await k13.call('partner.save', {
        id: 'qinghe',
        name: '青禾',
        reasoningEffort: 'low',
        defaultWorkspace: proj13,
        disabledToolGroups: ['shell', 'automation'],
      })
      const qReset: any = await k13.call('partner.resetDefault', {partnerId: 'qinghe'})
      const partnerInspectorOk = qSaved.reasoningEffort === 'low'
        && qSaved.defaultWorkspace === proj13
        && Array.isArray(qSaved.disabledToolGroups) && qSaved.disabledToolGroups.includes('shell')
        && qReset.reasoningEffort === 'inherit'
        && qReset.defaultWorkspace === ''
        && Array.isArray(qReset.disabledToolGroups) && qReset.disabledToolGroups.length === 0

      ok(
        enginesOk && teamSeedOk && sandboxMetaOk &&
        plainNotInInbox && !!wbInboxEntry && movedLaterOk && archivedAfterComplete && fyiArchivedOk && inboxSettingsOk &&
        dispatchIsolatedOk && partnerInspectorOk,
        '13 宿主化内核总验（4大执行引擎探测、会话沙箱与挂载元数据、纯净异步信号信箱（纯草稿不入箱/待审改稿自动投影/自动归档/已读收起/设置持久化）、幕僚长星型派单、伙伴能力配置与重置默认）全部通过'
      )
    } finally {
      await k13.dispose()
      safeRm(root13)
    }

    // 14. Creator OS Upgrade: StorageSlots lazy write-time dirs + external mount non-pollution + 5-category 原料库 streaming + Sidecar SQLite MediaLedger & channelsAnalyticsPlugin
    const root14 = mkdtempSync(join(tmpdir(), 'hearth-creator-os-14-'))
    const data14 = join(root14, 'data')
    const host14 = join(root14, 'host')
    const fakeHomeRoot14 = join(root14, 'SusieHome')
    const extMount14 = join(root14, 'ExternalVault')
    const customRaw14 = join(root14, 'CustomRawVault')
    mkdirSync(data14, {recursive: true})
    mkdirSync(host14, {recursive: true})
    mkdirSync(fakeHomeRoot14, {recursive: true})
    mkdirSync(extMount14, {recursive: true})
    // Pre-seed a root .md file in fakeHomeRoot14 to verify existing root files remain readable in place
    writeFileSync(join(fakeHomeRoot14, '既有根稿.md'), '# 既有根稿\n\n根目录直存稿件保持原位可读。\n')
    const events14: any[] = []
    const k14 = await createKernel({
      dataDir: data14,
      hostDir: host14,
      credentials: 'env',
      transport: {send: (m: any) => { if (m?.method) events14.push(m) }, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    try {
      // 14a. StorageSlots zero-empty-dir boot, write-time lazy creation in home space, raw-materials scan isolation & external mount non-pollution
      await k14.ctx.storageSlots.setHomeRoot(fakeHomeRoot14)
      const homeSpace14: any = await k14.call('space.mount', {path: fakeHomeRoot14, name: '默认空间'})
      const extSpace14: any = await k14.call('space.mount', {path: extMount14, name: '外部笔记库'})
      const zeroEmptyDirsOnBoot = !existsSync(join(fakeHomeRoot14, '原料'))
        && !existsSync(join(fakeHomeRoot14, '作品'))
        && !existsSync(join(extMount14, '作品'))
        && !existsSync(join(extMount14, '原料'))

      // Default home space lazily routes works by kind ONLY on actual write
      const wArt14: any = await k14.call('work.create', {spaceId: homeSpace14.id, title: '首页长文', kind: 'article', topic: '创作者手记', body: '长文正文。'})
      const onlyArticleSubdirCreated = existsSync(join(fakeHomeRoot14, '作品', '文章'))
        && !existsSync(join(fakeHomeRoot14, '作品', '图文'))
        && !existsSync(join(fakeHomeRoot14, '作品', '视频'))
        && !existsSync(join(fakeHomeRoot14, '作品', '短文'))
        && !existsSync(join(fakeHomeRoot14, '原料'))
      const wImg14: any = await k14.call('work.create', {spaceId: homeSpace14.id, title: '首页图文', kind: 'image_text', topic: '创作者手记', body: '图文正文。'})
      const wVid14: any = await k14.call('work.create', {spaceId: homeSpace14.id, title: '首页视频', kind: 'video', body: '视频脚本。'})
      const wShort14: any = await k14.call('work.create', {spaceId: homeSpace14.id, title: '首页短文', kind: 'short_post', body: '短文想法。'})

      // Drop a raw markdown note inside <homeRoot>/原料 — must NOT be mis-scanned as a finished work in 作品库!
      mkdirSync(join(fakeHomeRoot14, '原料', '其他'), {recursive: true})
      const rawNote14 = join(fakeHomeRoot14, '原料', '其他', '原始素材备忘.md')
      writeFileSync(rawNote14, '# 原始素材\n\n这是原料文件，不是成品稿。\n')
      const homeWorks14: any = await k14.call('work.list', {spaceId: homeSpace14.id})
      const homeFolders14: string[] = await k14.call('space.folders', {spaceId: homeSpace14.id})
      safeRm(join(fakeHomeRoot14, '原料'))

      // External user-mounted folder must NEVER be polluted with auto-created `作品/...` subfolders
      const wExt14: any = await k14.call('work.create', {spaceId: extSpace14.id, title: '外部独立稿', kind: 'article', body: '外部目录平铺保存。'})
      const extCleanOk = wExt14.rel === '外部独立稿.md'
        && existsSync(join(extMount14, '外部独立稿.md'))
        && !existsSync(join(extMount14, '作品'))
        && !k14.ctx.storageSlots.isDefaultHomeSpace(extMount14)
        && k14.ctx.storageSlots.isDefaultHomeSpace(fakeHomeRoot14)

      ok(
        zeroEmptyDirsOnBoot &&
        onlyArticleSubdirCreated &&
        wArt14.rel === '作品/文章/首页长文.md' &&
        wImg14.rel === '作品/图文/首页图文.md' &&
        wVid14.rel === '作品/视频/首页视频.md' &&
        wShort14.rel === '作品/短文/首页短文.md' &&
        homeWorks14.total === 5 &&
        homeWorks14.items.some((w: any) => w.rel === '既有根稿.md') &&
        !homeWorks14.items.some((w: any) => String(w.rel).startsWith('原料/')) &&
        !homeFolders14.some(f => f === '原料' || f.startsWith('原料/')) &&
        extCleanOk,
        '14a StorageSlots 零空目录冷启动、默认空间按需懒建 作品/{文章,图文,视频,短文}、原料目录扫描隔离及外部挂载目录零污染均通过'
      )

      // 14b. 原料库 5 categories (text / image / video / audio / other) + streaming sourcePath saveMedia + custom folder override + auto-ingest
      const infoDefault14: any = await k14.call('corpus.storageInfo', {})
      const infoCustom14: any = await k14.call('corpus.setFolder', {folderPath: customRaw14})
      const noPreCreatedRawSubdirs = !existsSync(join(customRaw14, '图料'))
        && !existsSync(join(customRaw14, '视频'))
        && !existsSync(join(customRaw14, '音频'))
        && !existsSync(join(customRaw14, '其他'))

      const srcDir14 = join(root14, 'staging-src')
      mkdirSync(srcDir14, {recursive: true})
      const srcPng = join(srcDir14, '灵感配图.png')
      const srcMp4 = join(srcDir14, '街采片段.mp4')
      const srcMp3 = join(srcDir14, '播客原声.mp3')
      const srcPdf = join(srcDir14, '行业研报.pdf')
      writeFileSync(srcPng, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'))
      writeFileSync(srcMp4, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]))
      writeFileSync(srcMp3, Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]))
      writeFileSync(srcPdf, Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'))

      const smImg: any = await k14.call('corpus.saveMedia', {sourcePath: srcPng, fileName: '灵感配图.png'})
      const onlyImgSubdirAfterFirstWrite = existsSync(join(customRaw14, '图料'))
        && !existsSync(join(customRaw14, '音频'))
        && !existsSync(join(customRaw14, '其他'))
      const smVid: any = await k14.call('corpus.saveMedia', {sourcePath: srcMp4, fileName: '街采片段.mp4'})
      const smAud: any = await k14.call('corpus.saveMedia', {sourcePath: srcMp3, fileName: '播客原声.mp3'})
      const smOth: any = await k14.call('corpus.saveMedia', {sourcePath: srcPdf, fileName: '行业研报.pdf'})

      const itemTxt: any = await k14.call('corpus.add', {text: '真正打动人的细节藏在具体动作里。', tags: ['写作', '方法']})
      const itemImg: any = await k14.call('corpus.add', {text: '', mediaType: 'image', media: {relPath: smImg.relPath, mime: smImg.mime, fileName: '灵感配图.png', size: smImg.size}})
      const itemVid: any = await k14.call('corpus.add', {text: '', mediaType: 'video', media: {relPath: smVid.relPath, mime: smVid.mime, fileName: '街采片段.mp4', size: smVid.size}})
      const itemAud: any = await k14.call('corpus.add', {text: '', mediaType: 'audio', media: {relPath: smAud.relPath, mime: smAud.mime, fileName: '播客原声.mp3', size: smAud.size}})
      const itemOth: any = await k14.call('corpus.add', {text: '', mediaType: 'other', media: {relPath: smOth.relPath, mime: smOth.mime, fileName: '行业研报.pdf', size: smOth.size}})

      // Verify dropped-file auto-ingest & non-destructive removal of user-dropped files
      const droppedWav = join(customRaw14, '音频', '现场录音.wav')
      writeFileSync(droppedWav, Buffer.from('RIFF$\x00\x00\x00WAVEfmt ', 'binary'))
      await (k14.ctx.corpus as any).scanAndIngestRawFolder()

      const cAll14: any = await k14.call('corpus.list', {})
      const cText14: any = await k14.call('corpus.list', {mediaType: 'text'})
      const cImg14: any = await k14.call('corpus.list', {mediaType: 'image'})
      const cVid14: any = await k14.call('corpus.list', {mediaType: 'video'})
      const cAud14: any = await k14.call('corpus.list', {mediaType: 'audio'})
      const cOth14: any = await k14.call('corpus.list', {mediaType: 'other'})
      const droppedItem = cAud14.items.find((x: any) => x.media?.fileName === '现场录音.wav')
      if (droppedItem) {
        await k14.call('corpus.remove', {ref: droppedItem.id})
      }
      const userDroppedFilePreserved = existsSync(droppedWav)
      const diskCorpus14 = JSON.parse(readFileSync(join(host14, 'corpus.json'), 'utf8'))
      const diskNoAbs14 = Array.isArray(diskCorpus14) && diskCorpus14.every((it: any) => !it?.media || !('absPath' in it.media))

      ok(
        infoDefault14.folderPath === join(fakeHomeRoot14, '原料') && infoDefault14.isDefault === true &&
        infoCustom14.folderPath === customRaw14 && infoCustom14.isDefault === false &&
        noPreCreatedRawSubdirs && onlyImgSubdirAfterFirstWrite &&
        smImg.relPath.startsWith('图料/') && smVid.relPath.startsWith('视频/') &&
        smAud.relPath.startsWith('音频/') && smOth.relPath.startsWith('其他/') &&
        itemImg.media?.absPath === join(customRaw14, smImg.relPath) &&
        itemAud.mediaType === 'audio' && itemAud.text === '播客原声' &&
        itemOth.mediaType === 'other' && itemOth.text === '行业研报' &&
        cAll14.total === 6 && cText14.total === 1 && cImg14.total === 1 && cVid14.total === 1 && cAud14.total === 2 && cOth14.total === 1 &&
        !!droppedItem && userDroppedFilePreserved && diskNoAbs14 && itemTxt.qid.startsWith('q-'),
        '14b 原料库 5 分类（语料/图料/视频/音频/其他）、流式 sourcePath 入库、自定义位置懒建目录与拖入文件自动收录保护均通过'
      )

      // 14c. Sidecar SQLite MediaLedger + channelsAnalyticsPlugin (12 RPCs + 3 Agent Tools + zero .md file mutation)
      const workMdPath14 = join(fakeHomeRoot14, wArt14.rel)
      const mdBytesBefore = readFileSync(workMdPath14, 'utf8')

      // Multiple accounts on the same platform (2 xiaohongshu + 1 wechat_mp)
      const xhsA: any = await k14.call('media.account.save', {
        platformId: 'xiaohongshu',
        displayName: '苏西书房（主号）',
        handle: '@susie_main',
        followers: 12800,
        followersDelta: 320,
        loginStatus: 'ready',
      })
      const xhsB: any = await k14.call('media.account.save', {
        platformId: 'xiaohongshu',
        displayName: '苏西手记（副号）',
        handle: '@susie_notes',
        followers: 4500,
        followersDelta: 90,
        loginStatus: 'ready',
      })
      const wxAcct: any = await k14.call('media.account.save', {
        platformId: 'wechat_mp',
        displayName: '苏西专栏',
        handle: 'susie_column',
        followers: 26000,
        followersDelta: 510,
        loginStatus: 'ready',
      })
      const acctList14: any[] = await k14.call('media.account.list', {})

      // Bindings + Deliverable attachments
      const bind1: any = await k14.call('media.binding.save', {
        workId: wArt14.id,
        spaceId: homeSpace14.id,
        workTitle: wArt14.title,
        workKind: 'article',
        accountId: wxAcct.id,
        platformId: 'wechat_mp',
        status: 'published',
        publishedUrl: 'https://mp.weixin.qq.com/s/demo123',
        views: 18500,
        likes: 960,
        comments: 84,
        saves: 410,
      })
      const bind2: any = await k14.call('media.binding.save', {
        workId: wArt14.id,
        spaceId: homeSpace14.id,
        workTitle: wArt14.title,
        workKind: 'article',
        accountId: xhsA.id,
        platformId: 'xiaohongshu',
        status: 'draft_filled',
      })
      const attRes14: any = await k14.call('media.work.setAttachments', {
        workId: wArt14.id,
        spaceId: homeSpace14.id,
        attachments: [srcPng, srcMp4],
      })
      const attGet14: any = await k14.call('media.work.getAttachments', {workId: wArt14.id})
      const forWork14: any = await k14.call('media.binding.listForWork', {workId: wArt14.id, spaceId: homeSpace14.id})
      const map14: any = await k14.call('media.workBindingsMap', {})

      // Configure schedule & run non-destructive syncNow
      const schedCfg14: any = await k14.call('media.sync.configure', {enabled: true, dailyTime: '08:30'})
      const syncRes14: any = await k14.call('media.sync.runNow', {})
      const overview14: any = await k14.call('media.overview', {days: 30})

      // Agent tools verification (`media.overview`, `media.bindWork`, `media.syncNow`)
      const mediaToolCtx = {
        spaceId: homeSpace14.id,
        workId: wImg14.id,
        sessionId: 'sess_media_14',
        runId: 'r_media_14',
        policy: 'managed' as const,
        signal: new AbortController().signal,
        notify: () => {},
      }
      const toolOv = await k14.ctx.tools.execute({id: 'tm_ov', name: 'media.overview', args: {days: 7}}, mediaToolCtx)
      const toolBind = await k14.ctx.tools.execute({
        id: 'tm_bw',
        name: 'media.bindWork',
        args: {accountId: xhsB.id, platformId: 'xiaohongshu', status: 'published', views: 4200, likes: 310},
      }, mediaToolCtx)
      const toolSync = await k14.ctx.tools.execute({id: 'tm_sn', name: 'media.syncNow', args: {accountId: xhsB.id}}, mediaToolCtx)

      // Remove one binding and one account cleanly
      const rmBind14: any = await k14.call('media.binding.remove', {id: bind2.id})
      const rmAcct14: any = await k14.call('media.account.remove', {id: xhsB.id})
      const mdBytesAfter = readFileSync(workMdPath14, 'utf8')

      ok(
        existsSync(join(data14, 'media-os.sqlite')) &&
        acctList14.length === 3 &&
        acctList14.filter(a => a.platformId === 'xiaohongshu').length === 2 &&
        bind1.platformShort === '公众号' && bind1.status === 'published' &&
        attRes14.ok && attGet14.attachments.length === 2 &&
        forWork14.bindings.length === 2 && forWork14.attachments.length === 2 &&
        Array.isArray(map14[wArt14.id]) && map14[wArt14.id].length === 2 && map14[wArt14.id][0].status === 'published' &&
        schedCfg14.dailyTime === '08:30' && schedCfg14.enabled === true &&
        syncRes14.ok === true && syncRes14.syncedCount === 3 && syncRes14.schedule.lastStatus === 'ok' &&
        overview14.summary.accountCount === 3 && overview14.summary.platformCount === 2 &&
        overview14.summary.totalFollowers === (12800 + 4500 + 26000) &&
        overview14.summary.publishedBindingsCount === 1 &&
        Array.isArray(overview14.snapshotsByAccount[wxAcct.id]) && overview14.snapshotsByAccount[wxAcct.id].length >= 1 &&
        toolOv.ok && toolBind.ok && toolBind.result?.workId === wImg14.id && toolSync.ok &&
        rmBind14.ok && rmAcct14.ok &&
        events14.some(e => e.method === 'media/changed') &&
        mdBytesBefore === mdBytesAfter,
        '14c 外挂 SQLite 渠道账本（同平台多账号、作品去向绑定、成片封面附件、每日快照与只读同步、Agent 工具及 .md 原文零污染）全部通过'
      )

      // 14d. Magic Single-URL Resolver (`media.account.resolveUrl`), AI-First extractor hygiene guards, Douyin `/video/\d+` & name rescue, leading-metric stripping, recommendation-section cutoff, Referer-aware `cacheAvatarLocally`, `allowMediaCollection` permission gate, `channel_posts` upsert/list/local-work-matching + cascade delete
      const http14d = await import('node:http')
      const validPngBytes14d = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(64, 0x42),
      ])
      let avatarRefererSeen14d = ''
      const mockHtml14d = [
        '<!doctype html><html><head><meta charset="utf-8">',
        '<title>林深见鹿的主页</title>',
        '<meta property="og:title" content="林深见鹿">',
        '<meta property="og:description" content="专注深度写作与创作系统">',
        '<meta property="og:image" content="https://example.invalid/avatar.png">',
        '<script type="application/ld+json">{"@type":"Person","name":"林深见鹿"}</script>',
        '</head><body>',
        '<div>粉丝 1.8万 · 获赞 9.2万 · 作品 42</div>',
        '<a href="/p/1001">如何搭建个人创作原料库</a>',
        '<a href="/p/1002">长文写作的三个反常识规律</a>',
        '</body></html>',
      ].join('')
      const mockSrv14d = http14d.createServer((req, res) => {
        const reqUrl = String(req.url || '/')
        const hostHeader = String(req.headers.host || '127.0.0.1')
        if (reqUrl.startsWith('/avatar/xusu.png')) {
          const ref = String(req.headers.referer || '')
          avatarRefererSeen14d = ref
          if (!ref.startsWith(`http://${hostHeader}/`)) {
            res.writeHead(403, {'Content-Type': 'text/plain; charset=utf-8'})
            res.end('Forbidden: missing Referer')
            return
          }
          res.writeHead(200, {'Content-Type': 'image/png', 'Content-Length': String(validPngBytes14d.length)})
          res.end(validPngBytes14d)
          return
        }
        if (reqUrl.startsWith('/space/bili_demo')) {
          const biliHtml = [
            '<!doctype html><html><head><meta charset="utf-8">',
            '<title>徐宿的个人空间-哔哩哔哩</title>',
            '<meta property="og:title" content="徐宿的个人空间">',
            '<meta property="og:description" content="徐宿的个人空间，提供徐宿在其B站空间发布的视频与专栏。">',
            '<meta property="og:image" content="//www.bilibili.com/favicon.ico">',
            '</head><body>',
            '<div><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="//i0.hdslb.com/bfs/face/xusu_real_face.jpg@128w_128h.webp" width="64" height="64" alt="avatar"><span>粉丝 3.6万 · 获赞 12.8万</span></div>',
            '<ul>',
            '<li><a href="/video/BV1demo001"><picture><source type="image/avif" srcset="//i0.hdslb.com/bfs/archive/demo1.jpg@672w.avif"><source type="image/webp" srcset="//i0.hdslb.com/bfs/archive/demo1.jpg@672w.webp"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="//i0.hdslb.com/bfs/archive/demo.jpg" alt="cover1"></picture><span>1.2万</span><span>18</span><span>03:56</span></a><div><a href="/video/BV1demo001">提高理解力最快的方法</a></div></li>',
            '<li><a href="/video/BV1demo002"><picture><source type="image/avif" srcset="//i0.hdslb.com/bfs/archive/demo2.jpg@672w.avif"><source type="image/webp" srcset="//i0.hdslb.com/bfs/archive/demo2.jpg@672w.webp"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="cover2"></picture><span>4320</span><span>08:12</span></a><div><a href="/video/BV1demo002">为什么大多数笔记越记越乱</a></div></li>',
            '<li><a href="/video/BV1demo003"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" srcset="//i0.hdslb.com/bfs/archive/demo3.jpg@672w.webp 1x" alt="cover3"><span>8900</span><span>12:08</span></a><div><a href="/video/BV1demo003">建立长期写作系统的三个底层习惯</a></div></li>',
            '</ul>',
            '</body></html>',
          ].join('')
          res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'})
          res.end(biliHtml)
          return
        }
        if (reqUrl.startsWith('/user/xusu_dy_wall')) {
          const douyinWallHtml = [
            '<!doctype html><html><head><meta charset="utf-8">',
            '<title>抖音</title>',
            '<meta property="og:title" content="抖音">',
            '<meta property="og:description" content="徐宿。徐宿的抖音主页、视频、合集以及作品的粉丝量、点赞量。">',
            `<meta property="og:image" content="http://${hostHeader}/avatar/xusu.png">`,
            '</head><body>',
            '<div>粉丝 2.4万 · 获赞 18.6万 · 作品 56</div>',
            '<div class="search-suggest">',
            '<a href="/video/7390888001">两位帅弟弟在店里跳舞太绝了</a>',
            '<a href="/video/7390888002">徐梦桃笑称这是第一枚奥运铜牌</a>',
            '</div>',
            '<ul>',
            `<li><a href="/video/7390777001"><img src="http://${hostHeader}/cover/wall-1.jpg" alt="c1">2305 卖不出东西怎么办？三个核心动作</a></li>`,
            `<li><a href="/video/7390777002"><img src="http://${hostHeader}/cover/wall-2.jpg" alt="c2">1.4万 建立个人知识体系的核心框架</a></li>`,
            `<li><a href="/note/7390777003"><img src="http://${hostHeader}/cover/wall-3.jpg" alt="c3">如何把读书笔记变成长期复利</a></li>`,
            `<li><a href="/video/7390777004"><img src="http://${hostHeader}/cover/wall-4.jpg" alt="c4">AI 时代创作者如何保持表达密度</a></li>`,
            '</ul>',
            '</body></html>',
          ].join('')
          res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'})
          res.end(douyinWallHtml)
          return
        }
        if (reqUrl.startsWith('/user/xusu_dy')) {
          const douyinHtml = [
            '<!doctype html><html><head><meta charset="utf-8">',
            '<title>抖音</title>',
            '<meta property="og:title" content="抖音">',
            '<meta property="og:description" content="徐宿。徐宿的抖音主页、视频、合集以及作品的粉丝量、点赞量。">',
            `<meta property="og:image" content="http://${hostHeader}/avatar/xusu.png">`,
            '</head><body>',
            '<div>粉丝 2.4万 · 获赞 18.6万 · 作品 56</div>',
            '<a href="/video/7390123456789">03:56</a>',
            '<a href="/video/7390123456790">发布于2024-12-12 11:12</a>',
            `<a href="/video/7390123456791"><img src="http://${hostHeader}/avatar/xusu.png" alt="avatar">人工智能时代写作者的护城河</a>`,
            `<a href="/note/7390123456792"><img src="http://${hostHeader}/cover/real-cover.jpg" alt="cover">如何把读书笔记变成长期复利</a>`,
            '<a href="/video/7390123456793">2990 表达能力 99%取决于结构化输入</a>',
            '<a href="/video/7390123456794">1.4万 建立个人知识体系的核心框架</a>',
            '<section><h2>猜你喜欢</h2>',
            `<a href="/video/7390999999991"><img src="http://${hostHeader}/cover/other.jpg" alt="rec">无关探店推荐视频不应进入作者主页</a>`,
            '</section>',
            '</body></html>',
          ].join('')
          res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'})
          res.end(douyinHtml)
          return
        }
        res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'})
        res.end(mockHtml14d)
      })
      await new Promise<void>(resolve => mockSrv14d.listen(0, '127.0.0.1', resolve))
      let resLocal14d: any = null
      let resDouyin14d: any = null
      let resDouyinWall14d: any = null
      let resBili14d: any = null
      let deniedErrCode14d = ''
      let deniedErrMsg14d = ''
      try {
        const addr = mockSrv14d.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        resLocal14d = await k14.call('media.account.resolveUrl', {url: `http://127.0.0.1:${port}/people/linshen`})
        resDouyin14d = await k14.call('media.account.resolveUrl', {url: `http://127.0.0.1:${port}/user/xusu_dy`})
        const wallUrl14d = `http://127.0.0.1:${port}/user/xusu_dy_wall`
        resDouyinWall14d = await extractChannelFromUrl({
          ctx: k14.ctx,
          route: {
            normalizedUrl: wallUrl14d,
            platformId: 'douyin',
            platformName: '抖音',
            platformShort: '抖音',
            handleHint: 'xusu_dy_wall',
            canonicalHomeUrl: wallUrl14d,
            isArticleUrl: false,
          },
          isOfflineMode: true,
          exactUrl: true,
        })
        const biliUrl14d = `http://127.0.0.1:${port}/space/bili_demo`
        resBili14d = await extractChannelFromUrl({
          ctx: k14.ctx,
          route: {
            normalizedUrl: biliUrl14d,
            platformId: 'bilibili_article',
            platformName: 'B站',
            platformShort: 'B站',
            handleHint: 'bili_demo',
            canonicalHomeUrl: biliUrl14d,
            isArticleUrl: false,
          },
          isOfflineMode: true,
          exactUrl: true,
        })

        // Built-in tool permission gate: allowMediaCollection: false -> E_DENIED
        await k14.call('settings.update', {permissions: {allowMediaCollection: false}})
        try {
          await k14.call('media.account.resolveUrl', {url: `http://127.0.0.1:${port}/user/xusu_dy`})
        } catch (e: any) {
          deniedErrCode14d = String(e?.code || '')
          deniedErrMsg14d = String(e?.message || '')
        } finally {
          await k14.call('settings.update', {permissions: {allowMediaCollection: true}})
        }
      } finally {
        await new Promise<void>(resolve => mockSrv14d.close(() => resolve()))
      }

      const douyinPosts14d: any[] = Array.isArray(resDouyin14d?.resolved?.previewPosts) ? resDouyin14d.resolved.previewPosts : []
      const douyinVideoPost = douyinPosts14d.find(p => String(p.url || '').includes('/video/7390123456791'))
      const douyinNotePost = douyinPosts14d.find(p => String(p.url || '').includes('/note/7390123456792'))
      const douyinStrippedIntPost = douyinPosts14d.find(p => String(p.url || '').includes('/video/7390123456793'))
      const douyinStrippedWanPost = douyinPosts14d.find(p => String(p.url || '').includes('/video/7390123456794'))
      const douyinRecCutoffPost = douyinPosts14d.find(p => String(p.url || '').includes('/video/7390999999991') || String(p.title || '').includes('无关探店推荐'))
      const douyinBadDuration = douyinPosts14d.find(p => String(p.title || '').trim() === '03:56' || String(p.url || '').includes('7390123456789'))
      const douyinBadDate = douyinPosts14d.find(p => String(p.title || '').includes('发布于2024-12-12') || String(p.url || '').includes('7390123456790'))
      const douyinAvatarLocal = String(resDouyin14d?.resolved?.avatarLocalPath || '')
      const douyinAvatarCachedOnDisk = Boolean(
        douyinAvatarLocal &&
        douyinAvatarLocal.includes('media-avatars') &&
        existsSync(douyinAvatarLocal)
      )

      // Dominant Repeating Sibling Group checks (both end-to-end HTML fallback on /user/xusu_dy_wall and direct DOM-group clustering)
      const douyinWallPosts14d: any[] = Array.isArray(resDouyinWall14d?.previewPosts) ? resDouyinWall14d.previewPosts : []
      const wallKeptAll4Covers =
        douyinWallPosts14d.length === 4 &&
        douyinWallPosts14d.every(p => String(p.coverUrl || '').includes('/cover/wall-'))
      const wallExcludedStraySuggestions = !douyinWallPosts14d.some(p =>
        String(p.title || '').includes('两位帅弟弟') ||
        String(p.title || '').includes('徐梦桃') ||
        String(p.url || '').includes('7390888001') ||
        String(p.url || '').includes('7390888002')
      )
      const wallSplitGlued = douyinWallPosts14d.find(p => String(p.url || '').includes('7390777001'))
      const domGroupTest14d = selectDominantRepeatingGroupLinks([
        {href: 'https://www.douyin.com/video/7390888001', text: '两位帅弟弟在店里跳舞太绝了', imgUrl: ''},
        {href: 'https://www.douyin.com/video/7390888002', text: '徐梦桃笑称这是第一枚奥运铜牌', imgUrl: ''},
        {href: 'https://www.douyin.com/video/7390777001', text: '2305 卖不出东西怎么办', imgUrl: 'https://p3-pc.douyinpic.com/cover/w1.jpg', groupKey: 'dom-group-0'},
        {href: 'https://www.douyin.com/video/7390777002', text: '1.4万 个人知识体系核心框架', imgUrl: 'https://p3-pc.douyinpic.com/cover/w2.jpg', groupKey: 'dom-group-0'},
        {href: 'https://www.douyin.com/note/7390777003', text: '读书笔记变成长期复利', imgUrl: 'https://p3-pc.douyinpic.com/cover/w3.jpg', groupKey: 'dom-group-0'},
      ], 'douyin', 'https://p3-pc.douyinpic.com/avatar/xusu.jpg')
      const domGroupOk14d =
        domGroupTest14d.dominantGroupKey === 'dom-group-0' &&
        domGroupTest14d.dominantCoverCount === 3 &&
        domGroupTest14d.excludedCount === 2 &&
        domGroupTest14d.filteredLinks.length === 3 &&
        !domGroupTest14d.filteredLinks.some(l => l.text.includes('两位帅弟弟') || l.text.includes('徐梦桃'))

      // Bilibili lazy-load data-src + <picture><source srcset> + favicon rejection + bare video views checks
      const biliPosts14d: any[] = Array.isArray(resBili14d?.previewPosts) ? resBili14d.previewPosts : []
      const biliPost1 = biliPosts14d.find(p => String(p.url || '').includes('BV1demo001'))
      const biliPost2 = biliPosts14d.find(p => String(p.url || '').includes('BV1demo002'))
      const biliPost3 = biliPosts14d.find(p => String(p.url || '').includes('BV1demo003'))
      const biliAvatarRealOk =
        resBili14d?.avatarUrl === 'https://i0.hdslb.com/bfs/face/xusu_real_face.jpg@128w_128h.webp' &&
        isSiteFaviconUrl('//www.bilibili.com/favicon.ico') &&
        !isSiteFaviconUrl(resBili14d?.avatarUrl || '')
      const biliCoversOk =
        biliPost1?.coverUrl === 'https://i0.hdslb.com/bfs/archive/demo.jpg' &&
        biliPost2?.coverUrl === 'https://i0.hdslb.com/bfs/archive/demo2.jpg@672w.webp' &&
        biliPost3?.coverUrl === 'https://i0.hdslb.com/bfs/archive/demo3.jpg@672w.webp'
      const biliNearbyMetrics = extractPostMetricsFromNearby('1.2万\n18\n03:56\n提高理解力最快的方法')
      const biliBareViewsOk =
        biliNearbyMetrics.views === 12000 &&
        biliPost1?.views === 12000 &&
        biliPost2?.views === 4320 &&
        biliPost3?.views === 8900

      // Cross-CDN shard Zhihu avatar-cover equivalence in sanitizeExtractedPosts (strips shard avatar, preserves real cover)
      const zhihuSanitized14d = sanitizeExtractedPosts(
        [
          {
            url: 'https://zhuanlan.zhihu.com/p/880001',
            title: '知乎纯文字回答不应误用跨分片作者头像作封面',
            coverUrl: 'https://picx.zhimg.com/v2-abc123_l.jpg',
          },
          {
            url: 'https://zhuanlan.zhihu.com/p/880002',
            title: '知乎真实专栏文章大图封面必须保留',
            coverUrl: 'https://picx.zhimg.com/v2-realcover999_720w.jpg',
          },
        ],
        'https://www.zhihu.com/people/xusu',
        'https://pica.zhimg.com/v2-abc123_xl.jpg',
      )
      const zhihuShardSanitizeOk =
        zhihuSanitized14d.length === 2 &&
        zhihuSanitized14d[0].coverUrl === '' &&
        zhihuSanitized14d[1].coverUrl === 'https://picx.zhimg.com/v2-realcover999_720w.jpg'

      // Startup SQLite cleanDirtyChannelPosts() self-cleaning check (isolated temp SQLite DB opened via fresh MediaLedger)
      const cleanTestDir14d = mkdtempSync(join(tmpdir(), 'hearth-clean14d-'))
      let cleanStartupOk14d = false
      let cleanZhihuShardAndFaviconOk14d = false
      try {
        // 1) Bootstrap schema & accounts, then close
        const bootCtx = new Context()
        const bootLedger = new MediaLedger(bootCtx, {dataDir: cleanTestDir14d})
        const cleanAcct = bootLedger.saveAccount({
          platformId: 'douyin',
          displayName: '徐宿',
          handle: 'xusu_dy_clean',
          avatarUrl: 'https://p3-pc.douyinpic.com/avatar/xusu_avatar.jpg',
        })
        const zhihuShardAcct = bootLedger.saveAccount({
          platformId: 'zhihu',
          displayName: '徐宿知乎',
          handle: 'xusu_zh_clean',
          avatarUrl: 'https://pica.zhimg.com/v2-abc123_xl.jpg',
        })
        const biliFavAcct = bootLedger.saveAccount({
          platformId: 'bilibili_article',
          displayName: '徐宿B站',
          handle: 'xusu_bili_clean',
          avatarUrl: '//www.bilibili.com/favicon.ico',
          avatarLocalPath: '/tmp/stale-bili-favicon.ico',
        })
        await bootCtx.fiber.dispose?.()

        // 2) Inject legacy dirty historical rows directly into SQLite (bypassing upsertChannelPosts)
        const rawDb = new DatabaseSync(join(cleanTestDir14d, 'media-os.sqlite'))
        const insDirty = rawDb.prepare(`
          INSERT INTO channel_posts (
            id, account_id, platform_id, remote_post_id, url, title, excerpt, cover_url,
            published_at, published_label, views, likes, comments, saves,
            matched_work_id, matched_space_id, first_seen_at, last_synced_at
          ) VALUES (?, ?, ?, '', ?, ?, '', ?, 0, '', 0, ?, 0, 0, ?, '', 1000, 1000)
        `)
        insDirty.run('d_dur', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9001', '03:56', '', 0, '')
        insDirty.run('d_date', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9002', '发布于2024-12-12 11:12', '', 0, '')
        insDirty.run('d_avatar', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9003', '头像误作封面历史视频', 'https://p3-pc.douyinpic.com/avatar/xusu_avatar.jpg', 0, 'work_matched_avatar')
        insDirty.run('d_glued', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9004', '2305 卖不出东西怎么办？三个核心动作', 'https://p3-pc.douyinpic.com/cover/c1.jpg', 0, '')
        insDirty.run('d_clean2', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9005', '1.4万 建立个人知识体系的核心框架', 'https://p3-pc.douyinpic.com/cover/c2.jpg', 0, '')
        insDirty.run('d_clean3', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9006', '如何把读书笔记变成长期复利', 'https://p3-pc.douyinpic.com/cover/c3.jpg', 120, '')
        insDirty.run('d_stray1', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9007', '两位帅弟弟在店里', '', 0, '')
        insDirty.run('d_stray2', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9008', '徐梦桃笑称这是第一枚奥运铜牌', '', 0, '')
        insDirty.run('d_matched_nocover', cleanAcct.id, 'douyin', 'https://www.douyin.com/video/9009', '已绑定本地原稿的无封面视频', '', 50, 'work_matched_keep')
        // Cross-CDN shard Zhihu avatar cover vs real article cover
        insDirty.run('z_avatar_shard', zhihuShardAcct.id, 'zhihu', 'https://zhuanlan.zhihu.com/p/7001', '历史知乎跨分片头像误作封面', 'https://picx.zhimg.com/v2-abc123_l.jpg', 10, '')
        insDirty.run('z_real_cover', zhihuShardAcct.id, 'zhihu', 'https://zhuanlan.zhihu.com/p/7002', '历史知乎真实文章封面保留', 'https://picx.zhimg.com/v2-realcover999_720w.jpg', 20, '')
        // Ensure dirty favicon exists in channel_accounts before reopening
        rawDb.prepare("UPDATE channel_accounts SET avatar_url = '//www.bilibili.com/favicon.ico', avatar_local_path = '/tmp/stale-bili-favicon.ico' WHERE id = ?").run(biliFavAcct.id)
        rawDb.close()

        // 3) Re-open a fresh MediaLedger -> db() automatically triggers cleanDirtyChannelPosts() on startup!
        const reopenCtx = new Context()
        const reopenLedger = new MediaLedger(reopenCtx, {dataDir: cleanTestDir14d})
        const cleanedPosts = reopenLedger.listChannelPosts({accountId: cleanAcct.id, limit: 50})
        const cleanedZhihuPosts = reopenLedger.listChannelPosts({accountId: zhihuShardAcct.id, limit: 50})
        const cleanedBiliAcct = reopenLedger.getAccount(biliFavAcct.id)
        // Also verify idempotency: second explicit run should report 0 changes
        const secondClean = reopenLedger.cleanDirtyChannelPosts()
        await reopenCtx.fiber.dispose?.()

        const avatarRow = cleanedPosts.find(p => p.id === 'd_avatar')
        const gluedRow = cleanedPosts.find(p => p.id === 'd_glued')
        const wanRow = cleanedPosts.find(p => p.id === 'd_clean2')
        const keptMatchedRow = cleanedPosts.find(p => p.id === 'd_matched_nocover')
        const zhShardRow = cleanedZhihuPosts.find(p => p.id === 'z_avatar_shard')
        const zhRealRow = cleanedZhihuPosts.find(p => p.id === 'z_real_cover')
        cleanStartupOk14d =
          cleanedPosts.length === 5 &&
          !cleanedPosts.some(p => p.id === 'd_dur' || p.id === 'd_date' || p.id === 'd_stray1' || p.id === 'd_stray2') &&
          Boolean(avatarRow) && avatarRow!.coverUrl === '' &&
          Boolean(gluedRow) && gluedRow!.title === '卖不出东西怎么办？三个核心动作' && gluedRow!.likes === 2305 &&
          Boolean(wanRow) && wanRow!.title === '建立个人知识体系的核心框架' && wanRow!.likes === 14000 &&
          Boolean(keptMatchedRow) && keptMatchedRow!.matchedWorkId === 'work_matched_keep' &&
          secondClean.removed === 0 && secondClean.clearedCovers === 0 && secondClean.splitTitles === 0 && secondClean.prunedCoverless === 0 && secondClean.clearedAvatars === 0
        cleanZhihuShardAndFaviconOk14d =
          Boolean(zhShardRow) && zhShardRow!.coverUrl === '' &&
          Boolean(zhRealRow) && zhRealRow!.coverUrl === 'https://picx.zhimg.com/v2-realcover999_720w.jpg' &&
          Boolean(cleanedBiliAcct) && cleanedBiliAcct!.avatarUrl === '' && cleanedBiliAcct!.avatarLocalPath === ''
      } finally {
        safeRm(cleanTestDir14d)
      }

      // Heuristic & platform router checks for profile URL + WeChat MP single-article URL (graceful offline/fallback safety)
      const resWx14d: any = await k14.call('media.account.resolveUrl', {url: 'https://mp.weixin.qq.com/s/selftest-article-demo'})
      const resZhihu14d: any = await k14.call('media.account.resolveUrl', {url: 'https://www.zhihu.com/people/susie_selftest_demo'})

      // Upsert channel_posts (1 matched by binding URL -> wArt14, 1 matched by normalized catalog title -> wImg14, 1 external post)
      const batch1: any = await k14.call('media.posts.saveBatch', {
        accountId: wxAcct.id,
        platformId: 'wechat_mp',
        posts: [
          {
            url: 'https://mp.weixin.qq.com/s/demo123?utm_source=test',
            title: '首页长文（公众号发布版）',
            excerpt: '通过发布链接自动回链本地作品。',
            publishedLabel: '2026-12-28',
            views: 18500,
            likes: 960,
            comments: 84,
          },
          {
            url: 'https://mp.weixin.qq.com/s/title-match-demo',
            title: '《首页图文》',
            excerpt: '通过规范化标题自动匹配本地图文作品。',
            publishedLabel: '2026-12-29',
            views: 7400,
            likes: 510,
            comments: 38,
          },
          {
            url: 'https://mp.weixin.qq.com/s/external-essay-01',
            title: '创作者的长期主义笔记',
            excerpt: '持续沉淀原料库比追热点更有复利。',
            publishedLabel: '2026-12-30',
            views: 6800,
            likes: 420,
            comments: 29,
          },
        ],
      })

      // Idempotent dedupe on (account_id, url): re-saving existing URL updates metrics without creating duplicates
      const batch2: any = await k14.call('media.posts.saveBatch', {
        accountId: wxAcct.id,
        platformId: 'wechat_mp',
        posts: [
          {
            url: 'https://mp.weixin.qq.com/s/demo123?utm_source=test',
            title: '首页长文（公众号发布版）',
            views: 21400,
            likes: 1120,
            comments: 95,
          },
        ],
      })

      const postsWx14d: any[] = await k14.call('media.posts.list', {accountId: wxAcct.id, limit: 50})
      const postByUrlMatch = postsWx14d.find(p => String(p.url).includes('demo123'))
      const postByTitleMatch = postsWx14d.find(p => String(p.url).includes('title-match-demo'))
      const postExternal = postsWx14d.find(p => String(p.url).includes('external-essay-01'))

      // Verify media.overview includes postsCountByAccount & posts
      const ov14d: any = await k14.call('media.overview', {days: 30})

      // Verify cascade delete removes channel_posts when account is removed
      const tmpAcct14d: any = await k14.call('media.account.save', {
        platformId: 'zhihu',
        displayName: '临时测试知乎号',
        handle: 'tmp_zhihu_14d',
        followers: 320,
      })
      await k14.call('media.posts.saveBatch', {
        accountId: tmpAcct14d.id,
        platformId: 'zhihu',
        posts: [{url: 'https://zhuanlan.zhihu.com/p/999001', title: '临时知乎专栏文章'}],
      })
      const tmpPostsBefore: any[] = await k14.call('media.posts.list', {accountId: tmpAcct14d.id})
      await k14.call('media.account.remove', {id: tmpAcct14d.id})
      const tmpPostsAfter: any[] = await k14.call('media.posts.list', {accountId: tmpAcct14d.id})

      const checks14d: Record<string, boolean> = {
        resLocalOk: resLocal14d?.ok === true,
        resLocalMethod: resLocal14d?.resolved?.method === 'fetch',
        resLocalName: resLocal14d?.resolved?.displayName === '林深见鹿',
        resLocalFollowers: resLocal14d?.resolved?.followers === 18000,
        resDouyinOk: resDouyin14d?.ok === true,
        resDouyinName: resDouyin14d?.resolved?.displayName === '徐宿',
        resDouyinFollowers: resDouyin14d?.resolved?.followers === 24000,
        douyinVideoPost: Boolean(douyinVideoPost),
        douyinVideoNoCover: !douyinVideoPost?.coverUrl,
        douyinNotePost: Boolean(douyinNotePost),
        douyinNoteRealCover: String(douyinNotePost?.coverUrl || '').includes('/cover/real-cover.jpg'),
        douyinStrippedIntTitle: douyinStrippedIntPost?.title === '表达能力 99%取决于结构化输入',
        douyinStrippedIntLikes: douyinStrippedIntPost?.likes === 2990,
        douyinStrippedWanTitle: douyinStrippedWanPost?.title === '建立个人知识体系的核心框架',
        douyinStrippedWanLikes: douyinStrippedWanPost?.likes === 14000,
        douyinNoRecCutoff: !douyinRecCutoffPost,
        douyinNoBadDur: !douyinBadDuration,
        douyinNoBadDate: !douyinBadDate,
        douyinAvatarCached: douyinAvatarCachedOnDisk,
        avatarReferer: avatarRefererSeen14d.startsWith('http://127.0.0.1:'),
        resDouyinWall: Boolean(resDouyinWall14d),
        wallKeptAll4Covers,
        wallExcludedStraySuggestions,
        wallSplitGluedTitle: wallSplitGlued?.title === '卖不出东西怎么办？三个核心动作',
        wallSplitGluedLikes: wallSplitGlued?.likes === 2305,
        domGroupOk14d,
        biliAvatarRealOk,
        biliCoversOk,
        biliBareViewsOk,
        zhihuShardSanitizeOk,
        cleanStartupOk14d,
        cleanZhihuShardAndFaviconOk14d,
        deniedErrCode: deniedErrCode14d === 'E_DENIED',
        deniedErrMsg: deniedErrMsg14d.includes('渠道数据采集'),
        resWxOk: resWx14d?.ok === true && resWx14d.resolved?.platformId === 'wechat_mp',
        resZhihuOk: resZhihu14d?.ok === true && resZhihu14d.resolved?.platformId === 'zhihu',
        batch1Ok: batch1.ok === true && batch1.count === 3,
        batch2Ok: batch2.ok === true && batch2.count === 1,
        postsWxLen: postsWx14d.length === 3,
        postByUrlViews: postByUrlMatch?.views === 21400,
        postByUrlMatch: postByUrlMatch?.matchedWorkId === wArt14.id,
        postByTitleMatch: postByTitleMatch?.matchedWorkId === wImg14.id,
        postExternalUnmatched: !postExternal?.matchedWorkId,
        ov14dCount: ov14d.postsCountByAccount?.[wxAcct.id] === 3,
        ov14dPosts: Array.isArray(ov14d.posts) && ov14d.posts.length >= 3,
        tmpPostsCascade: tmpPostsBefore.length === 1 && tmpPostsAfter.length === 0,
      }
      const failed14d = Object.entries(checks14d).filter(([, v]) => !v).map(([k]) => k)
      if (failed14d.length > 0) err('14d failed checks:', failed14d.join(', '))
      ok(
        failed14d.length === 0,
        '14d 单链接抽取(含抖音/video与徐宿名救回、最大同类兄弟卡片群剔除无封面推荐、前缀互动数剥离、猜你喜欢截断、SQLite启动历史脏数据自净、Referer本地头像缓存与allowMediaCollection权限门控)、陈列墙幂等回链与级联清理全部通过'
      )
    } finally {
      await k14.dispose()
      safeRm(root14)
    }

    // 15. Async Partner Task Bus, Inbox Triage Tools & Non-blocking Citation Check
    const root15 = mkdtempSync(join(tmpdir(), 'hearth-async-bus-15-'))
    const data15 = join(root15, 'data')
    const host15 = join(root15, 'host')
    mkdirSync(data15, {recursive: true})
    mkdirSync(host15, {recursive: true})
    const events15: {method: string, params: any}[] = []
    const k15 = await createKernel({
      dataDir: data15,
      hostDir: host15,
      credentials: 'env',
      transport: {send: (m: any) => { if (m?.method) events15.push(m) }, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    try {
      const parentSess15: any = await k15.call('session.create', {spaceId: 'partner:noe', title: '异步工单母会话'})
      const origChat15 = k15.ctx.llm.chat.bind(k15.ctx.llm)
      let tellTurnSeen = 0
      try {
        ;(k15.ctx.llm as any).chat = async (_route: any, req: any) => {
          const lastUser = [...(req.messages || [])].reverse().find((m: any) => m.role === 'user')
          const txt = String(lastUser?.content || '')
          if (txt.includes('__SLOW_CANCEL__')) {
            await new Promise<void>((resolveWait, rejectWait) => {
              const t = setTimeout(resolveWait, 5000)
              if (req.signal?.aborted) {
                clearTimeout(t)
                rejectWait(new Error('aborted'))
                return
              }
              req.signal?.addEventListener('abort', () => {
                clearTimeout(t)
                rejectWait(new Error('aborted'))
              }, {once: true})
            })
            return {text: '不应该完成', toolCalls: [], usage: usageOf(null), model: 'mock'}
          }
          if (txt.includes('__FOLLOWUP_TELL__')) {
            tellTurnSeen++
            await new Promise(r => setTimeout(r, 30))
            return {text: '续跑补充结论：第二点已完成核验。', toolCalls: [], usage: usageOf(null), model: 'mock'}
          }
          await new Promise(r => setTimeout(r, 400))
          return {text: '青禾异步调研结论：三个核心指标均已核实。', toolCalls: [], usage: usageOf(null), model: 'mock'}
        }

        // ① Non-blocking partner.dispatch returns immediately with status: 'running', then emits partner/task-updated & persists task.receipt
        const t0 = Date.now()
        const disp15: any = await k15.call('partner.dispatch', {
          spaceId: 'partner:noe',
          sessionId: parentSess15.id,
          assignments: [{partnerId: 'qinghe', title: '行业竞品速览', instruction: '请调研核心指标并汇报'}],
        })
        const elapsedMs = Date.now() - t0
        const handle15 = disp15.results?.[0]
        const immediateNonBlockingOk = disp15.dispatched === 1
          && disp15.async === true
          && handle15?.ok === true
          && handle15?.status === 'running'
          && typeof handle15?.taskId === 'string' && handle15.taskId.startsWith('ss_')
          && typeof handle15?.runId === 'string' && handle15.runId.startsWith('run_')
          && elapsedMs < 350

        // Wait for async tracker to finish and settle notifications + receipt
        const waitForEvent = async (pred: (e: {method: string, params: any}) => boolean, timeoutMs = 2500) => {
          const deadline = Date.now() + timeoutMs
          while (Date.now() < deadline) {
            const hit = events15.find(pred)
            if (hit) return hit
            await new Promise(r => setTimeout(r, 20))
          }
          return null
        }

        const doneTaskEvt = await waitForEvent(e =>
          e.method === 'partner/task-updated' && e.params?.taskId === handle15.taskId && e.params?.status === 'done',
        )
        const receiptNotifyEvt = await waitForEvent(e =>
          e.method === 'session/event' && e.params?.sessionId === parentSess15.id && e.params?.type === 'task.receipt',
        )
        const runningTaskEvt = events15.find(e =>
          e.method === 'partner/task-updated' && e.params?.taskId === handle15.taskId && e.params?.status === 'running',
        )
        const parentLoaded15 = await k15.ctx.sessions.read('partner:noe', parentSess15.id)
        const receiptEventDisk: any = parentLoaded15.events.find(e => e.type === 'task.receipt' && (e as any).taskId === handle15.taskId)
        const inboxAfterDone15: any = await k15.call('inbox.list', {channel: 'item'})
        const inboxTaskEntry15 = inboxAfterDone15.entries.find((e: any) => e.dedupeKey === `task_run:${handle15.taskId}`)

        // Verify toMessages() projects task.receipt when !open, and SKIPS task.receipt while open tool_calls exist
        const msgsClosed = k15.ctx.sessions.toMessages([
          {type: 'user', text: '请帮我派单', seq: 1, ts: 1000},
          {type: 'assistant', text: '已派单给青禾', seq: 2, ts: 1001},
          {type: 'task.receipt', taskId: handle15.taskId, runId: handle15.runId, taskSessionId: handle15.sessionId, taskSpaceId: handle15.spaceId, partnerId: 'qinghe', partnerName: '青禾', engineId: 'hearth-native', title: '行业竞品速览', status: 'done', summary: '已完成', seq: 3, ts: 1002},
        ])
        const msgsOpen = k15.ctx.sessions.toMessages([
          {type: 'user', text: '请执行工具', seq: 1, ts: 1000},
          {type: 'assistant', text: '', toolCalls: [{id: 'tc_1', name: 'work.list', args: {}}], seq: 2, ts: 1001},
          {type: 'task.receipt', taskId: handle15.taskId, runId: handle15.runId, taskSessionId: handle15.sessionId, taskSpaceId: handle15.spaceId, partnerId: 'qinghe', partnerName: '青禾', engineId: 'hearth-native', title: '中途到达回执', status: 'done', summary: '不应打断工具链', seq: 3, ts: 1002},
          {type: 'tool', callId: 'tc_1', name: 'work.list', ok: true, result: {total: 0}, seq: 4, ts: 1003},
        ])
        const receiptProjectionOk = msgsClosed.some(m => m.role === 'user' && String(m.content).includes('[后台工单回执 · 青禾 (done)] 《行业竞品速览》：已完成'))
          && msgsOpen.length === 3
          && msgsOpen[1].role === 'assistant' && Boolean(msgsOpen[1].tool_calls?.length)
          && msgsOpen[2].role === 'tool' && msgsOpen[2].tool_call_id === 'tc_1'
          && !msgsOpen.some(m => String(m.content).includes('中途到达回执'))

        // ② partner.taskList, partner.taskTell, partner.taskCancel (+ coordinator tool gate)
        const listRes15: any = await k15.call('partner.taskList', {})
        const tellRes15: any = await k15.call('partner.taskTell', {
          taskSessionId: handle15.taskId,
          instruction: '__FOLLOWUP_TELL__ 请补充核验第二点',
        })
        const tellDoneEvt = await waitForEvent(e =>
          e.method === 'partner/task-updated' && e.params?.taskId === handle15.taskId && e.params?.runId === tellRes15.runId && e.params?.status === 'done',
        )

        const slowDisp15: any = await k15.call('partner.dispatch', {
          spaceId: 'partner:noe',
          sessionId: parentSess15.id,
          assignments: [{partnerId: 'yanqiu', title: '长耗时核查', instruction: '__SLOW_CANCEL__ 慢任务'}],
        })
        const slowHandle15 = slowDisp15.results?.[0]
        const listWhileRunning15: any = await k15.call('partner.taskList', {})
        const cancelRes15: any = await k15.call('partner.taskCancel', {taskSessionId: slowHandle15.taskId})
        const cancelledEvt15 = events15.find(e =>
          e.method === 'partner/task-updated' && e.params?.taskId === slowHandle15.taskId && e.params?.status === 'cancelled',
        )

        const nonCoordToolCtx15 = {
          spaceId: 'partner:qinghe',
          workId: null,
          sessionId: handle15.taskId,
          runId: 'r_noncoord',
          policy: 'managed' as const,
          signal: new AbortController().signal,
          notify: () => {},
        }
        const coordToolCtx15 = {
          spaceId: 'partner:noe',
          workId: null,
          sessionId: parentSess15.id,
          runId: 'r_coord',
          policy: 'managed' as const,
          signal: new AbortController().signal,
          notify: () => {},
        }
        const qingheTasksDenied = await k15.ctx.tools.execute({id: 't_q_tasks', name: 'partner.tasks', args: {}}, nonCoordToolCtx15)
        const noeTasksAllowed = await k15.ctx.tools.execute({id: 't_n_tasks', name: 'partner.tasks', args: {}}, coordToolCtx15)

        const taskControlsOk = listRes15.tasks.some((t: any) => t.taskId === handle15.taskId && t.status === 'done')
          && tellRes15.ok === true && tellRes15.status === 'running'
          && Boolean(tellDoneEvt) && tellTurnSeen === 1
          && String(tellDoneEvt?.params?.report || '').includes('第二点已完成核验')
          && listWhileRunning15.runningCount >= 1
          && listWhileRunning15.tasks[0]?.taskId === slowHandle15.taskId
          && cancelRes15.ok === true && cancelRes15.cancelled === true && cancelRes15.task?.status === 'cancelled'
          && Boolean(cancelledEvt15)
          && !qingheTasksDenied.ok && noeTasksAllowed.ok

        // ③ inbox.triage_list & inbox.triage_act (archive, defer, save_to_memory) + coordinator-only guard
        const inbA: any = await k15.call('inbox.post', {channel: 'message', status: 'fyi', kind: 'automation_digest', title: '巡检消息A', summary: '归档测试条目'})
        const inbB: any = await k15.call('inbox.post', {channel: 'item', status: 'todo', kind: 'task_delivery', title: '待办事项B', summary: '延后测试条目'})
        const inbC: any = await k15.call('inbox.post', {channel: 'message', status: 'fyi', kind: 'automation_digest', title: '洞察摘录C', summary: '值得沉淀到语料记忆库的核心观点'})

        const qingheTriageDenied = await k15.ctx.tools.execute({id: 't_q_tl', name: 'inbox.triage_list', args: {}}, nonCoordToolCtx15)
        const triageListTool = await k15.ctx.tools.execute({id: 't_n_tl', name: 'inbox.triage_list', args: {limit: 20}}, coordToolCtx15)
        const eventsCountBeforeAct = events15.length
        const triageActTool = await k15.ctx.tools.execute({
          id: 't_n_ta',
          name: 'inbox.triage_act',
          args: {
            actions: [
              {id: inbA.id, action: 'archive'},
              {id: inbB.id, action: 'defer'},
              {id: inbC.id, action: 'save_to_memory', note: '由 Susie 收件箱整理沉淀', tags: ['洞察', '复盘']},
            ],
          },
        }, coordToolCtx15)
        const inboxAllAfterTriage: any = await k15.call('inbox.list', {includeArchived: true})
        const stA = inboxAllAfterTriage.entries.find((e: any) => e.id === inbA.id)?.status
        const stB = inboxAllAfterTriage.entries.find((e: any) => e.id === inbB.id)?.status
        const stC = inboxAllAfterTriage.entries.find((e: any) => e.id === inbC.id)?.status
        const corpusAfterTriage: any = await k15.call('corpus.list', {query: '洞察摘录C'})
        const triageChangedNotified = events15.slice(eventsCountBeforeAct).some(e => e.method === 'inbox/changed')

        const inboxTriageOk = !qingheTriageDenied.ok
          && triageListTool.ok && Array.isArray(triageListTool.result?.items)
          && triageListTool.result.items.some((x: any) => x.id === inbC.id)
          && triageActTool.ok && triageActTool.result?.processed === 3
          && stA === 'archived' && stB === 'later' && stC === 'archived'
          && corpusAfterTriage.total >= 1
          && triageChangedNotified

        // ④ work.create / work.derive / work.propose without [@q-...] (and unmatched [@q-...] downgraded to non-blocking warnings)
        const wcNoCite = await k15.ctx.tools.execute({
          id: 't_wc_nocite',
          name: 'work.create',
          args: {title: '无引用新稿', body: '## 开篇\n\n这是一篇完全不带语料引用的原创初稿。'},
        }, coordToolCtx15)
        const wcBadCite = await k15.ctx.tools.execute({
          id: 't_wc_badcite',
          name: 'work.create',
          args: {title: '未匹配引用新稿', body: '## 开篇\n\n作者提到「一段尚未入库的原话」[@q-deadbeef]，但不应阻断写作。'},
        }, coordToolCtx15)
        const wbToolCtx15 = {
          spaceId: 'workbench:default',
          workId: wcNoCite.result?.workId || null,
          sessionId: parentSess15.id,
          runId: 'r_wb15',
          policy: 'managed' as const,
          signal: new AbortController().signal,
          notify: () => {},
        }
        const wdBadCite = await k15.ctx.tools.execute({
          id: 't_wd_badcite',
          name: 'work.derive',
          args: {parentWorkId: wcNoCite.result?.workId, kind: 'script', title: '无阻断衍生口播', body: '## 口播\n\n「随便引一句」[@q-deadbeef]'},
        }, wbToolCtx15)
        const wpDocRead: any = await k15.call('work.read', {spaceId: 'workbench:default', workId: wcNoCite.result?.workId})
        const firstBlockId15 = wpDocRead.blocks?.[0]?.id
        const wpNoCite = await k15.ctx.tools.execute({
          id: 't_wp_nocite',
          name: 'work.propose',
          args: {
            workId: wcNoCite.result?.workId,
            edits: [{op: 'replace', blockId: firstBlockId15, after: '改写后的自然段，不带任何引用标记。'}],
            rationale: '精简开篇表达',
          },
        }, wbToolCtx15)

        const citeUnlockedOk = wcNoCite.ok && Boolean(wcNoCite.result?.workId)
          && wcBadCite.ok && Array.isArray(wcBadCite.result?.warnings) && wcBadCite.result.warnings.length >= 1
          && wdBadCite.ok && Array.isArray(wdBadCite.result?.warnings) && wdBadCite.result.warnings.length >= 1
          && wpNoCite.ok && Boolean(wpNoCite.result?.proposalId)

        ok(
          immediateNonBlockingOk &&
          Boolean(runningTaskEvt) && Boolean(doneTaskEvt) && Boolean(receiptNotifyEvt) &&
          Boolean(receiptEventDisk) && receiptEventDisk.status === 'done' &&
          inboxTaskEntry15?.status === 'todo' && inboxTaskEntry15?.unread === true &&
          receiptProjectionOk &&
          taskControlsOk &&
          inboxTriageOk &&
          citeUnlockedOk,
          '15 异步工单总线（0阻塞派单/状态广播/父会话 task.receipt 落盘与防打断投影/taskList-Tell-Cancel）、收件箱批处理工具（archive/defer/save_to_memory）及解除引用硬拦截全部通过'
        )
      } finally {
        ;(k15.ctx.llm as any).chat = origChat15
      }
    } finally {
      await k15.dispose()
      safeRm(root15)
    }

    // 16. Unified MemoryStore (SQLite + .md), Lossless Legacy Migration, Pure Physical Lego Merge, Desk Sync & Clean Dispose
    const root16 = mkdtempSync(join(tmpdir(), 'hearth-memory-16-'))
    const data16 = join(root16, 'data')
    const host16 = join(root16, 'host')
    const fakeHome16 = join(root16, 'SusieHome')
    const legacySpace16 = join(root16, 'LegacyWorks')
    mkdirSync(data16, {recursive: true})
    mkdirSync(host16, {recursive: true})
    mkdirSync(fakeHome16, {recursive: true})
    mkdirSync(legacySpace16, {recursive: true})
    // Seed legacy corpus.json + a real media file + a legacy work .md file
    const legacyImgDir16 = join(host16, 'corpus-media')
    mkdirSync(legacyImgDir16, {recursive: true})
    const legacyImgPath16 = join(legacyImgDir16, 'cm-legacy000001.png')
    const tinyPngBuf16 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
    writeFileSync(legacyImgPath16, tinyPngBuf16)
    writeFileSync(join(host16, 'corpus.json'), JSON.stringify([
      {
        id: '11111111-2222-4333-8444-555555555551',
        text: '老原料纯文本：清晨五点的巷口飘着豆浆香。',
        note: '城市微光素材',
        source: '屏幕捕捉',
        sourceType: 'screen',
        tags: ['城市', '清晨'],
        createdAt: Date.now() - 50_000,
      },
      {
        id: '11111111-2222-4333-8444-555555555552',
        text: '老原料配图素材',
        source: '图料素材',
        sourceType: 'image',
        mediaType: 'image',
        media: {relPath: 'corpus-media/cm-legacy000001.png', mime: 'image/png', fileName: 'street.png', size: tinyPngBuf16.length},
        tags: ['视觉'],
        createdAt: Date.now() - 40_000,
      },
    ]))
    const legacyWorkPath16 = join(legacySpace16, '旧书摊手记.md')
    writeFileSync(legacyWorkPath16, '# 旧书摊手记\n\n旧书页里夹着一张泛黄的车票，字迹依然清晰。\n')

    const events16: {method: string, params: any}[] = []
    const k16 = await createKernel({
      dataDir: data16,
      hostDir: host16,
      credentials: 'env',
      transport: {send: (m: any) => { if (m?.method) events16.push(m) }, onMessage: () => {}},
      defaults: {provider: 'offline'},
    })
    let memDisposedClean16 = false
    try {
      await k16.ctx.storageSlots.setHomeRoot(fakeHome16)
      const sp16: any = await k16.call('space.mount', {path: legacySpace16, name: '历史作品空间'})

      // 16a. Strict lazy dir creation on boot & idempotent lossless migration of corpus + works
      const memDir16 = join(fakeHome16, '记忆')
      const zeroMemoryDirBeforeWrite16 = !existsSync(memDir16) && k16.ctx.storageSlots.getInfo().slots.memory?.defaultDirName === '记忆'
      await k16.ctx.memoryStream.migrateLegacy({force: true})
      const afterMig1: any = await k16.call('memory.stream.list', {})
      await k16.ctx.memoryStream.migrateLegacy({force: true})
      const afterMig2: any = await k16.call('memory.stream.list', {})
      const stillNoEmptyMemDirAfterMig16 = !existsSync(memDir16)
      const migCorpusText = afterMig2.items.find((x: any) => x.sourceMeta?.corpusId === '11111111-2222-4333-8444-555555555551')
      const migCorpusImg = afterMig2.items.find((x: any) => x.sourceMeta?.corpusId === '11111111-2222-4333-8444-555555555552')
      const migWork = afterMig2.items.find((x: any) => x.sourceMeta?.origin === 'work' && x.title === '旧书摊手记')
      const migWorkFull: any = migWork ? await k16.call('memory.stream.get', {id: migWork.id}) : null
      const sameRealPath16 = (a: string, b: string) => {
        const norm = (p: string) => {
          const r = typeof realpathSync.native === 'function' ? realpathSync.native(p) : realpathSync(p)
          return process.platform === 'win32' ? r.toLowerCase() : r
        }
        return norm(a) === norm(b)
      }
      const migrationOk16 = zeroMemoryDirBeforeWrite16
        && stillNoEmptyMemDirAfterMig16
        && afterMig1.total === 3 && afterMig2.total === 3
        && Boolean(migCorpusText) && migCorpusText.tags.includes('清晨')
        && Boolean(migCorpusImg) && migCorpusImg.blockKind === 'media'
        && Boolean(migCorpusImg.media?.[0]?.absPath) && sameRealPath16(migCorpusImg.media[0].absPath, legacyImgPath16)
        && Boolean(migWork) && Boolean(migWork.absPath) && sameRealPath16(migWork.absPath, legacyWorkPath16)
        && String(migWorkFull?.body || '').includes('泛黄的车票')

      // Verify exact SQLite schema columns in memory_blocks
      const schemaProbeDb16 = new DatabaseSync(join(data16, 'memory.sqlite'))
      const memCols16 = (schemaProbeDb16.prepare('PRAGMA table_info(memory_blocks)').all() as Array<{name?: string}>).map(c => c.name)
      schemaProbeDb16.close()
      const expectedCols16 = [
        'id', 'block_kind', 'title', 'body_preview', 'rel_path', 'abs_path',
        'media_json', 'children_ids_json', 'parent_id', 'tags_json', 'source_meta_json',
        'embedding_blob', 'active_work_id', 'created_at', 'updated_at', 'archived',
      ]
      const schemaOk16 = expectedCols16.every(c => memCols16.includes(c))

      // 16b. memory.block.create (hashtags + mediaUploads + .md FrontMatter) + update + search
      const uploadSrcFile16 = join(root16, 'clip-sample.png')
      writeFileSync(uploadSrcFile16, tinyPngBuf16)
      const verbatimA16 = '第一块卡片原文：绝不能被 AI 改写哪怕一个标点！#灵感 #清晨'
      const verbatimB16 = '第二块卡片原文：保留完整换行与符号——「原汁原味」。#灵感'
      const verbatimD16 = '第三块卡片原文：用于追加进已有组合块并测试排序与拆出。#结构'
      const cardA16: any = await k16.call('memory.block.create', {
        title: '卡片A',
        body: verbatimA16,
        tags: ['手动标签', '清晨'],
        mediaUploads: [
          {dataUrl: 'data:image/png;base64,' + tinyPngBuf16.toString('base64'), fileName: 'paste.png'},
          {srcPath: uploadSrcFile16, fileName: 'drop.png'},
        ],
      })
      const cardB16: any = await k16.call('memory.block.create', {title: '卡片B', body: verbatimB16})
      const cardD16: any = await k16.call('memory.block.create', {title: '卡片D', body: verbatimD16})
      const cardADiskRaw16 = readFileSync(cardA16.absPath, 'utf8')
      const cardBDiskRaw16 = readFileSync(cardB16.absPath, 'utf8')
      const createOk16 = existsSync(memDir16)
        && existsSync(cardA16.absPath)
        && cardADiskRaw16.startsWith('---\n') && cardADiskRaw16.includes(`id: ${cardA16.id}`) && cardADiskRaw16.includes('children: []')
        && cardA16.body === verbatimA16
        && cardA16.tags.includes('灵感') && cardA16.tags.includes('清晨') && cardA16.tags.includes('手动标签')
        && cardA16.tags.filter((t: string) => t === '清晨').length === 1
        && cardA16.media.length === 2
        && cardA16.media.every((m: any) => m.absPath && existsSync(m.absPath) && String(m.relPath).startsWith('media/'))
        && events16.some(e => e.method === 'memory/changed' && e.params?.action === 'create' && e.params?.id === cardA16.id)

      const searchEmpty16: any = await k16.call('memory.stream.search', {query: '', limit: 5})
      const searchHit16: any = await k16.call('memory.stream.search', {query: '原汁原味', limit: 5})
      const updatedD16: any = await k16.call('memory.block.update', {id: cardD16.id, tags: ['结构', '已修订']})
      const searchUpdateOk16 = searchEmpty16.items.length === 5
        && searchHit16.items[0]?.id === cardB16.id && searchHit16.items[0]?.score > 0
        && updatedD16.tags.includes('已修订') && readFileSync(cardD16.absPath, 'utf8').includes('已修订')

      // 16c. Pure physical Lego merge (zero LLM calls, verbatim child preservation), reorderChildren, extractChild (with <=1 auto-unwrap)
      let selfMergeRejected16 = false
      try {
        await k16.call('memory.block.merge', {sourceId: cardA16.id, targetId: cardA16.id})
      } catch (e: any) {
        selfMergeRejected16 = e?.code === 'E_INVALID'
      }
      const merge1_16: any = await k16.call('memory.block.merge', {sourceId: cardB16.id, targetId: cardA16.id})
      const comp1Id = merge1_16.composite.id
      const listAfterMerge1: any = await k16.call('memory.stream.list', {})
      const comp1InList = listAfterMerge1.items.find((x: any) => x.id === comp1Id)
      const merge2_16: any = await k16.call('memory.block.merge', {sourceId: cardD16.id, targetId: comp1Id})
      const compFullBeforeReorder: any = await k16.call('memory.stream.get', {id: comp1Id})

      // Reorder children [D, B, A] and reject invalid set
      let badReorderRejected16 = false
      try {
        await k16.call('memory.block.reorderChildren', {compositeId: comp1Id, childrenIds: [cardD16.id, cardB16.id]})
      } catch (e: any) {
        badReorderRejected16 = e?.code === 'E_INVALID'
      }
      const reordered16: any = await k16.call('memory.block.reorderChildren', {
        compositeId: comp1Id,
        childrenIds: [cardD16.id, cardB16.id, cardA16.id],
      })

      // Assert child disk files and bodies are 100% verbatim untouched!
      const verbatimPreserved16 = readFileSync(cardA16.absPath, 'utf8') === cardADiskRaw16
        && readFileSync(cardB16.absPath, 'utf8') === cardBDiskRaw16
        && reordered16.children?.[0]?.body === verbatimD16
        && reordered16.children?.[1]?.body === verbatimB16
        && reordered16.children?.[2]?.body === verbatimA16

      // 16d. openOnDesk (composite verbatim join with \n\n---\n\n) + cross-space partner work.propose + reverse sync on work.write & work.complete
      const deskRes16: any = await k16.call('memory.block.openOnDesk', {blockId: comp1Id})
      const deskDoc16: any = await k16.call('work.read', {spaceId: deskRes16.spaceId, workId: deskRes16.workId})
      const expectedJoin16 = [verbatimD16, verbatimB16, verbatimA16].join('\n\n---\n\n')
      const deskJoinedVerbatim16 = deskRes16.spaceId === 'workbench:default'
        && deskDoc16.body.includes(expectedJoin16)

      // Partner cross-space `work.propose` (without passing spaceId) targeting workbench:default work must succeed!
      const partnerPropCtx16 = {
        spaceId: 'partner:yunzhi',
        workId: null,
        sessionId: 'ss_yunzhi_prop16',
        runId: 'r_yunzhi_prop16',
        policy: 'draft' as const,
        signal: new AbortController().signal,
        notify: () => {},
      }
      const partnerPropRes16 = await k16.ctx.tools.execute({
        id: 'tc_wprop16',
        name: 'work.propose',
        args: {workId: deskRes16.workId, newTitle: '跨空间改标题', rationale: '仅修改标题'},
      }, partnerPropCtx16)
      const crossSpaceProposeOk16 = partnerPropRes16.ok
        && partnerPropRes16.result?.spaceId === 'workbench:default'
        && partnerPropRes16.result?.newTitle === '跨空间改标题'

      // Edit on workbench -> verify reverse sync updates composite block AND EVERY child block (`01 / 02 / 03`)!
      const syncedTitle16 = '案头修订后的组合稿标题'
      const syncedBody16 = `# ${syncedTitle16}\n\n案头顺手润色后的第一段正文。\n\n---\n\n第二块修订内容。\n\n---\n\n第三块修订内容。\n`
      await k16.call('work.write', {
        spaceId: deskRes16.spaceId,
        workId: deskRes16.workId,
        body: syncedBody16,
        expectVersion: deskDoc16.version,
      })
      const compAfterDeskWrite: any = await k16.call('memory.stream.get', {id: comp1Id})
      const reverseSyncWriteOk16 = crossSpaceProposeOk16
        && compAfterDeskWrite.title === syncedTitle16
        && compAfterDeskWrite.bodyPreview.includes('案头顺手润色后的第一段正文')
        && compAfterDeskWrite.activeWorkId === deskRes16.workId
        && compAfterDeskWrite.children?.length === 3
        && compAfterDeskWrite.children[0]?.body === '案头顺手润色后的第一段正文。'
        && compAfterDeskWrite.children[1]?.body === '第二块修订内容。'
        && compAfterDeskWrite.children[2]?.body === '第三块修订内容。'

      // Complete on workbench -> verify in-place sync back to Memory Card with ZERO duplicate card created
      const countBeforeComplete16 = ((await k16.call('memory.stream.list', {})) as any).total
      await k16.ctx.memoryStream.migrateLegacy({force: true})
      const countAfterForceMigrateDesk16 = ((await k16.call('memory.stream.list', {})) as any).total
      const searchAfterDesk16: any = await k16.call('memory.stream.search', {query: '案头顺手润色后的第一段正文'})
      const deskNoDuplicateOk16 = countAfterForceMigrateDesk16 === countBeforeComplete16
        && searchAfterDesk16.items.filter((x: any) => x.id === comp1Id || x.activeWorkId === deskRes16.workId).length === 1

      // Precision selectionEdit RPC validation (rejects missing selectedText or instruction cleanly)
      let selEditInvalidRejected16 = false
      try {
        await k16.call('agent.selectionEdit', {selectedText: '', instruction: '改成歇后语'})
      } catch (e: any) {
        selEditInvalidRejected16 = e?.code === 'E_INVALID'
      }
      let selEditNoInstrRejected16 = false
      try {
        await k16.call('agent.selectionEdit', {selectedText: '奔月成仙', instruction: '   '})
      } catch (e: any) {
        selEditNoInstrRejected16 = e?.code === 'E_INVALID'
      }
      const selectionEditValidationOk16 = selEditInvalidRejected16 && selEditNoInstrRejected16

      const completeRes16: any = await k16.call('work.complete', {spaceId: deskRes16.spaceId, workId: deskRes16.workId, targetSpaceId: sp16.id})
      const compAfterComplete: any = await k16.call('memory.stream.get', {id: comp1Id})
      const countAfterComplete16 = ((await k16.call('memory.stream.list', {})) as any).total
      const reverseSyncCompleteOk16 = compAfterComplete.activeWorkId === null
        && completeRes16?.syncedMemoryBlockId === comp1Id
        && countAfterComplete16 === countBeforeComplete16
        && deskNoDuplicateOk16
        && selectionEditValidationOk16

      // Extract children: first extract leaves 2 children, second extract triggers automatic <=1 unwrap!
      const ext1_16: any = await k16.call('memory.block.extractChild', {compositeId: comp1Id, childId: cardD16.id})
      const ext2_16: any = await k16.call('memory.block.extractChild', {compositeId: comp1Id, childId: cardB16.id})
      const listAfterUnwrap16: any = await k16.call('memory.stream.list', {})
      const extractUnwrapOk16 = ext1_16.extracted?.id === cardD16.id && ext1_16.composite?.childrenIds?.length === 2
        && ext2_16.extracted?.id === cardB16.id && ext2_16.composite === null && ext2_16.unwrappedLastChildId === cardA16.id
        && listAfterUnwrap16.items.some((x: any) => x.id === cardA16.id)
        && listAfterUnwrap16.items.some((x: any) => x.id === cardB16.id)
        && listAfterUnwrap16.items.some((x: any) => x.id === cardD16.id)
        && !listAfterUnwrap16.items.some((x: any) => x.id === comp1Id)

      // Deleting migrated legacy work/corpus NEVER deletes original disk files
      await k16.call('memory.block.delete', {id: migWork.id})
      await k16.call('memory.block.delete', {id: migCorpusImg.id})
      const legacyFilesSafeAfterDelete16 = existsSync(legacyWorkPath16) && existsSync(legacyImgPath16)

      // 16e. Real-time bridges (corpus.add, inbox save_to_memory, engines hub MCP, cross-engine agent tools memory.search/read/capture)
      const bridgeCorpus16: any = await k16.call('corpus.add', {text: '实时桥接语料：从微信转发入流。', tags: ['微信']})
      const memSearchBridge16: any = await k16.call('memory.stream.search', {query: '微信转发入流'})
      const inbMem16: any = await k16.call('inbox.post', {channel: 'message', status: 'fyi', kind: 'automation_digest', title: '收件箱记忆沉淀测试', summary: '重要行业数据结论'})
      const inbAct16: any = await k16.call('inbox.triageAct', {actions: [{id: inbMem16.id, action: 'save_to_memory', tags: ['行业']}]})
      const inbMemId16 = inbAct16.results?.[0]?.memoryId
      const inbMemBlock16: any = inbMemId16 ? await k16.call('memory.stream.get', {id: inbMemId16}) : null
      const toolCtx16 = {
        spaceId: 'partner:noe',
        workId: null,
        sessionId: 'ss_mem16',
        runId: 'r_mem16',
        policy: 'managed' as const,
        signal: new AbortController().signal,
        notify: () => {},
      }
      const tCap16 = await k16.ctx.tools.execute({id: 'tc_mcap', name: 'memory.capture', args: {title: '伙伴捕捉卡', body: '伙伴主动沉淀的一条记忆 #伙伴'}}, toolCtx16)
      const tSearch16 = await k16.ctx.tools.execute({id: 'tc_msea', name: 'memory.search', args: {query: '伙伴主动沉淀'}}, toolCtx16)
      const tReadBlock16 = await k16.ctx.tools.execute({id: 'tc_mrd1', name: 'memory.read', args: {id: tCap16.result?.id}}, toolCtx16)
      const tReadProfile16 = await k16.ctx.tools.execute({id: 'tc_mrd2', name: 'memory.read', args: {scope: 'profile'}}, toolCtx16)
      const hubCap16: any = await (k16.ctx.engines as any).dispatchHostMcpTool('memory_capture', {body: '外部引擎捕获的跨引擎记忆 #外部引擎'}, {partnerId: 'noe'})
      const hubSearch16: any = await (k16.ctx.engines as any).dispatchHostMcpTool('memory_search', {query: '跨引擎记忆'}, {partnerId: 'noe'})
      const hubRead16: any = await (k16.ctx.engines as any).dispatchHostMcpTool('memory_read', {id: hubCap16.id}, {partnerId: 'noe'})

      const bridgesAndToolsOk16 = memSearchBridge16.items.some((x: any) => x.sourceMeta?.corpusId === bridgeCorpus16.id)
        && Boolean(inbMemId16) && inbMemBlock16?.title === '收件箱记忆沉淀测试'
        && tCap16.ok && Boolean(tCap16.result?.id)
        && tSearch16.ok && tSearch16.result?.items?.some((x: any) => x.id === tCap16.result.id)
        && tReadBlock16.ok && tReadBlock16.result?.body?.includes('伙伴主动沉淀')
        && tReadProfile16.ok && tReadProfile16.result?.scope === 'profile'
        && Boolean(hubCap16?.id)
        && hubSearch16?.items?.some((x: any) => x.id === hubCap16.id)
        && hubRead16?.id === hubCap16.id

      const workDelTool16 = k16.ctx.tools.get('work.delete')
      const memDelTool16 = k16.ctx.tools.get('memory.delete')
      const managedCtx16 = {policy: 'managed' as const, sessionId: 'ss_del_guard', spaceId: 'partner:noe'}
      const deletePolicyAlwaysAsk16 = Boolean(workDelTool16 && memDelTool16)
        && k16.ctx.policy.decide(workDelTool16!, managedCtx16, {workId: 'w-test'}) === 'ask'
        && k16.ctx.policy.decide(memDelTool16!, managedCtx16, {id: 'mem_test'}) === 'ask'
      const defaultSettings16 = await k16.ctx.settings.get()
      const updatedEffort16 = await k16.ctx.settings.update({studioReasoningEffort: 'medium'})
      const studioEffortOk16 = defaultSettings16.studioReasoningEffort === 'low' && updatedEffort16.studioReasoningEffort === 'medium'

      // Verify `session.topicBreak` resets LLM prompt context while preserving 100% of raw session events
      const tbSess16 = await k16.ctx.sessions.create({spaceId: 'partner:noe', title: '连续流分段测试'})
      await k16.ctx.sessions.append('partner:noe', tbSess16.id, [
        {type: 'user', text: '旧话题第一句'},
        {type: 'assistant', text: '旧话题回复'},
      ])
      const tbRes16: any = await k16.call('session.topicBreak', {spaceId: 'partner:noe', sessionId: tbSess16.id})
      await k16.ctx.sessions.append('partner:noe', tbSess16.id, [
        {type: 'user', text: '新话题第一句'},
      ])
      const tbLoaded16 = await k16.ctx.sessions.read('partner:noe', tbSess16.id)
      const tbMsgs16 = k16.ctx.sessions.toMessages(tbLoaded16.events)
      const topicBreakOk16 = tbRes16?.added === true
        && tbLoaded16.events.some(e => e.type === 'user' && e.text === '旧话题第一句')
        && tbMsgs16.length === 1
        && tbMsgs16[0]?.content === '新话题第一句'

      const partnerToolGroupsOk16 =
        isToolAllowedByPartnerGroups('work.delete', ['safe_delete']) === false
        && isToolAllowedByPartnerGroups('memory.delete', ['safe_delete']) === false
        && isToolAllowedByPartnerGroups('work.create', ['safe_delete']) === true
        && isToolAllowedByPartnerGroups('memory.search', ['memory']) === false
        && isToolAllowedByPartnerGroups('memory.search', ['corpus']) === false

      const checks16: Record<string, boolean> = {
        migrationOk16,
        schemaOk16,
        createOk16,
        searchUpdateOk16,
        selfMergeRejected16,
        merge1Mode: merge1_16.undoPayload?.mode === 'created_composite',
        merge1Children: comp1InList?.children?.length === 2 && !listAfterMerge1.items.some((x: any) => x.id === cardA16.id || x.id === cardB16.id),
        merge2Mode: merge2_16.undoPayload?.mode === 'appended_to_composite' && compFullBeforeReorder.children?.length === 3,
        badReorderRejected16,
        verbatimPreserved16,
        deskJoinedVerbatim16,
        reverseSyncWriteOk16,
        reverseSyncCompleteOk16,
        extractUnwrapOk16,
        legacyFilesSafeAfterDelete16,
        bridgesAndToolsOk16,
        deletePolicyAlwaysAsk16,
        studioEffortOk16,
        topicBreakOk16,
        partnerToolGroupsOk16,
      }
      const failed16 = Object.entries(checks16).filter(([, v]) => !v).map(([k]) => k)
      if (failed16.length > 0) err('16 failed checks:', failed16.join(', '))
      await k16.dispose()
      safeRm(root16)
      memDisposedClean16 = !existsSync(root16)
      ok(
        failed16.length === 0 && memDisposedClean16,
        '16 统一记忆内核（延迟建目录/SQLite+MD/老 corpus+works 幂等无损合流/100% 纯物理拼卡-排序-自动解包/案头同源双向回写/跨引擎工具桥接与 dispose 零句柄残留）全部通过'
      )
    } finally {
      await k16.dispose().catch(() => {})
      safeRm(root16)
    }

  } finally {
    await kernel.dispose()
    safeRm(root)
  }
}

main().catch(e => { err(e?.stack || e); process.exit(1) })

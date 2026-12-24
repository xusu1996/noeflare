#!/usr/bin/env node
// noe — headless entry for the Hearth Cordis kernel.
import {homedir, tmpdir} from 'node:os'
import {join} from 'node:path'
import {existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync} from 'node:fs'
import {createKernel} from '../core/kernel.ts'
import {StreamTransport} from '../protocol/rpc.ts'
import {resolveModelProfile} from '../agent/deepseek.ts'
import {isSafeReadOnlyCommand} from '../plugins/research-env.ts'
import {validName, sanitizeFileStem} from '../core/util.ts'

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

const modernSupport = appSupportDir('NoefLare')
const appSupport = modernSupport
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

    // Verify work.delete removes file on disk and clears catalog
    const tempWork: any = await kernel.call('work.create', {spaceId: s.id, title: '待删测试稿', body: '临时内容'})
    const delRes: any = await kernel.call('work.delete', {spaceId: s.id, workId: tempWork.id})
    const afterDel: any = await kernel.call('work.list', {spaceId: s.id})
    ok(delRes.ok && !existsSync(join(space, tempWork.rel)) && !afterDel.items.some((w: any) => w.id === tempWork.id), 'work.delete 彻底删除磁盘文件并清理目录索引')

    // 5. Subagent isolated research delegation
    const subRes = await kernel.ctx.agent.runSubagent({spaceId: s.id, workId: session.workId, task: '核查当前稿件内容'})
    ok(!!subRes.report && subRes.steps >= 1, '独立研究子智能体（Sub-agent）隔离运行并返回结论')

    const fork: any = await kernel.call('session.fork', {spaceId: s.id, sessionId: session.id, uptoSeq: 3})
    const threads: any = await kernel.call('session.list', {spaceId: s.id, workId: session.workId})
    ok(threads.length === 2 && fork.forkOf.sessionId === session.id, '会话分叉，同稿多线程')
    ok(events.some(e => e.method === 'run/tool') && events.some(e => e.method === 'proposal/created') && events.some(e => e.method === 'corpus/changed'), '推送 run/*、proposal/* 与 corpus/changed 通知')
  } finally {
    await kernel.dispose()
    rmSync(root, {recursive: true, force: true})
  }
}

main().catch(e => { err(e?.stack || e); process.exit(1) })

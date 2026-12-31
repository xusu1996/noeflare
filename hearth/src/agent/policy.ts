import {Context, Service} from 'cordis'
import type {ToolContext, ToolDef, PolicyPreset} from './tools.ts'

declare module 'cordis' {
  interface Context {
    policy: Policy
  }
}

export type Decision = 'allow' | 'ask' | 'deny'

export const PRESETS: Record<PolicyPreset, {label: string, description: string}> = {
  suggest: {label: '仅建议', description: '只读分析与对照改稿；新建草稿、修改文件或执行非只读命令需经你确认。已有正文永远只以对照建议呈现。'},
  draft: {label: '工作区自主', description: '当前目录与临时文件放行，可直接新建草稿与衍生稿；跨目录读取、非只读命令与写入语料库均弹窗确认。'},
  managed: {label: '完全权限', description: '自主执行当前目录内的写入与脚本诊断（每次写入均保留快照可回滚）；删稿、高危命令与写入语料库仍受保护。'},
}

const DRAFT_AUTO_ALLOW_WRITES = new Set(['work.create', 'fs.write', 'fs.edit', 'fs.patch'])
const ALWAYS_ASK_TOOLS = new Set(['corpus.add', 'work.delete', 'memory.delete'])

/**
 * Permission presets. Hard rules independent of preset: no tool can delete user works,
 * publish externally, mutate existing manuscript text without going through Proposals,
 * or write new items into the user's Corpus (`corpus.add`) without per-item human approval.
 */
export class Policy extends Service {
  static inject = ['host', 'sessions']
  private sessionGrants = new Map<string, Set<string>>()
  constructor(ctx: Context) { super(ctx, 'policy') }

  grantForSession(sessionId: string, toolName: string) {
    if (!sessionId || !toolName) return
    let set = this.sessionGrants.get(sessionId)
    if (!set) { set = new Set(); this.sessionGrants.set(sessionId, set) }
    set.add(toolName)
  }

  listSessionGrants(sessionId: string): string[] {
    if (!sessionId) return []
    return [...(this.sessionGrants.get(sessionId) || [])]
  }

  clearSessionGrants(sessionId: string) {
    if (!sessionId) return
    this.sessionGrants.delete(sessionId)
  }

  private resolveSessionGrantKey(
    def: ToolDef,
    args: any,
    t: Pick<ToolContext, 'policy' | 'sessionId'> & Partial<Pick<ToolContext, 'spaceId' | 'subagentTmpOnly'>>,
  ): string | null {
    if (ALWAYS_ASK_TOOLS.has(def.name)) return null
    if (def.sessionGrantKey) return def.sessionGrantKey(args, t as ToolContext)
    return def.name
  }

  decide(
    def: ToolDef,
    t: Pick<ToolContext, 'policy' | 'sessionId'> & Partial<Pick<ToolContext, 'spaceId' | 'subagentTmpOnly'>>,
    args?: any,
  ): Decision {
    // Sovereign & destructive actions ALWAYS require per-item human approval card in chat,
    // regardless of preset (suggest / draft / managed) or session grants.
    if (ALWAYS_ASK_TOOLS.has(def.name)) return 'ask'
    // Always evaluate dynamic argument risk checks BEFORE honoring any session-wide grant.
    if (args !== undefined && def.requiresApproval) {
      const needsPrompt = def.requiresApproval(args, t as ToolContext)
      if (needsPrompt) {
        const scopeKey = this.resolveSessionGrantKey(def, args, t)
        if (scopeKey && t.sessionId && this.sessionGrants.get(t.sessionId)?.has(scopeKey)) {
          return 'allow'
        }
        return 'ask'
      }
      if (def.risk === 'read' || def.risk === 'propose' || def.name === 'shell.exec') return 'allow'
      // In-workspace write tools (e.g. fs.write / fs.edit / fs.patch) fall through to preset rules.
    }
    if (def.risk === 'read' || def.risk === 'propose') return 'allow'
    if (t.policy === 'managed') return 'allow'
    if (t.policy === 'draft' && DRAFT_AUTO_ALLOW_WRITES.has(def.name)) return 'allow'
    const scopeKey = args !== undefined ? this.resolveSessionGrantKey(def, args, t) : def.name
    if (scopeKey && t.sessionId && this.sessionGrants.get(t.sessionId)?.has(scopeKey)) {
      return 'allow'
    }
    return 'ask'
  }

  /** Fail-closed: no answer, timeout, or disconnected UI means deny. Every decision is audited. */
  async authorize(def: ToolDef, args: any, t: ToolContext, callId?: string) {
    const decision = this.decide(def, t, args)
    if (decision === 'allow') return true
    if (decision === 'deny') return false
    // Delegated subagents have no interactive session UI: fail closed immediately on 'ask' instead of hanging.
    if (t.subagentTmpOnly) return false
    // Background dispatched `task_run` workers also have no foreground chat UI: never hijack the user's
    // screen with surprise approval modals from an invisible background task.
    if (t.sessionId) {
      const sess = await this.ctx.sessions.read(t.spaceId, t.sessionId).catch(() => null)
      if (sess?.header?.kind === 'task_run') {
        if (t.policy === 'managed' && (def.name === 'fs.list' || def.name === 'fs.read' || def.name === 'fs.search')) {
          return true
        }
        return false
      }
    }
    const scopeKey = this.resolveSessionGrantKey(def, args, t)
    const answer = await this.ctx.host.ask('approval', {
      sessionId: t.sessionId, runId: t.runId, spaceId: t.spaceId, tool: def.name, callId,
      summary: def.summarize?.(args, null) || def.name, args, preset: t.policy,
      allowSession: scopeKey !== null,
      ...(scopeKey ? {sessionGrantScope: scopeKey} : {}),
    }, t.signal)
    const rawVerdict = typeof answer === 'string' ? answer : answer?.decision
    const allowSession = rawVerdict === 'allow_session'
    if (allowSession && scopeKey && t.sessionId) {
      this.grantForSession(t.sessionId, scopeKey)
    }
    const verdict = rawVerdict === 'allow' || allowSession ? 'allow' : answer === null || answer === undefined ? 'timeout' : 'deny'
    if (t.sessionId) {
      await this.ctx.sessions.append(t.spaceId, t.sessionId, [{type: 'approval', approvalId: callId || '', tool: def.name, decision: verdict}]).catch(() => {})
    }
    return verdict === 'allow'
  }
}

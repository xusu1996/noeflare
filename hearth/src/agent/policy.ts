import {Context, Service} from 'cordis'
import type {ToolContext, ToolDef, PolicyPreset} from './tools.ts'

declare module 'cordis' {
  interface Context {
    policy: Policy
  }
}

export type Decision = 'allow' | 'ask' | 'deny'

export const PRESETS: Record<PolicyPreset, {label: string, description: string}> = {
  suggest: {label: '建议模式', description: '可以读取和提出修改建议；新建草稿、修改文件或执行非只读命令需经你确认。已有正文永远只以对照建议呈现。'},
  draft: {label: '协作模式', description: '可以直接新建草稿、衍生稿与收录更新语料；移动文件、跨出工作区读取或执行非只读命令仍会征求确认。'},
  managed: {label: '自主模式', description: '可以直接执行工作区内的写入与诊断操作（每次写入均保留快照可回滚）；跨出工作区的高风险操作仍受保护。'},
}

const DRAFT_AUTO_ALLOW_WRITES = new Set(['work.create', 'corpus.add', 'corpus.update', 'fs.write', 'fs.edit', 'fs.patch'])

/**
 * Permission presets. Hard rule independent of preset: no tool can delete user works,
 * publish externally, or mutate existing manuscript text without going through Proposals.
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
    if (def.sessionGrantKey) return def.sessionGrantKey(args, t as ToolContext)
    return def.name
  }

  decide(
    def: ToolDef,
    t: Pick<ToolContext, 'policy' | 'sessionId'> & Partial<Pick<ToolContext, 'spaceId' | 'subagentTmpOnly'>>,
    args?: any,
  ): Decision {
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

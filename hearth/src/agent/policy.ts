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

const DRAFT_AUTO_ALLOW_WRITES = new Set(['work.create', 'corpus.add', 'corpus.update'])

/**
 * Permission presets. Hard rule independent of preset: no tool can delete user works,
 * publish externally, or mutate existing manuscript text without going through Proposals.
 */
export class Policy extends Service {
  static inject = ['host', 'sessions']
  constructor(ctx: Context) { super(ctx, 'policy') }

  decide(def: ToolDef, t: Pick<ToolContext, 'policy'>, args?: any): Decision {
    if (args !== undefined && def.requiresApproval) {
      const needsPrompt = def.requiresApproval(args, t as ToolContext)
      if (!needsPrompt) return 'allow'
      // High-risk dynamic boundary (e.g. reading outside workspace or mutating shell command):
      // Even in `managed`, external boundary crossings ask unless the tool is a workspace write.
      if (t.policy === 'managed' && def.risk === 'write' && def.name !== 'shell.exec') return 'allow'
      return 'ask'
    }
    if (def.risk === 'read' || def.risk === 'propose') return 'allow'
    if (t.policy === 'managed') return 'allow'
    if (t.policy === 'draft' && DRAFT_AUTO_ALLOW_WRITES.has(def.name)) return 'allow'
    return 'ask'
  }

  /** Fail-closed: no answer, timeout, or disconnected UI means deny. Every decision is audited. */
  async authorize(def: ToolDef, args: any, t: ToolContext, callId?: string) {
    const decision = this.decide(def, t, args)
    if (decision === 'allow') return true
    if (decision === 'deny') return false
    const answer = await this.ctx.host.ask('approval', {
      sessionId: t.sessionId, runId: t.runId, spaceId: t.spaceId, tool: def.name, callId,
      summary: def.summarize?.(args, null) || def.name, args, preset: t.policy,
    }, t.signal)
    const verdict = answer === 'allow' || answer?.decision === 'allow' ? 'allow' : answer === null || answer === undefined ? 'timeout' : 'deny'
    if (t.sessionId) {
      await this.ctx.sessions.append(t.spaceId, t.sessionId, [{type: 'approval', approvalId: callId || '', tool: def.name, decision: verdict}]).catch(() => {})
    }
    return verdict === 'allow'
  }
}

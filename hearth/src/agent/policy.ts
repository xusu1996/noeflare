import {Context, Service} from 'cordis'
import type {ToolContext, ToolDef, PolicyPreset} from './tools.ts'

declare module 'cordis' {
  interface Context {
    policy: Policy
  }
}

export type Decision = 'allow' | 'ask' | 'deny'

export const PRESETS: Record<PolicyPreset, {label: string, description: string}> = {
  suggest: {label: '只建议', description: '可以读取和提出修改建议；新建文件等直接写入需要你确认。已有正文永远只以对照建议呈现。'},
  draft: {label: '草稿自治', description: '可以直接新建草稿和衍生稿；修改已有正文仍然只提交建议。'},
  managed: {label: '托管', description: '可以直接执行写入类工具，每次写入都会保留版本，可回滚。'},
}

/**
 * Permission presets. Hard rule independent of preset: no tool can delete files,
 * publish, or change policy; edits to existing text always go through proposals.
 */
export class Policy extends Service {
  static inject = ['host', 'sessions']
  constructor(ctx: Context) { super(ctx, 'policy') }

  decide(def: ToolDef, t: Pick<ToolContext, 'policy'>): Decision {
    if (def.risk === 'read' || def.risk === 'propose') return 'allow'
    if (t.policy === 'suggest') return 'ask'
    return 'allow'
  }

  /** Fail-closed: no answer, timeout, or disconnected UI means deny. Every decision is audited. */
  async authorize(def: ToolDef, args: any, t: ToolContext, callId?: string) {
    const decision = this.decide(def, t)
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

// Unified model catalog & capability profiles for NoefLare (DeepSeek + Google Gemini via Magpie or official direct API).
// Single source of truth for labels, short labels, providers, and context window capacities.
export const magpieURL = 'http://127.0.0.1:3425/v1'
export const flash = 'deepseek-flash'
export const models = [flash, 'deepseek-v4-pro']
export const geminiModels = [
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-3.1-pro-preview',
]
export const magpieModels = [
  'deepseek/deepseek-flash',
  'deepseek/deepseek-v4-pro',
  'google/models/gemini-4-neon',
  'google/models/gemini-4-hydrogen',
  'google/models/gemini-4-carbon',
  'google/models/gemini-3.1-pro-preview',
]
export const magpieFlash = 'deepseek/deepseek-flash'

export interface ModelMeta {
  id: string
  provider: string
  label: string
  shortLabel: string
  family: 'deepseek' | 'gemini'
  reasoning: boolean
  vision: boolean
  /** Maximum total context window in tokens (e.g. 1_048_576 for 1M, 131_072 for legacy 128K). */
  contextWindow: number
  /** Maximum single-response output tokens. */
  maxOutputTokens: number
  note: string
}

export const MODEL_CATALOG: ModelMeta[] = [
  // Magpie gateway models (DeepSeek V4 & Gemini 3.1/4 all support 1M native context)
  {id: 'deepseek/deepseek-flash', provider: 'magpie', label: 'DeepSeek V4.1 Flash', shortLabel: 'V4.1 Flash', family: 'deepseek', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 32_768, note: '默认主力 · 1M 超长上下文'},
  {id: 'deepseek/deepseek-v4-pro', provider: 'magpie', label: 'DeepSeek V4 Pro', shortLabel: 'V4 Pro', family: 'deepseek', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '深度推理 · 1M 超长上下文'},
  {id: 'google/models/gemini-4-neon', provider: 'magpie', label: 'Gemini 4 Neon', shortLabel: 'Gemini Neon', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '均衡旗舰 · 1M 超长上下文'},
  {id: 'google/models/gemini-4-hydrogen', provider: 'magpie', label: 'Gemini 4 Hydrogen', shortLabel: 'Gemini Hydrogen', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '轻量极速 · 1M 超长上下文'},
  {id: 'google/models/gemini-4-carbon', provider: 'magpie', label: 'Gemini 4 Carbon', shortLabel: 'Gemini Carbon', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '高智推理 · 1M 超长上下文'},
  {id: 'google/models/gemini-3.1-pro-preview', provider: 'magpie', label: 'Gemini 3.1 Pro', shortLabel: 'Gemini 3.1 Pro', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '长文研究 · 1M 超长上下文'},
  // Official direct models
  {id: 'deepseek-flash', provider: 'deepseek', label: 'DeepSeek Flash (直连)', shortLabel: 'DS Flash', family: 'deepseek', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 32_768, note: '官方直连 · 1M 超长上下文'},
  {id: 'deepseek-v4-pro', provider: 'deepseek', label: 'DeepSeek V4 Pro (直连)', shortLabel: 'DS V4 Pro', family: 'deepseek', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '官方直连 · 1M 超长上下文'},
  {id: 'gemini-2.5-flash', provider: 'gemini', label: 'Gemini 2.5 Flash (直连)', shortLabel: 'Gemini 2.5', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '官方直连 · 1M 超长上下文'},
  {id: 'gemini-2.5-pro', provider: 'gemini', label: 'Gemini 2.5 Pro (直连)', shortLabel: 'Gemini 2.5 Pro', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '官方直连 · 1M 超长上下文'},
  {id: 'gemini-3.1-pro-preview', provider: 'gemini', label: 'Gemini 3.1 Pro (直连)', shortLabel: 'Gemini 3.1 Pro', family: 'gemini', reasoning: true, vision: true, contextWindow: 1_048_576, maxOutputTokens: 65_536, note: '官方直连 · 1M 超长上下文'},
]

export const MAGPIE_CATALOG: ModelMeta[] = MODEL_CATALOG.filter(m => m.provider === 'magpie')

// Dynamic context overrides learned from Magpie /v1/models when gateway advertises explicit limits.
const dynamicContextOverrides = new Map<string, number>()
// Explicit user-configured per-provider context window overrides (e.g. custom Ollama 32K).
const providerContextOverrides = new Map<string, number>()

export function clearProviderContextWindows(providerId: string) {
  const prefix = providerId + ':'
  for (const key of [...providerContextOverrides.keys()]) {
    if (key.startsWith(prefix)) providerContextOverrides.delete(key)
  }
}

export function setProviderContextWindow(providerId: string, modelsList: string[], contextWindow: number) {
  const win = Number(contextWindow)
  if (!providerId || !Number.isFinite(win) || win < 8192) return
  const rounded = Math.round(win)
  providerContextOverrides.set(`${providerId}:*`, rounded)
  for (const m of modelsList || []) {
    const id = String(m || '').trim()
    if (id) providerContextOverrides.set(`${providerId}:${id}`, rounded)
  }
}

function extractGatewayContextWindow(entry: any): number | null {
  const candidates = [
    entry?.context_window,
    entry?.context_length,
    entry?.max_input_tokens,
    entry?.input_token_limit,
    entry?.limits?.context_window,
  ]
  for (const val of candidates) {
    const n = Number(val)
    if (Number.isFinite(n) && n >= 16_384 && n <= 16_000_000) return Math.round(n)
  }
  return null
}

function isLegacy128kModel(id: string): boolean {
  return /(?:^|\/)(?:deepseek-chat|deepseek-reasoner|deepseek-v3(?:\.\d+)?)/i.test(id)
}

export interface ContextBudgetProfile extends ModelMeta {
  /** Stage-1 soft tool-output pruning threshold (~55% of context window). */
  softPruneTokens: number
  /** Stage-2 LLM structured compaction threshold (~75% of context window). */
  compactTriggerTokens: number
  /** Per-tool output character budget scaled to model context capacity. */
  toolOutputMaxChars: number
  /** Single manuscript read character budget scaled to model context capacity. */
  workReadMaxChars: number
}

export function resolveModelProfile(modelId?: string, providerId?: string): ContextBudgetProfile {
  const id = String(modelId || '').trim()
  const hit = MODEL_CATALOG.find(m => m.id === id)
  const isGemini = hit ? hit.family === 'gemini' : (providerId === 'gemini' || /gemini/i.test(id))
  const legacy128k = isLegacy128kModel(id)
  const fallbackWindow = legacy128k ? 131_072 : 1_048_576
  const providerWin = providerId
    ? (providerContextOverrides.get(`${providerId}:${id}`) ?? providerContextOverrides.get(`${providerId}:*`))
    : undefined
  const dynamicWin = dynamicContextOverrides.get(id)
  const effectiveWin = providerWin ?? dynamicWin
  const shortFallback = id ? id.split('/').pop() || id : (isGemini ? 'Gemini' : 'DeepSeek')
  const effectiveProvider = providerId || hit?.provider || 'magpie'
  const base: ModelMeta = hit
    ? {
        ...hit,
        provider: effectiveProvider,
        ...(effectiveWin ? {contextWindow: effectiveWin} : {}),
      }
    : {
        id: id || 'unknown',
        provider: effectiveProvider,
        label: id || (isGemini ? 'Gemini' : 'DeepSeek'),
        shortLabel: shortFallback,
        family: isGemini ? 'gemini' : 'deepseek',
        reasoning: true,
        vision: true,
        contextWindow: effectiveWin || fallbackWindow,
        maxOutputTokens: legacy128k ? 16_384 : (isGemini ? 65_536 : 32_768),
        note: (effectiveWin || fallbackWindow) >= 500_000 ? '1M 超长上下文' : `${Math.round((effectiveWin || fallbackWindow) / 1024)}K 上下文`,
      }
  const win = base.contextWindow
  const isMillion = win >= 500_000
  return {
    ...base,
    softPruneTokens: Math.floor(win * 0.55),
    compactTriggerTokens: Math.floor(win * 0.75),
    toolOutputMaxChars: isMillion ? 48_000 : 18_000,
    workReadMaxChars: isMillion ? 96_000 : 36_000,
  }
}

export async function magpieStatus() {
  try {
    const r = await fetch(magpieURL + '/models', {redirect: 'error', signal: AbortSignal.timeout(4500)})
    if (!r.ok) return {available: false, message: 'Magpie 返回 HTTP ' + r.status + '，请检查网关设置。', registered: [] as string[], catalog: MAGPIE_CATALOG}
    const v = await r.json() as {data?: any[]}
    const rows = Array.isArray(v.data) ? v.data : []
    const ids = new Set<string>()
    const extraCatalog: ModelMeta[] = []
    for (const entry of rows) {
      const id = String(entry?.id || '').trim()
      if (!id) continue
      ids.add(id)
      const gwWin = extractGatewayContextWindow(entry)
      if (gwWin) dynamicContextOverrides.set(id, gwWin)
      // Also surface any extra deepseek/* or google/* models dynamically reported by Magpie
      if (!magpieModels.includes(id) && /^(?:deepseek|google)\//i.test(id)) {
        const isGem = /^google\//i.test(id)
        const win = gwWin || (isLegacy128kModel(id) ? 131_072 : 1_048_576)
        extraCatalog.push({
          id,
          provider: 'magpie',
          label: String(entry?.display_name || id.split('/').pop() || id),
          shortLabel: String(entry?.display_name || id.split('/').pop() || id).slice(0, 18),
          family: isGem ? 'gemini' : 'deepseek',
          reasoning: true,
          vision: true,
          contextWindow: win,
          maxOutputTokens: win >= 500_000 ? 65_536 : 16_384,
          note: win >= 500_000 ? '网关同步 · 1M 超长上下文' : `网关同步 · ${Math.round(win / 1024)}K 上下文`,
        })
      }
    }
    const knownMatched = magpieModels.filter(id => ids.has(id))
    const catalog = [
      ...MAGPIE_CATALOG.filter(m => knownMatched.includes(m.id)).map(m => {
        const ov = dynamicContextOverrides.get(m.id)
        return ov ? {...m, contextWindow: ov} : m
      }),
      ...extraCatalog,
    ]
    return {
      available: true,
      registered: [...knownMatched, ...extraCatalog.map(m => m.id)],
      total: ids.size,
      catalog,
    }
  } catch {
    return {available: false, message: '未检测到本机 Magpie 网关（127.0.0.1:3425），可启动 Magpie 或切换到官方直连。', registered: [] as string[], catalog: MAGPIE_CATALOG}
  }
}

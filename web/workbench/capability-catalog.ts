/**
 * Susie Canonical Capability & Partner Permission Catalog
 * (`web/workbench/capability-catalog.ts`)
 *
 * Single source of truth powering BOTH:
 * 1. Global Built-in Capabilities Illustrated Center (`ToolsRuntimePanel.jsx` -> WeType-style cards)
 * 2. Per-Partner Capability & Permission Equipment Assembly (`PartnersWorkspaceView.tsx`)
 */

export type BuiltinFeatureSection = '创作与排版' | '记忆与捕捉' | '协同与护栏'
export type BuiltinFeatureVisualKind =
  | 'slash'
  | 'mention'
  | 'selection'
  | 'capture'
  | 'merge'
  | 'shield'
  | 'publish'

export interface BuiltinFeatureSpec {
  id: string
  section: BuiltinFeatureSection
  title: string
  trigger: string
  desc: string
  visual: BuiltinFeatureVisualKind
  /** Optional permission key in `settings.permissions` toggled directly from the card */
  permissionKey?: 'allowCorpusSearch' | 'allowWebSearch' | 'allowWebPageContext'
  /** Optional special control rendered in card footer */
  controlKind?: 'studio_effort' | 'screen_capture' | 'always_on'
}

export const BUILTIN_FEATURE_SECTIONS: BuiltinFeatureSection[] = [
  '创作与排版',
  '记忆与捕捉',
  '协同与护栏',
]

export const BUILTIN_FEATURES_CATALOG: BuiltinFeatureSpec[] = [
  {
    id: 'slash_studio',
    section: '创作与排版',
    title: '斜杠指令与图文视频混排',
    trigger: '输入 /',
    desc: '在创作台正文输入「/」即可唤出原生积木菜单：AI 原地生成、插入本地图片与 MP4/MOV 视频块、表格、提示框与代码块，存盘保持纯净 Markdown。',
    visual: 'slash',
    controlKind: 'always_on',
  },
  {
    id: 'at_memory',
    section: '创作与排版',
    title: '随时 @ 调取记忆流',
    trigger: '输入 @',
    desc: '在创作台或对话中输入「@」即时检索你的统一记忆流，选中文本、图片或视频记忆卡片直接原位插入，绝不污染内部引文记号。',
    visual: 'mention',
    permissionKey: 'allowCorpusSearch',
  },
  {
    id: 'selection_ai',
    section: '创作与排版',
    title: '划词锁定微改写与扩写',
    trigger: '划选词句',
    desc: '划选任意单词或句子后，原位锁定高亮并呼出浮窗做精准改写或清单扩写；支持一键替换与 ⌘Z 单步撤销，无状态调用零本地日志残留。',
    visual: 'selection',
    controlKind: 'studio_effort',
  },
  {
    id: 'screen_capture',
    section: '记忆与捕捉',
    title: '全局屏幕捕捉直入记忆流',
    trigger: '⌥⇧S / Ctrl+Shift+S',
    desc: '在任意桌面软件、网页或 PDF 上按下全局快捷键，离线 OCR 划词或整图截屏直接沉淀为你的记忆流卡片。',
    visual: 'capture',
    controlKind: 'screen_capture',
  },
  {
    id: 'card_merge',
    section: '记忆与捕捉',
    title: '记忆卡片物理拖拽融合',
    trigger: '拖拽叠放',
    desc: '像 iOS 桌面合拢图标一样，将两张记忆卡拖拽叠放即可无损拼合为乐高组合卡，100% 保留原始字句、零 AI 改写，且随时可拆解还原。',
    visual: 'merge',
    controlKind: 'always_on',
  },
  {
    id: 'safe_guard',
    section: '协同与护栏',
    title: '对照改稿与一键确认删稿',
    trigger: '强制确认卡',
    desc: '伙伴修改已有稿件强制走对照审阅（work.propose），删除稿件或记忆卡片强制在对话中弹出逐条一键确认卡并移入系统废纸篓。',
    visual: 'shield',
    controlKind: 'always_on',
  },
  {
    id: 'clean_publish',
    section: '协同与护栏',
    title: '多平台纯净草稿分发',
    trigger: '创作台 → 分发',
    desc: '自动剥离内部引用标记并适配 8 大内容平台排版，半自动填入草稿箱，绝不越权代你点击发布按钮。',
    visual: 'publish',
    controlKind: 'always_on',
  },
]

export type PartnerCapabilityCategory = '内容与记忆' | '调研与分发' | '系统与自动化'

export interface PartnerCapabilityGroupSpec {
  id: 'memory' | 'works' | 'safe_delete' | 'web' | 'browser' | 'shell' | 'automation'
  category: PartnerCapabilityCategory
  label: string
  hint: string
  legacyAlias?: string
  safetyBadge?: string
}

export const PARTNER_CAPABILITY_CATEGORIES: PartnerCapabilityCategory[] = [
  '内容与记忆',
  '调研与分发',
  '系统与自动化',
]

export const PARTNER_CAPABILITY_GROUPS: PartnerCapabilityGroupSpec[] = [
  {
    id: 'memory',
    category: '内容与记忆',
    label: '记忆流读写与引文核验',
    hint: '检索统一记忆流卡片、读取全文与子块，经你确认后沉淀新记忆与核对原话',
    legacyAlias: 'corpus',
  },
  {
    id: 'works',
    category: '内容与记忆',
    label: '创作台立项与对照改稿',
    hint: '在创作台新建草稿、衍生多形态子页与提交对照修改建议（work.propose）',
  },
  {
    id: 'safe_delete',
    category: '内容与记忆',
    label: '删除稿件与记忆（需确认卡）',
    hint: '允许发起删稿或删记忆请求，每次均强制在对话弹出逐条确认卡并移入废纸篓',
    safetyBadge: '强制确认',
  },
  {
    id: 'web',
    category: '调研与分发',
    label: '全网搜索与网页抓取',
    hint: '检索实时公开资讯与提取网页结构化正文',
  },
  {
    id: 'browser',
    category: '调研与分发',
    label: '内置浏览器与草稿填充',
    hint: '在右侧面板预览可视化产物、读取当前网页与多平台草稿箱半自动填充',
  },
  {
    id: 'shell',
    category: '系统与自动化',
    label: '本机参考文件与沙箱终端',
    hint: '在当前工作目录查阅参考文件并在系统沙箱保护下执行诊断脚本',
  },
  {
    id: 'automation',
    category: '系统与自动化',
    label: '定时后台巡检任务',
    hint: '创建与管理周期性后台信息巡检任务并投递至收件箱',
  },
]

export function isPartnerGroupEnabled(disabledGroups: string[] | undefined, groupId: string): boolean {
  if (!Array.isArray(disabledGroups) || disabledGroups.length === 0) return true
  const set = new Set(disabledGroups)
  if (set.has(groupId)) return false
  const spec = PARTNER_CAPABILITY_GROUPS.find(g => g.id === groupId)
  if (spec?.legacyAlias && set.has(spec.legacyAlias)) return false
  return true
}

export function togglePartnerGroupList(
  disabledGroups: string[] | undefined,
  groupId: string,
  enabled: boolean,
): string[] {
  const set = new Set(Array.isArray(disabledGroups) ? disabledGroups : [])
  const spec = PARTNER_CAPABILITY_GROUPS.find(g => g.id === groupId)
  if (enabled) {
    set.delete(groupId)
    if (spec?.legacyAlias) set.delete(spec.legacyAlias)
  } else {
    set.add(groupId)
    if (spec?.legacyAlias) set.delete(spec.legacyAlias)
  }
  return [...set].sort()
}

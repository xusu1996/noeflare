/**
 * Single-Source Structured Changelog Registry (`web/workbench/changelog.ts`).
 *
 * Consumed by `ReleaseNotesModal` and `SettingsAboutTab`.
 * When a new release is cut, prepend one entry here (or merge live GitHub Release
 * notes at runtime via `mergeLiveReleaseNotes`).
 */

export interface ReleaseNoteCategory {
  id: string
  emoji: string
  title: string
  body: string
}

export interface ReleaseNoteEntry {
  version: string
  date: string
  summary: string
  sections: ReleaseNoteCategory[]
}

export const CHANGELOG_RELEASES: ReleaseNoteEntry[] = [
  {
    version: '1.0.048',
    date: '2026年12月30日',
    summary: 'Susie 迎来宿主化架构大版本升级：打通多执行引擎、统一多标签右侧工具箱、回归专注创作台，并全面焕新视觉层次、官方模型选择器与四季情绪点缀。',
    sections: [
      {
        id: 'host-engines',
        emoji: '🧩',
        title: '通用多智能体宿主与持久化工作区',
        body: 'Hearth 内核升级至 v0.6.019，原生支持可插拔执行引擎（Hearth / Codex / Antigravity / DeepSeek Harness）与宿主 MCP 桥；对话支持「临时空间（删对话自动清理）」与无限本机工作区持久化管理，默认采用「工作区自主」权限策略，新建目录前向统一为 .susie。',
      },
      {
        id: 'studio',
        emoji: '✍️',
        title: '创作台回归、专注模式与三阶画布视觉',
        body: '左侧窄轨重构为「对话 / 创作台｜语料库 / 作品库｜伙伴 / 插件」三段式布局，全站升级三阶色深与纯白悬浮圆角页块。创作台内置可折叠案头栏（正在打磨 / 暂时搁置 / 最近交付）、衍生子页去重树与一键专注模式（⇧⌘F / Esc）；全局接入零闪屏 Motion 12 弹性收放动效。',
      },
      {
        id: 'toolbox-inbox',
        emoji: '🧰',
        title: '右侧可钉选工具箱、统一多标签与纯净事件信箱',
        body: '右侧新增可钉选「工具箱」，将「内置浏览器」「多伙伴时间线」「会话文件」与「产物预览」统一整合至同一套多标签工作台；「收件箱」独立承接异步事项、改稿待审与消息通知；语料库坚持人类主权护栏，写入语料始终需作者确认。',
      },
      {
        id: 'composer-seasonal',
        emoji: '✨',
        title: '官方品牌模型选择器、伙伴/插件独立工作台与季节性点缀',
        body: '对话输入框大幅瘦身，内置官方矢量品牌图标与后端动态驱动的行内推理强度滑条（一步选模型 + 调强度）；伙伴管理与插件扩展升级为独立工作台；新增超轻量「季节性点缀」（冬日微雪与窗霜，可在设置 → 外观中切换或关闭），并补齐关于页、更新公告与升级进度幕布。',
      },
    ],
  },
  {
    version: '1.0.047',
    date: '2026年12月29日',
    summary: '统一全站设置页布局栅格与弹窗宽度规范，优化多端稳定性。',
    sections: [
      {
        id: 'settings-grid',
        emoji: '📐',
        title: '设置页统一栅格与无跳变切换',
        body: '统一所有设置页签为 820px 基准宽度，消除切换页签时的横向跳动并优化各项卡片间距。',
      },
    ],
  },
  {
    version: '1.0.046',
    date: '2026年12月29日',
    summary: '完善 Susie 品牌视觉与系统外观体验，新增第三套水墨启动画面插件并修复多处 macOS 窗口细节。',
    sections: [
      {
        id: 'splash',
        emoji: '🎨',
        title: '模块化启动画面与角色头像',
        body: '新增「捧火映光」第三套启动画面插件，支持浅色 / 深色 / 跟随系统主题平滑切换，修复 Dock 标题、侧栏折叠闪烁与弹窗高度锁定问题。',
      },
    ],
  },
  {
    version: '1.0.042',
    date: '2026年12月28日',
    summary: '引入零依赖静默自动更新引擎，支持 macOS Squirrel.Mac 与 Windows NSIS 一键校验升级。',
    sections: [
      {
        id: 'updater',
        emoji: '🚀',
        title: '自动检查与安全校验升级',
        body: '内置 GitHub Releases 版本检测、SHA-256 完整性校验与安装包静默准备，覆盖升级时完整保留本地文稿、语料库与伙伴配置。',
      },
    ],
  },
]

export function normalizeVersionTag(raw?: string): string {
  return String(raw || '').trim().replace(/^v/i, '')
}

/**
 * Optionally prepend live GitHub Release notes when `updateState` carries a newer
 * release not yet listed in the bundled static changelog.
 */
export function buildChangelogList(updateState?: {
  currentVersion?: string
  latestVersion?: string
  notes?: string
  publishedAt?: string
  status?: string
} | null): ReleaseNoteEntry[] {
  const list = [...CHANGELOG_RELEASES]
  const latest = normalizeVersionTag(updateState?.latestVersion)
  const notes = String(updateState?.notes || '').trim()
  if (latest && notes && !list.some(r => normalizeVersionTag(r.version) === latest)) {
    const dt = updateState?.publishedAt ? new Date(updateState.publishedAt) : null
    const dateStr = dt && !Number.isNaN(dt.getTime())
      ? `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日`
      : '最新发布'
    list.unshift({
      version: latest,
      date: dateStr,
      summary: '检测到新的远端发布版本，以下为本次发布说明：',
      sections: [
        {
          id: 'live-release',
          emoji: '✨',
          title: `v${latest} 更新详情`,
          body: notes,
        },
      ],
    })
  }
  return list
}

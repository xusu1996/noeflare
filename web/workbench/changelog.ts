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
    version: '1.0.052',
    date: '2026年12月31日',
    summary: '热修复：补回 P0-1 清理旧版样式表时遗漏迁移的 #gallerySlot 全宽弹性舞台规则，恢复记忆流、数据与自动化页 100% 全画布布局。',
    sections: [
      {
        id: 'gallery-slot-hotfix',
        emoji: '🛠️',
        title: '记忆流 / 数据 / 自动化全宽画布修复',
        body: '将承载记忆流、数据中心与自动化页的主舞台容器 #gallerySlot（flex: 1）及自动化页、文件夹移动弹窗共享样式迁入 app.css 与 overlays.css，彻底消除页面宽度塌缩为左侧单列的问题。',
      },
    ],
  },
  {
    version: '1.0.051',
    date: '2026年12月31日',
    summary: 'P0-1 架构大瘦身与核心体验加固：清理近万行 V1 僵尸代码、所有捕捉/IM 入口单轨直写记忆流、修复屏幕捕捉支持拍摄本软件窗口，并全面升级断点续传更新器与更新公告排版。',
    sections: [
      {
        id: 'p0-cleanup',
        emoji: '🧹',
        title: 'P0-1 近万行僵尸代码清零与记忆流单轨直写',
        body: 'Hearth 内核升级至 v0.6.022，彻底移除 8 个已废弃的 V1 原料库/作品库/页内抽屉前端组件与样式表（减重约 9,757 行）。全局屏幕捕捉、内置浏览器划词、产物保存与微信/飞书 IM 机器人入站消息全部收口直写统一记忆流（~/Documents/Susie/记忆/*.md），支持自动去重与 ⌘Z 撤销。',
      },
      {
        id: 'capture-self',
        emoji: '📸',
        title: '屏幕捕捉支持拍摄 Susie 本身窗口并提速 150ms',
        body: '修复 macOS 与 Windows 在触发 ⌥⇧S / Alt+Shift+S 屏幕捕捉时强制隐藏并排除 Susie 主窗口导致无法拍到软件内图文与网页的问题，同时去掉多余隐藏等待，捕捉响应更快。',
      },
      {
        id: 'resilient-updater',
        emoji: '🚀',
        title: '更新器支持 HTTP Range 断点续传与 Markdown 美化渲染',
        body: '将更新下载由固定总超时升级为 75 秒无字节停滞看门狗 + 失败保留 .part 断点续传 + 自动重试，彻底解决大安装包网络波动中断后从头重下的痛点；更新弹窗接入 Markdown 排版渲染与清晰中文错误提示。',
      },
    ],
  },
  {
    version: '1.0.050',
    date: '2026年12月31日',
    summary: 'Susie V2 宿主层与记忆流大版本焕新：合流统一记忆流与物理乐高拼卡、升级 Telegram 式连续对话与右舱全画布、补齐创作台图文视频混排与 @ 调取，全面落地全局液态玻璃与微信输入法级白瓷能力中心。',
    sections: [
      {
        id: 'memory-stream',
        emoji: '🧠',
        title: '统一记忆流（Memory Stream）与物理乐高拼卡',
        body: 'Hearth 内核升级至 v0.6.021，原「原料库」与「作品库」无损合流为纯白画布「记忆流」（SQLite FTS5 + 本地 Markdown 双引擎）。支持随手闪念、多模态图文音视频收录、下滑即浮现的 MyMind 风格液态玻璃悬浮搜索胶囊（努力回想……）、iOS 式物理拖拽叠放组合与预览灯箱原生图片/视频播放；全局搜索快捷键 ⌥⇧L 直达记忆流检索。',
      },
      {
        id: 'dialogue-fullscreen',
        emoji: '💬',
        title: '拟人化连续对话流与右舱 100% 全画布沉浸模式',
        body: '左二栏升级为 Telegram 式扁平伙伴通讯录与永久连续分页对话流，新增「新起话头」水下软切分与旧思考链无损瘦身（严守会话压缩不污染记忆流边界）。对话气泡彻底去调试化（去除模型硬件尾标与纯聊耗时折叠条、操作栏默认静默悬停渐显）；右侧浏览器与后台任务工作台支持一键全画布沉浸展开（Esc 退出）与单次聚焦查看现场。',
      },
      {
        id: 'studio-media',
        emoji: '✍️',
        title: '专注创作台图文视频积木与 @ 原位调取记忆',
        body: '新增模块化 ImageBlock / VideoBlock 媒体节点与纯 Markdown 视频无损读写，创作台顶栏极简瘦身；输入「@」可直接检索并原位插入记忆流中的文本、图片与视频卡片。新增「划词改写与 / 生成思考力度」（默认轻度秒出、无状态零本地日志残留）以及删稿/删记忆逐条强制一键确认护栏。',
      },
      {
        id: 'liquid-glass-wetype',
        emoji: '✨',
        title: '真·全局液态玻璃、正交「能力」架构与白瓷微缩图鉴',
        body: '全站升级 Phosphor 多字重语义图标与 Apple 液态玻璃胶囊按钮/分段器；左侧「插件」正交重构为「能力」（内置能力 / MCP / Skills / IM 机器人 / 多平台分发），去伪概念统一行业原名。落地微信输入法级冷灰滚动井与无边框纯白白瓷卡片、7 组无文字微缩 UI 示意图、伙伴分类权限装备栏，以及外观设置中的可视化主题选择卡与实时正文排版预览。',
      },
    ],
  },
  {
    version: '1.0.049',
    date: '2026年12月31日',
    summary: '升级自媒体创作者完整闭环（原料 → 作品 → 数据）：上线多模态原料库、双栏作品预览、全网渠道数据账本与高密度封面墙，并建立防漂移视觉令牌门禁与全站交互体验加固。',
    sections: [
      {
        id: 'creator-loop',
        emoji: '🗂️',
        title: '原料 · 作品 · 数据三段式创作闭环与统一本地存储',
        body: 'Hearth 内核升级至 v0.6.020，推出可插拔统一本地总空间（默认 ~/Documents/Susie，按需懒建 原料/ 与 作品/ 子目录，零预建空文件夹）。语料库升级为 5 分类流式「原料库」（语料 / 图料 / 视频 / 音频 / 其他）；「作品库」采用平铺独立作品与系列归属，新增左阅览右属性双栏详情页；左侧窄轨与 7 大模块统一 240px 可折叠二级侧边栏。',
      },
      {
        id: 'media-data',
        emoji: '📊',
        title: '渠道数据账本、单链接 AI 识别与抖音级高密度封面墙',
        body: '新增外挂式 SQLite 渠道账本（media-os.sqlite）与「数据」工作台，支持粘贴单链接由 AI 自动识别账号信息、每日静默低风控串行同步与线上内容永久沉淀；推出抖音/小红书 3:4 竖版 5–6 列与 B 站/YouTube 16:10 横版高密度封面墙，按平台智能匹配默认视图，并升级「最大同类卡片群」提取算法与启动旧库自动自净。',
      },
      {
        id: 'design-system',
        emoji: '🎨',
        title: '防漂移视觉令牌体系、统一动效与零阻力入座',
        body: '收敛全站 5 阶表面与状态令牌至单一数据源并建立编译期 CSS 防漂移门禁（DESIGN.md），恢复纯白数据画布并优化深色主题品牌对比度；移除冗余的第二步文件夹绑定弹窗实现一步无感入座；内置「渠道数据采集」权限开关至插件与工具中心。',
      },
      {
        id: 'polish-fixes',
        emoji: '🛠️',
        title: '弹窗点击根治与多平台采集精度全面加固',
        body: '彻底解耦侧边栏头部与弹窗头部样式并确立全站 Electron no-drag 基线，根治弹窗右上角关闭按钮偶发被拖拽层劫持的问题；升级通用懒加载与 <picture> 封面解析、自适应只读等待、favicon 头像过滤、跨 CDN 分片头像去重与视频卡片裸播放量识别。',
      },
    ],
  },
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

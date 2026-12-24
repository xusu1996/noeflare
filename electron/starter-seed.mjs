import { existsSync } from 'node:fs'
import crypto from 'node:crypto'

/**
 * Seed starter corpus and welcome draft only on a brand-new empty data directory.
 */
export function seedStarterData({ corpusFile, legacyClipsFile, draftsFile, writeAtomic }) {
  if (existsSync(corpusFile) || existsSync(legacyClipsFile) || existsSync(draftsFile)) return
  const now = Date.now()
  const q1 = crypto.randomUUID()
  const q2 = crypto.randomUUID()
  const q3 = crypto.randomUUID()
  const q4 = crypto.randomUUID()
  const q5 = crypto.randomUUID()
  const starterCorpus = [
    {
      id: q1,
      text: '好的 AI 创作工具不是把聊天框塞进编辑器的侧边栏，而是让对话成为调度中枢，让文章、语料和网页在右侧工作台同频呼吸。',
      context: '在重新审视桌面端 AI 写作工具时，我们发现大多数产品犯了同一个错：把 AI 当作旧编辑器的挂件。好的 AI 创作工具不是把聊天框塞进编辑器的侧边栏，而是让对话成为调度中枢，让文章、语料和网页在右侧工作台同频呼吸。',
      note: '这篇稿子的核心论点，可以放在开头破题',
      source: '网页阅读',
      sourceType: 'web',
      originApp: 'NoefLare 内置浏览器',
      originTitle: 'AI-Native 创作工具的界面演进笔记',
      originUrl: 'https://example.com/ai-native-writing-ux',
      originBundleID: '',
      form: '小句',
      topic: 'AI-Native 产品',
      createdAt: now - 1000 * 60 * 12
    },
    {
      id: q2,
      text: '拖拽一句语料到正文两个字之间时，能实时看到竖向插入光标，松手后自动带上可回溯的引用下划线与「已用」徽章。',
      context: '写作最怕打断节奏。拖拽一句语料到正文两个字之间时，能实时看到竖向插入光标，松手后自动带上可回溯的引用下划线与「已用」徽章。这就是语料库与编辑器之间最迷人的物理手感。',
      note: '保留右栏左右分屏（正文 | 语料）的核心理由！',
      source: '屏幕捕捉',
      sourceType: 'screen',
      originApp: 'NoefLare',
      originTitle: 'NoefLare 交互实测',
      originUrl: '',
      originBundleID: '',
      form: '小句',
      topic: 'AI-Native 产品',
      createdAt: now - 1000 * 60 * 35
    },
    {
      id: q3,
      text: '用 Electron 做跨平台外壳，同时在 macOS 下挂载原生 Swift Vision OCR 语料捕捉助手，就能兼顾多平台与零延迟系统级手感。',
      context: '架构选型上不必二选一：用 Electron 做跨平台外壳，同时在 macOS 下挂载原生 Swift Vision OCR 语料捕捉助手，就能兼顾多平台与零延迟系统级手感。这正是 Cindy 和 DeepSeek Harness 的成熟路线。',
      note: '对比 Native vs Electron 架构时用',
      source: 'AI 对话',
      sourceType: 'ai',
      originApp: 'NoefLare',
      originTitle: 'Electron 与原生能力混合架构讨论',
      originUrl: '',
      originBundleID: '',
      form: '小句',
      topic: '架构设计',
      createdAt: now - 1000 * 60 * 90
    },
    {
      id: q4,
      text: '当阅读网页和写作都在同一个右侧工作台里发生，鼠标划选文字即可零错字提取原文、上下文与出处链接，不再被 OCR 截断困扰。',
      context: '以前跨应用截屏识字容易把行首字母截断。当阅读网页和写作都在同一个右侧工作台里发生，鼠标划选文字即可零错字提取原文、上下文与出处链接，不再被 OCR 截断困扰。',
      note: '',
      source: '网页阅读',
      sourceType: 'web',
      originApp: 'NoefLare 内置浏览器',
      originTitle: '从截屏 OCR 到内置浏览器 DOM 摘录',
      originUrl: 'https://developer.mozilla.org/',
      originBundleID: '',
      form: '小句',
      topic: 'AI-Native 产品',
      createdAt: now - 1000 * 60 * 60 * 22
    },
    {
      id: q5,
      text: '一个意图，全局只保留一个入口按钮——砍掉重复入口，界面才会有呼吸感。',
      context: '减法比加法难十倍。一个意图，全局只保留一个入口按钮——砍掉重复入口，界面才会有呼吸感。',
      note: 'UI 极简原则',
      source: '屏幕捕捉',
      sourceType: 'screen',
      originApp: 'Cindy',
      originTitle: '设计评审记录',
      originUrl: '',
      originBundleID: '',
      form: '小句',
      topic: '界面极简',
      createdAt: now - 1000 * 60 * 60 * 26
    }
  ]
  writeAtomic(corpusFile, starterCorpus)

  if (!existsSync(draftsFile)) {
    const workId = crypto.randomUUID()
    const starterDrafts = {
      schema: 1,
      active: workId,
      works: [
        {
          id: workId,
          title: '为什么新一代 AI 写作工具需要「左对话 + 右双栏画布」',
          kind: 'article',
          status: 'draft',
          topic: 'AI-Native 产品',
          folder: '',
          updatedAt: now - 1000 * 60 * 5,
          openedAt: now - 1000 * 60 * 5,
          sources: {
            [q1]: starterCorpus[0],
            [q2]: starterCorpus[1]
          },
          versions: [],
          doc: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: '一直在反复追问自己一个问题：为什么把编辑器、语料库和 AI 并排摆在桌面上，用起来反而既不像极致的纯写作软件，也不像真正的 AI-Native 产品？' }
                ]
              },
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: '直到把主次关系反转过来才想明白：' },
                  {
                    type: 'text',
                    text: starterCorpus[0].text,
                    marks: [{ type: 'corpusMark', attrs: { qid: q1 } }]
                  }
                ]
              },
              {
                type: 'heading',
                attrs: { level: 2 },
                content: [{ type: 'text', text: '右栏可合可分：保留最有魔力的拖拽手感' }]
              },
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: '把文章、语料和内置浏览器收进右侧统一工作台后，平时一栏清爽切换；需要对照素材码字时，一键开启「语料」抽屉：' },
                  {
                    type: 'text',
                    text: starterCorpus[1].text,
                    marks: [{ type: 'corpusMark', attrs: { qid: q2 } }]
                  },
                  { type: 'text', text: ' 你可以现在就试试：把右侧语料栏里的任意卡片直接拖到这句话中间，或者把鼠标悬停在「已用」徽章上看看正文联动高亮。' }
                ]
              }
            ]
          }
        }
      ]
    }
    writeAtomic(draftsFile, starterDrafts)
  }
}

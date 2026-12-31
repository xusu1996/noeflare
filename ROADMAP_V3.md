# Susie V3 产品战略、架构体检与模块化迭代路线图

> **文档定位**：本文档是 Susie（思维燃烧）在 `v1.0.051` 完成 V2 地基收口后的完整下一阶段作战总图。每当开启全新工作窗口或启用蜂巢（`/swarm`）模式推进新阶段时，先阅读本文档即可 100% 承接全局上下文、核心原则、模块化契约与优先级排序。

---

## 一、核心破局哲学：先打穿一条「黄金最小闭环」

面对同时浮现的 10 余个大方向（Agent 编排、界面排布、IM 气泡与卡片、多平台发布、记忆流精雕、iOS 伴侣、新用户引导、账号注册与商业化），最忌讳的是横向同时铺开、每项只做到 40%——那样会迅速引入过早复杂性与结构债务。

**Susie 下一阶段的唯一北极星**：先把一条创作者每天真正在用的**黄金最小闭环**做到令人上瘾、零摩擦、高审美：

```text
手机高效随手记录（微信速记 / iOS 伴侣）
          │
          ▼  [MemoryIngestContract · 原生落盘 ~/Documents/Susie/记忆/*.md + SQLite FTS5]
Mac 统一记忆流（MyMind 级卡片墙 · 物理拖拽乐高拼卡 · ⌥⇧S 全屏/本软件 OCR 捕捉）
          │
          ▼  [对话拟人化 IM 气泡 + 专注创作台图文视频混排 + @ 原位调取]
Mac 组织与精修成稿（Markdown + 本地图片/视频 · 无状态短思考划词改写）
          │
          ▼  [PublisherAdapterContract · 企业认证订阅号官方 API 直推]
微信公众号草稿箱 / 一键确认发布（高审美内联排版皮肤 + 本地图片自动上云换链）
```

只要这一条闭环跑通并高频实战 10–20 篇文章，**数据契约、记忆流协议、富交互卡片体系、发布器插件接口**就会经过真实生产验证；后续扩展小红书/知乎/B站、完整 iOS 端、新用户引导乃至轻量商业化，全部只是往成熟插槽上装模块。

---

## 二、代码库与跨端现状体检（截至 `v1.0.051`）

### 2.1 已在 `v1.0.051` 完成的 P0-1 清理与基建加固
1. **清除 8 个 100% 废弃的 V1 僵尸前端文件（约 9,757 行死代码 / 约占全库 11%）**：
   - 删除 `web/GalleryView.jsx`（4,043 行）、`web/CorpusDrawer.jsx`（701 行）、`web/CorpusDrawerDetail.jsx`（512 行）、`web/SpaceFloatComposer.jsx`（340 行）、`web/components/WorkSessionSheet.tsx`（582 行）、`web/components/CascadingFilterMenu.tsx`（267 行）、`web/gallery.css`（2,706 行）、`web/library.css`（606 行）；
   - 同步清理 `scripts/build-web.mjs`、`scripts/build-atlas-app.mjs`、`web/AppShell.jsx` 与 `atlas/curated.mjs`，确保系统图鉴（Atlas）保持 `0` 未归属文件。
2. **捕捉入口单轨直写 `MemoryStore`**：
   - `⌥⇧S` 全局屏幕捕捉、内置浏览器划词摘录、产物预览「存记忆」及微信/飞书 IM 机器人入站消息，全部改为原生调用 `MemoryStore.create` 直接在 `~/Documents/Susie/记忆/` 落盘真实 `.md` 文件并支持去重与 `⌘Z` 撤销，彻底摆脱“先写 `corpus.json` 再事件镜像”的双轨绕路。
3. **屏幕捕捉支持拍摄 Susie 本身窗口**：
   - 修复 `electron/main.mjs`（`triggerCapture`）与 `electron/win-capture-controller.mjs` 过去在捕捉前强制隐藏主窗口及传入 `excludePid: process.pid` 导致无法拍到 Susie 内部图文/网页/对话的问题，同时节省约 150ms 捕捉启动延迟。
4. **更新器断点续传与 Markdown 渲染修复**：
   - `electron/updater.mjs` 升级为 75 秒无字节停滞看门狗 + HTTP `Range` 断点续传 + 自动重试与中文友好报错（彻底告别大包下载触发 `The operation was aborted due to timeout` 后丢失全部进度）；
   - `web/components/UpdateModal.tsx` 接入 `MarkdownIt` 渲染更新日志并更换 Susie 品牌标识。

### 2.2 仍留待下一阶段演进的历史边界
1. **旧 `CorpusStore`（`hearth/src/domain/corpus.ts`）**：保留为**只读历史迁移与旧版 `[@q-...]` 引文核验兼容层**，不再作为新捕捉数据的写入主通道，待全部老用户完成 V2 平滑迁移后可在 V4 归档退役。
2. **手机端断代（`/Users/xusu2026/Desktop/思维燃烧手机版`）**：现有原生 SwiftUI iOS App、`bridge/server.mjs` 与 `mcp/noeflare-mcp.mjs` 仍对接两代前的 `~/Library/Application Support/ShijuLocal/clips.json` 及旧 `[@q-xxxx]` 写作范式，需在 **P0-3** 升级为 Susie V2 记忆流伴侣。
3. **微信公众号发布仍走网页 DOM 模拟填表**：当前 `hearth/src/plugins/publish.ts` 靠在浏览器中猜测 `#title` / `.ProseMirror` 选择器填表，脆弱且易丢图丢样式；需在 **P0-2** 引入官方 API 适配器直连你的企业认证订阅号。

---

## 三、四层优先级金字塔与模块化技术蓝图（P0 → P3）

### P0（最高优先级 · 立即推进）：打通黄金闭环

#### P0-2（新窗口第一棒）：微信公众号企业订阅号官方 API 直发模块
> **目标**：创作台点一次「推送至公众号」，1 秒内完成高审美排版、本地插图自动上云、直达公众号后台草稿箱（并可选人工确认后一键发布）。

- **模块化抽象（`hearth/src/plugins/publish.ts` + 新增 `hearth/src/plugins/wechat-mp-api.ts`）**：
  - 定义标准 `PublisherAdapter` 接口：`validateCredentials()`、`renderArticleHtml(markdown, themeId)`、`uploadInlineMedia(localPaths)`、`pushDraft(payload)`、`submitPublish(mediaId)`。
  - 首选实现 **`WechatMpOfficialApiAdapter`**（企业认证订阅号 / 微信公众平台官方 API），浏览器填表降级为无 API 凭证时的兜底通道。
- **凭证与安全治理**：
  - `AppID` 与 `AppSecret` 通过 Electron `safeStorage` 加密存本机钥匙串，界面脱敏展示；
  - 自动缓存 `access_token`（内存 7000 秒自动刷新），若触发微信 IP 白名单拦截（错误码 `40164`），自动解析当前出口 IP 并给出一步复制提示。
- **高审美公众号 HTML 编译器（零手写 CSS 痛苦）**：
  - 将创作台纯净 Markdown（含 `nf-local://` 本地插图、引用块、分割线、有序/无序列表、代码块）编译为微信编辑器 100% 兼容的**内联 style HTML**；
  - 内置 3 套克制高级主题皮肤：**白瓷极简**（默认）、**人文衬线**、**科技深灰**，在推送弹窗中提供手机端实时仿真预览。
- **全自动图片上云与草稿投递**：
  - 自动解析正文中的所有本地图片路径（含 `@` 调取自 `~/Documents/Susie/记忆/media/` 的图片），并发调用 `POST /cgi-bin/media/uploadimg` 换取微信官方 CDN URL 并原位替换；
  - 封面图（支持从正文首图自动提取、上传本地图或由 AI 伙伴生成）调用 `POST /cgi-bin/material/add_material?type=image` 获取 `thumb_media_id`；
  - 调用 `POST /cgi-bin/draft/add` 写入公众号草稿箱，返回 `media_id` 与直达草稿箱链接；
  - （可选）提供受「一键确认护栏」保护的 `freepublish/submit` 正式发布动作（默认关闭，永不静默自动群发）。
- **对话与 Agent 联动**：
  - 暴露只读校验与草稿推送工具，支持在对话里直接让 Susie：「把《xxx》按人文衬线排版，配好封面推到我公众号草稿箱」。

#### P0-3（新窗口第二棒）：手机 → 记忆流双通道打通
- **快通道（升级已有 IM 机器人 · 0 装机成本）**：
  - 基于已接入 `MemoryStore` 的 `hearth/src/plugins/im-bots.ts`（个人微信扫码 / 飞书 / 企微），补齐三大高频手机输入形态：
    1. **图片 / 视频直入记忆流**：下载微信/飞书发来的图片或短视频直接存盘至 `~/Documents/Susie/记忆/media/`，自动生成 `media` 卡片；
    2. **网页 / 公众号文章链接自动抓取**：手机转发链接进来后，后台自动抽取标题、封面与干净正文摘要沉淀为卡片；
    3. **语音转文字速记**（后续可接 Whisper / 微信语音识别）直成纯文本闪念卡。
- **精通道（升级 `/Users/xusu2026/Desktop/思维燃烧手机版` 为 Susie iOS 记忆流伴侣）**：
  - **产品定位瘦身**：彻底砍掉旧手机端笨重的 Markdown 长文精编与 `[@q-xxxx]` 引用校验；iOS 端只把两件事做到 Apple Design Award 级水准：
    1. **0.01 秒捕捉**：打开即写闪念、语音速记、拍图/相册导入、iOS 系统共享表单（`susie://capture`）在微信/小红书/Safari 划词分享一键入流；
    2. **优雅阅读与回溯**：复刻你认可的极简阅读流卡片形态，支持按标签与关键词随时回看 Mac 上沉淀的所有记忆与文稿。
  - **同步协议升级（Memory V2 Sync）**：
    - 将 `bridge/server.mjs` 从读写 `ShijuLocal/clips.json` 彻底重构为对接 Susie V2 的 `~/Documents/Susie/记忆/`（`.md` FrontMatter + `media/`）或直接通过本机 Hearth HTTP/RPC 桥接写入 `memory.block.create`；
    - 保留双通道同步优势：**局域网 / Tailscale 直连秒同步** + **GitHub 私有库（或 iCloud Drive 目录）离线异步兜底**（Mac 关机时手机照样 0.01 秒落盘，Mac 一开机自动拉入记忆流）。

---

### P1（第二优先级 · 闭环跑通后立即攻坚）：对话界面「真 IM 化」与 Agent 体验追平 Mira / Cindy

针对目前对话界面仍残留少量编程工具（Coding Harness）气质的问题，拆解为 3 个高内聚模块化工程：

1. **输入框随内容自然呼吸长高（`web/NoeCenter.jsx` + `web/noe.css`）**：
   - 取消固定 `min-height: 48px` 与手动拖拽角标 `resize: vertical`；
   - 升级为现代自适应高度文本框（单行清爽起步，输入换行/粘贴长文时平滑长高至 `220px` 后切换内部滚动，清空或发送后瞬间回缩至单行）；
   - 优化附件缩略条与 `@` / `/` 快捷浮层在紧凑态下的呼出动效。
2. **AI 回复真·气泡化与结构化富交互卡片（Rich Action Cards）**：
   - 将 [ChatWidgets.jsx](file:///Users/xusu2026/Desktop/思维燃烧/web/ChatWidgets.jsx) 中偏“文档流日志”的纯文本回复升级为 **温润圆角消息气泡 + 可插拔结构化结果卡**：
     - **`MemorySavedCard`**：当 Susie 帮你存入/检索记忆时，内联展示带封面与摘要的微缩记忆卡，点击直接弹出记忆灯箱预览；
     - **`ManuscriptCard`**：新建草稿或提交对照改稿（`work.propose`）时，展示标题、变更统计（+N / -M 字）与一键「在创作台审阅」按钮；
     - **`PartnerWorkOrderCard`**：派发后台专职伙伴（青禾/砚秋/云织）时，以极克制的实时状态胶囊呈现（思考中 → 已交付），点一下在右舱单次聚焦查看现场；
     - **`WechatDraftCard`**：推送公众号草稿箱成功后，展示封面缩略图、排版皮肤名与「打开公众号后台预览」快捷按钮。
3. **Agent 编排系统性能与体验精修**：
   - 坚持「轻宿主 + 单一主理人 Susie + 异步专职伙伴工单 + 右侧收件箱交付」的克制架构，不引入复杂节点连线图；
   - 重点优化：主理人意图判断与工具选择准确率（减少无效多轮思考）、首字流式吐出速度（TTFT）、以及长会话滚动分页与视觉稳定性。

---

### P2（第三优先级）：记忆流精雕与 3 步留白式新手引导

1. **记忆流高级手感打磨**：
   - MyMind 风格的卡片→灯箱共享元素平滑展开/收起动效（FLIP）；
   - 专属网页书签卡（带站点图标与 OG 封面）、音频波形播放卡与 PDF 文档预览卡；
   - 支持本地向量检索（Embedding）与自然语言语义回想（如输入“上个月关于创作者变现的观点”直接命中）。
2. **精简高级的新用户引导（Onboarding）**：
   - 面向外部新用户，设计 3 步全屏留白式交互引导（零说明文字轰炸，每步只需 1 次真实操作）：
     1. **接入大脑**：自动探测本机 Magpie / 一键填入 DeepSeek 或 Gemini Key；
     2. **首次点亮记忆流**：引导写下第一条闪念或体验一次 `⌥⇧S` 屏幕捕捉；
     3. **认识 Susie**：在对话页发出一句预设指令，直观体验“对话 → 创作台 → 记忆流”的闭环魔法。

---

### P3（明确延后 · 当前绝不提前动工）：用户注册系统与收费体系

- **为什么现在坚决不做**：
  - Susie 的核心差异化在于 **Local-First（本地 Markdown + SQLite 永久数据主权）+ 轻盈克制的宿主层**。在个人闭环与核心口碑尚未彻底立住前引入云端账号、OAuth/短信登录、数据库运维和支付对账，会让架构变重 3 倍、研发节奏被基础设施拖垮。
- **未来成熟后的极简商业化路径**：
  - 优先采用 **买断 / 订阅 License Key 激活码模式**（如 LemonSqueezy / Paddle / 面包多，零重型用户后端，离线签名校验授权），客户端依然 100% 本地运行；
  - 若未来推出「官方云模型额度包」或「跨端加密云同步」增值服务，再以独立可选云插件模块挂载，绝不破坏本地免费与自带 API Key（BYOK）用户的纯净体验。

---

## 四、多窗口与蜂巢（`/swarm`）高效协作指南

### 4.1 不同任务的推荐执行模式

| 阶段任务 | 推荐模式 | 原因 |
| :--- | :--- | :--- |
| **P0-2：微信公众号企业订阅号官方 API 排版与直发** | **新开单窗口 + `/plan`** | 涉及密钥安全、Markdown→微信内联 HTML 渲染器、图片上传与 UI 预览弹窗的紧密联动，单主脑把控设计一致性最佳。 |
| **P1：对话真 IM 化（自适应输入框 + 气泡 + 富交互卡片）** | **新开单窗口 + `/plan`** | 高度集中在 `NoeCenter` / `ChatWidgets` / `noe.css`，审美与交互连贯性要求极高，不适合多人拆散。 |
| **P0-3：Mac 端 Memory V2 同步网关 + iOS 端 `思维燃烧手机版` 改版** | **蜂巢模式（`/swarm`）或双窗口并行** | Mac（Node/TS）与 iOS（SwiftUI）物理目录完全隔离，只要先定死一份 HTTP/JSON 同步契约，两端并行开发效率翻倍。 |
| **P2：记忆流微动效 + 新手 3 步引导** | **单窗口 + Subagent 局部并行** | 两个独立 UI 子模块，各自清晰验收。 |

### 4.2 下一个新窗口的推荐开场白（直接复制即可接力）

> 「请先阅读工作区根目录的 `ROADMAP_V3.md` 与 `DESIGN.md`。目前 `v1.0.051` 已完成 P0-1 的清理与记忆流单轨收口，我们现在开始执行 **P0-2：为 Susie 接入微信公众号（企业认证订阅号）官方 API 直发模块**。我有企业订阅号的 AppID 和 AppSecret，请先帮我用 `/plan` 规划模块化架构、高审美公众号排版皮肤、本地插图自动上传与草稿箱直推流程。」

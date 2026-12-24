# NoefLare（思维燃烧）

本地优先的 AI 原生中文写作与语料工作台：基于 **Electron + Hearth (Cordis 4)** 内核，结合统一语料库、内置浏览器划词、原生屏幕 OCR 捕捉，以及开放的 `AGENTS.md` / `SKILL.md` / MCP 插件生态。

## 下载

前往 [GitHub Releases](https://github.com/xusu1996/noeflare/releases/latest) 下载最新版本：

- **macOS（Apple Silicon / arm64）**：下载 `NoefLare-0.9.7-mac-arm64.dmg`，拖入「应用程序」即可使用。
- **Windows（x64 免安装便携版）**：下载 `NoefLare-0.9.7-win-x64-portable.zip`，**完整解压**到任意文件夹后双击 `NoefLare.exe` 即可使用（内置 WinRT OCR 屏幕捕捉）。

> **首次打开提示**：当前抢先体验版暂未进行商业代码签名。
> - **macOS**：若提示“无法验证开发者”或“已损坏”，请右键应用选择「打开」，或在终端执行 `xattr -cr /Applications/NoefLare.app`。
> - **Windows**：若 SmartScreen 提示“Windows 已保护你的电脑”，请点击「更多信息」→「仍要运行」。

## 核心特性

- **对话 + 写作 + 语料 + 浏览器四栏协同**：所有分割线支持双向拖动、磁吸折叠与边缘唤出，按工作区持久化标签页与布局状态。
- **Hearth (Cordis 4) 内核**：支持 `1M` 超长上下文（DeepSeek V4 / Gemini）、对照建议卡安全改稿（`work.propose`）、研究子智能体（`subagent.research`）、跨会话全文检索与结构化压缩。
- **统一语料库与原话纪律**：`corpus.json` 单一真相源，正文引用标注 `[@q-…]`，自动校验原话逐字一致与跨稿反链。
- **内置浏览器划词**：右侧浏览器选中任意网页文字即可零 OCR 误差一键收入语料、送入对话或带出处插入正文。
- **原生屏幕 OCR 连续捕捉**：
  - macOS：ScreenCaptureKit + Apple Vision + SwiftUI 浮层（连摘 / 拆词 / 拼摘 / `R` 框选 / 右键大爆炸取词）。
  - Windows：Electron `desktopCapturer` + 无边框 HiDPI 浮层 + 系统内置 PowerShell 5.1 WinRT OCR（零额外体积依赖）。
- **开放标准**：遵循 `AGENTS.md`（工作区约定）、`SKILL.md`（四层写作技能）与 `MCP`（本地 Stdio 插件总线）。

## 首次使用：配置模型

在左下角用户卡进入 **设置 → 模型与服务**：
- 支持连接本机 **Magpie 网关（`127.0.0.1:3425`）**；
- 也可直接填入 **DeepSeek** 或 **Google Gemini** 官方 API Key（使用系统钥匙串 / DPAPI 加密保存在本地）。

## 本地开发与构建

### macOS

```bash
npm run build:web       # 构建前端资源与系统图鉴
npm run start           # 启动 Electron 开发实例
npm run build:mac-app   # 打包 dist/NoefLare.app
```

### Windows（PowerShell）

```powershell
.\scripts\build-win-app.ps1
```

输出产物位于 `dist-release/`（NSIS 中文安装器 + Portable 便携版 x64 `.exe`）。

### 自检与兼容性验证

```bash
node hearth/Tools/bundle.mjs
node hearth/dist/hearth.mjs selftest
node scripts/test-win-compat.mjs
```

## 许可与致谢

第三方依赖声明见 [THIRD_PARTY.txt](./THIRD_PARTY.txt)。

# 意念燃烧（NoefLare）图标正式定稿素材包

本目录为 **意念燃烧（NoefLare）** 最终选定的 **A4 焰心**（原版 + 火柴延展变种）全套静态与动效素材，供 **Codex** 直接读取并替换到项目（App / 浏览器插件）中。

---

## 1. 选定方案与配色说明

- **主推配色**：`ember`（**炽炭 Obsidian Ember**）—— 默认上线使用
- **保留备选**：`eikus`（**暖焰 Editorial Warm**）、`moon`（**月白 Moon Ink**）
- **两种形态**：
  - `core`：**A4 焰心 · 原版**（双层悬浮火灵，高辨识度主图标）
  - `match`：**A4-M 焰心 · 火柴变种**（底部火柴棍自然延伸出边框，动效时木杆锚定、火灵跃动）

| 配色 | 目录代号 | 背景渐变 | 外焰渐变 | 内灵渐变 | 眼睛色 | 火花高光 | 火柴杆色（变种） |
|---|---|---|---|---|---|---|---|
| **炽炭（主选）** | `ember` | `#18171C → #0B0A0E` | `#FF6B35 → #DC3714` | `#FFF4E4 → #FFD9B3` | `#151214` | `#FFC247` / `#FFE38A` | `#F6E6D0 → #C4A685` |
| **暖焰（备选）** | `eikus` | `#FCF2E0 → #F3E0C2` | `#F0602E → #D64317` | `#FCF3E2 → #F5E4C8` | `#1B2956` | `#1B2956` / `#FFB938` | `#2B3E7A → #111A3B` |
| **月白（备选）** | `moon` | `#1A1E2B → #0E1017` | `#FFFFFF → #DCE3F0` | `#181C28 → #10131C` | `#FFFFFF` | `#FF6B3D` / `#FFB66E` | `#C4CEE3 → #6E7A96` |

---

## 2. 目录结构

```text
/Users/xusu2026/.gemini/antigravity/scratch/NoefLare-Icons/
├── README.md
├── css/
│   └── noeflare-icon-states.css          # 交互状态动效样式表（static / ambient / rest / ignite）
├── svg/
│   ├── core/{ember,eikus,moon}/          # A4 焰心原版
│   │   ├── noeflare-core-<theme>-static.svg       # 静态睁眼（App Icon / Logo）
│   │   ├── noeflare-core-<theme>-rest.svg         # 静态闭眼（待机/休眠态）
│   │   ├── noeflare-core-<theme>-animated.svg     # 独立循环动效 SVG
│   │   └── noeflare-core-<theme>-interactive.svg  # 交互式内联 SVG（配合 CSS 控制状态）
│   └── match/{ember,eikus,moon}/         # A4-M 焰心·火柴延展变种
│       ├── noeflare-match-<theme>-static.svg
│       ├── noeflare-match-<theme>-rest.svg
│       ├── noeflare-match-<theme>-animated.svg
│       └── noeflare-match-<theme>-interactive.svg
└── png/
    ├── core/ember/                       # ★ 主选炽炭全尺寸透明底 PNG
    │   ├── icon-{1024,512,128,48,32,16}.png       # 睁眼静态 PNG（App & 插件 manifest）
    │   └── icon-rest-{1024,512,128,48,32,16}.png  # 闭眼待机 PNG（插件平时态）
    ├── core/{eikus,moon}/                # 备选配色 512 / 128 PNG
    ├── match/ember/                      # ★ 火柴变种炽炭全尺寸透明底 PNG
    │   ├── icon-{1024,512,128,48,32,16}.png
    │   └── icon-rest-{1024,512,128,48,32,16}.png
    └── match/{eikus,moon}/               # 备选配色 512 / 128 PNG
```

---

## 3. 交互动效接入规范（给 Codex）

1. **应用内（悬浮球 / 顶栏 Logo / 头像组件）**：
   - 引入 `css/noeflare-icon-states.css`，并将 `svg/core/ember/noeflare-core-ember-interactive.svg`（或火柴变种 `svg/match/ember/noeflare-match-ember-interactive.svg`）内联渲染。
   - **平时默认状态**：`data-mode="rest"`（闭眼轻缓呼吸蓄力）。
   - **摘录成功触发**：将 SVG 元素的 `data-mode` 临时切为 `"ignite"`（睁眼 + 上跃 + 双火花迸发，总时长 `1850ms`），动画结束后自动恢复 `data-mode="rest"`：

```js
function triggerNoefLareIgnite(svgEl) {
  svgEl.setAttribute('data-mode', 'static');
  void svgEl.getBoundingClientRect(); // 重置动画帧
  svgEl.setAttribute('data-mode', 'ignite');
  clearTimeout(svgEl._nfTimer);
  svgEl._nfTimer = setTimeout(() => {
    svgEl.setAttribute('data-mode', 'rest');
  }, 1900);
}
```

2. **浏览器插件工具栏图标（Chrome Extension `manifest.json` + `chrome.action.setIcon`）**：
   - `manifest.json` 的 `icons` 与默认 `action.default_icon` 可按需使用 `png/core/ember/icon-rest-{16,32,48,128}.png`（平时闭眼）或 `icon-{16,32,48,128}.png`（静态睁眼）。
   - 摘录成功时调用 `chrome.action.setIcon` 切到 `icon-{16,32,48,128}.png`（睁眼）保持 `1.8s`，再切回 `icon-rest-*.png`（闭眼）。

3. **App 静态图标 / Favicon / 桌面图标**：
   - 直接使用 `png/core/ember/icon-1024.png`（iOS/macOS）、`icon-512.png`、`icon-128.png` 或 `svg/core/ember/noeflare-core-ember-static.svg`。

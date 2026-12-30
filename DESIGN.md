# Susie Design System & Visual Contract

Single Source of Truth: **`web/theme.css`**. All visual tokens (surface elevation, ink, brand, status, shadows) are declared **only** in `web/theme.css` for both Light (`:root, [data-theme="ink"]`) and Night (`[data-theme="night"]`). Layout dimension variables (`--left-rail-w`, `--sidebar-w`, `--inspector-w`, etc.) live in their respective layout stylesheets.

---

## 1. Surface Elevation Hierarchy (`L0 -> L4`)

Susie uses a calm warm-neutral outer shell framing a pure-white floating main canvas (and warm deep charcoal steps in Night mode), accented by vermilion (`--point`).

| Level | Token | Light (`ink`) | Night (`night`) | Role |
| :--- | :--- | :--- | :--- | :--- |
| **L0** | `--bg-rail` | `#ebe8e1` | `#11100e` | Outer primary icon rail & right utility rail |
| **L1** | `--bg-shell` | `#f5f4f0` | `#171614` | Window chrome & secondary navigation sidebar |
| **L2** | `--bg-canvas` | `#ffffff` | `#1f1e1b` | **Floating main sheet** — ONLY canvas background for all 7 primary pages |
| **L3** | `--bg-subtle` | `#f6f5f1` | `#262521` | Secondary wells, search inputs, subtle recessed cards inside canvas |
| **L4** | `--bg-overlay` | `#ffffff` | `#282723` | Modals, popovers, dropdowns, cascading filter menus |

Interactive & sheet chrome tokens:
- `--bg-hover`: `rgba(33, 33, 31, 0.055)` (light) / `rgba(255, 255, 255, 0.06)` (night)
- `--bg-active`: `#ffffff` (light) / `#272521` (night)
- `--sheet-border`, `--sheet-radius` (`14px`), `--sheet-shadow`

Legacy aliases (`--rail-bg`, `--shell-bg`, `--sheet-bg`, `--sidebar-bg`, `--sidebar-hover`, `--sidebar-active`) map directly to the canonical tokens above. `--paper`, `--panel`, `--card`, `--pale`, `--surface-recessed`, and `--surface-well` are **deprecated for main sheet backgrounds** — use `--bg-canvas` (L2) or `--bg-subtle` (L3) for all new work.

---

## 2. Text, Brand & Status Tokens

| Category | Tokens | Usage |
| :--- | :--- | :--- |
| **Ink** | `--ink`, `--accent`, `--muted`, `--faint` | Primary copy -> secondary headings -> metadata -> placeholders |
| **Borders** | `--line`, `--line-soft` | Structural 1px borders and subtle internal dividers |
| **Brand** | `--point`, `--point-soft`, `--point-border` | Susie vermilion (`#a23f2b` / `#d4624c`) active states & key CTAs |
| **Status** | `--ok-bg`/`--ok-fg`, `--warn-bg`/`--warn-fg`, `--danger-bg`/`--danger-fg`, `--note-bg`/`--note-fg` | Success, warning, destructive/error, and warm editorial notes |

---

## 3. Strict Anti-Drift Rules (Contributors & AI Agents)

1. **Never override `.nf-hub-sheet` or page-level `*-sheet` background in feature CSS.**
   Every primary page inherits `background: var(--bg-canvas)` from `.nf-hub-sheet` in `web/components/shell-rails.css`. Feature stylesheets must never paint a sheet with `var(--paper)` or hardcoded `#hex`/`rgb(...)` values, and must never re-declare core surface tokens outside `web/theme.css`.
2. **Never paint a full-page sheet with deprecated `--paper`.**
   Use `--bg-canvas` for main page sheets and `--bg-subtle` for recessed wells/cards inside a canvas.
3. **Reuse shared UI primitives instead of duplicating shell layouts.**
   - Secondary navigation column -> `SecondarySidebarShell` (`web/components/SecondarySidebarShell.tsx`)
   - Multi-facet filter popover -> `CascadingFilterMenu` (`web/components/CascadingFilterMenu.tsx`)
   - Multi-column card feed -> `MasonryWall` (`web/components/MasonryWall.tsx`)

> **Build-Time Enforcement:** `scripts/build-web.mjs` runs `validateDesignTokens()` on every `npm run build:web` and fails the build immediately if any non-`theme.css` product stylesheet breaks Rules 1–2.

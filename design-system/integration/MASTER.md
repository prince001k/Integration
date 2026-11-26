# DESIGN SYSTEM: Integration — Omnichannel Social Media & Customer Support SaaS
*Generated via `ui-ux-pro-max-skill` Design Intelligence Engine*

## 1. Visual Direction & Pattern
- **Category**: B2B SaaS + Analytics Dashboard + Social Media Engagement Suite
- **Style Priority**: Bento Grid + Minimalism & Swiss Style + Subtle Glassmorphism Accents
- **Core Philosophy**: High-contrast data legibility, cohesive light-mode surfaces (`#F8FAFC` canvas with `#FFFFFF` cards), restrained micro-interactions (`180ms–220ms cubic-bezier(0.16, 1, 0.3, 1)`), and strict semantic color hierarchy.

## 2. Color Tokens
| Token | Hex | Tailwind / CSS Variable | Usage |
| :--- | :--- | :--- | :--- |
| **Background Canvas** | `#F8FAFC` | `--bg-canvas` (`bg-slate-50`) | Primary app workspace background |
| **Surface / Card** | `#FFFFFF` | `--bg-surface` (`bg-white`) | Bento cards, panels, header, modals |
| **Sidebar Surface** | `#0B1426` | `--bg-sidebar` | Deep navy navigation rail |
| **Primary Brand** | `#4F46E5` | `--color-primary` (`indigo-600`) | Primary CTAs, active tabs, agent chat bubbles |
| **Secondary Accent** | `#2563EB` | `--color-secondary` (`blue-600`) | Links, secondary actions, Facebook accents |
| **Instagram Accent** | `#E11D48` | `--color-ig` (`rose-600` / `pink-600`) | Instagram platform badges & charts |
| **Facebook Accent** | `#1877F2` | `--color-fb` (`#1877F2`) | Facebook platform badges & charts |
| **Foreground Primary** | `#0F172A` | `--text-primary` (`slate-900`) | Headings, KPI values, primary text |
| **Foreground Muted** | `#475569` | `--text-secondary` (`slate-600`) | Body copy, table cells, descriptions |
| **Subtle / Meta** | `#94A3B8` | `--text-muted` (`slate-400`) | Timestamps, captions, helper text |
| **Border Subtle** | `#E2E8F0` | `--border-subtle` (`slate-200/80`) | Card hairlines, dividers, input borders |
| **Success / Live** | `#059669` | `emerald-600` | Connected status, positive sentiment, published |
| **Warning / Pending** | `#D97706` | `amber-600` | Scheduled/pending posts, medium priority |
| **Danger / SLA** | `#DC2626` | `rose-600` | Failed posts, SLA breach, high priority |

## 3. Typography System
- **Heading Font**: `Plus Jakarta Sans` (`600`, `700`, `800`) — geometric, modern SaaS authority
- **Body & UI Font**: `Inter` (`400`, `500`, `600`) — optimized for dense tables, chat threads, and forms
- **Numeric & Metric Font**: `JetBrains Mono` / `tabular-nums` — crisp alignment for KPI counters and timestamps

## 4. UI/UX Pro Max Pre-Delivery Checklist Enforced
- [x] **No emojis as UI icons**: Replaced all emoji tab icons (`📊`, `📸`, `📘`, `🖼️`) with crisp Lucide SVG icons.
- [x] **Unified theme across all modules**: Migrated `SettingsTab.jsx` from mismatched dark `bg-slate-900` to the cohesive light Bento SaaS design system.
- [x] **Interactive affordances**: `cursor-pointer` and visible focus rings (`focus-visible:ring-2`) on all buttons, tabs, and rows.
- [x] **Resilient text & truncation**: Proper `min-w-0`, `truncate`, and `tabular-nums` across all cards, headers, and chat items.

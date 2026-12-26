# kwik — Design System (`DESIGN.md`)

Physical metaphor: a calm, well-printed campus ID card and a practical entrance desk — warm rag paper, deep bottle-green ink, crisp ticket-notched pass edge, and matte dark scanner chrome.

## Brand mark
- A lowercase k sits on a dark emerald ticket. Its upper arm folds into a mint check. The master SVG is in apps/web/public/kwik.svg and the mobile icon is in apps/mobile/assets/icon.png.
- Always kept strictly **outside** any QR quiet zone.
- Lowercase wordmark `kwik` everywhere.

## Verified color tokens (WCAG 2.2 AA checked by unit test)

| Token | Light | Dark | Role |
|---|---|---|---|
| `paper` | `#F7F7F2` | `#101614` | Primary canvas |
| `surface` | `#FFFFFF` | `#17201D` | Pass, forms, dialogs |
| `ink` | `#142821` | `#F2F4EE` | Primary text |
| `inkSecondary` | `#3C4F48` | `#C4CFC9` | Supporting text |
| `inkMuted` | `#53655E` | `#99A8A1` | Metadata / captions |
| `border` | `#D6D9D0` | `#2B3833` | Subtle dividers |
| `borderStrong` | `#6B7872` | `#63756E` | Control borders (`≥3:1`) |
| `action` | `#125C48` | `#4BB896` | Primary actions, confirmed |
| `amber` | `#8A4B08` | `#F2B25C` | Waiting (paired with clock icon) |
| `red` | `#9B1C1C` | `#F28482` | Blocked (paired with stop icon) |
| `qrSurface` / `qrInk` | `#FFFFFF` / `#000000` | `#FFFFFF` / `#000000` | QR always black on white |

## Typography, spacing & motion
- Font stack: `"Noto Sans", "Noto Sans Telugu", "Noto Sans Devanagari", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
- Scale: Heading `30px`, Section `22px`, Body/Button `17px`, Supporting `14px`, Caption `12px`. Tabular numerals for counts & timers. Sentence case everywhere.
- Spacing: `4, 8, 12, 16, 24, 32` (`20px` phone gutter). Radii: controls `12px`, pass `18px`. Touch targets `≥48×48`.
- Motion: `cubic-bezier(0.23, 1, 0.32, 1)`, press feedback `scale(0.97)` at `130ms`, sheet transition `240ms`. Never `transition: all`. `prefers-reduced-motion` disables movement globally.
- Zero emoji icons (inline 1.9px stroke vector SVGs only), zero eyebrow kickers, zero nested cards.

/**
 * kwik Design System Tokens (Section 05)
 * Physical metaphor: calm campus ID card & practical entry desk.
 * Warm rag paper stock, bottle-green ink, crisp ticket-notched pass edge.
 * All foreground/background pairs verified WCAG 2.2 AA (>=4.5:1 text, >=3:1 UI).
 */

export interface ColorTheme {
  paper: string;
  surface: string;
  surfaceMuted: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  border: string;
  borderStrong: string;
  action: string;
  actionPressed: string;
  actionInk: string;
  actionTint: string;
  amber: string;
  amberTint: string;
  red: string;
  redTint: string;
  focusRing: string;
  qrSurface: '#FFFFFF';
  qrInk: '#000000';
  scannerBg: string;
  scannerInk: string;
  scannerMuted: string;
  disabledBg: string;
  disabledInk: string;
}

export const LIGHT_THEME: ColorTheme = {
  paper: '#F7F7F2',
  surface: '#FFFFFF',
  surfaceMuted: '#EFEFE8',
  ink: '#142821',
  inkSecondary: '#3C4F48',
  inkMuted: '#53655E',
  border: '#D6D9D0',
  borderStrong: '#6B7872',
  action: '#125C48',
  actionPressed: '#0D4536',
  actionInk: '#FFFFFF',
  actionTint: '#E5F0EC',
  amber: '#8A4B08',
  amberTint: '#FBF0DD',
  red: '#9B1C1C',
  redTint: '#FBEAEA',
  focusRing: '#0E4F9E',
  qrSurface: '#FFFFFF',
  qrInk: '#000000',
  scannerBg: '#0E1311',
  scannerInk: '#F4F6F2',
  scannerMuted: '#BAC6BF',
  disabledBg: '#E6E8E2',
  disabledInk: '#59635E',
};

export const DARK_THEME: ColorTheme = {
  paper: '#101614',
  surface: '#17201D',
  surfaceMuted: '#1E2925',
  ink: '#F2F4EE',
  inkSecondary: '#C4CFC9',
  inkMuted: '#99A8A1',
  border: '#2B3833',
  borderStrong: '#63756E',
  action: '#4BB896',
  actionPressed: '#3DA081',
  actionInk: '#0B1A15',
  actionTint: '#143027',
  amber: '#F2B25C',
  amberTint: '#2E2212',
  red: '#F28482',
  redTint: '#33191A',
  focusRing: '#79B8FF',
  qrSurface: '#FFFFFF', // ALWAYS black on white for scanner reliability
  qrInk: '#000000',
  scannerBg: '#0A0E0C',
  scannerInk: '#F4F6F2',
  scannerMuted: '#B8C4BD',
  disabledBg: '#232E2A',
  disabledInk: '#93A29B',
};

export const SPACING = {
  s4: 4,
  s8: 8,
  s12: 12,
  s16: 16,
  s24: 24,
  s32: 32,
  gutterPhone: 20,
} as const;

export const RADII = {
  control: 12,
  pass: 18,
  pill: 999,
} as const;

export const TYPE_SCALE = {
  heading: 30,
  section: 22,
  body: 17,
  support: 14,
  caption: 12,
} as const;

export const TOUCH_TARGET_MIN = 48;

export const MOTION = {
  pressDurationMs: 130,
  transitionMs: 220,
  sheetMs: 280,
  easeOut: 'cubic-bezier(0.23, 1, 0.32, 1)',
  pressScale: 0.97,
} as const;

export const FONT_STACK =
  '"Noto Sans", "Noto Sans Telugu", "Noto Sans Devanagari", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/**
 * Relative luminance & WCAG 2.2 contrast ratio calculation for automated tests.
 */
function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function linearize(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Original kwik lowercase `k` vector mark with a ticket notch cut into the lower arm.
 * Kept strictly outside QR quiet zones.
 */
export const KWIK_LOGO_SVG_PATH = {
  viewBox: '0 0 36 36',
  ticket: 'M11 1H25Q35 1 35 11V14.6C30.8 14.6 30.8 21.4 35 21.4V25Q35 35 25 35H11Q1 35 1 25V21.4C5.2 21.4 5.2 14.6 1 14.6V11Q1 1 11 1Z',
  letter: 'M10 8.5Q10 7 11.5 7H15.3V18.1L21 12.3Q21.7 11.5 23 11.5H28L20 19.5L28 28H22.6Q21.3 28 20.4 27L15.3 21.3V26.4Q15.3 28 13.7 28H10Z',
  fold: 'M15.3 18.1L21 12.3Q21.7 11.5 23 11.5H28L20 19.5L17.7 22L15.3 19.4Z',
} as const;

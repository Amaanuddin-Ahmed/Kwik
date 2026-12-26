import React from 'react';
import { KWIK_LOGO_SVG_PATH } from '@kwik/design';

export function KwikMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={KWIK_LOGO_SVG_PATH.viewBox}
      aria-hidden="true"
      focusable="false"
    >
      <path d={KWIK_LOGO_SVG_PATH.stem} stroke="var(--kwik-action)" strokeWidth={3.5} strokeLinecap="round" fill="none" />
      <path d={KWIK_LOGO_SVG_PATH.upperArm} stroke="var(--kwik-action)" strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <path d={KWIK_LOGO_SVG_PATH.lowerArmTop} stroke="var(--kwik-action)" strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <path d={KWIK_LOGO_SVG_PATH.lowerArmBottom} stroke="var(--kwik-action)" strokeWidth={3.2} strokeLinecap="round" fill="none" />
      <circle
        cx={KWIK_LOGO_SVG_PATH.notchCircle.cx}
        cy={KWIK_LOGO_SVG_PATH.notchCircle.cy}
        r={KWIK_LOGO_SVG_PATH.notchCircle.r}
        fill="var(--kwik-paper)"
      />
    </svg>
  );
}

export type IconName = 'tick' | 'clock' | 'stop' | 'help' | 'qr' | 'camera' | 'shield' | 'refresh' | 'sheet' | 'download' | 'sun' | 'moon' | 'user' | 'plus' | 'copy' | 'warning';

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: 'false' as const,
    style: { flexShrink: 0 },
  };
  switch (name) {
    case 'tick':
      return <svg {...common}><path d="M5 13l4 4L19 7" /></svg>;
    case 'clock':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case 'stop':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></svg>;
    case 'help':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.5a2.4 2.4 0 114.1 1.7c-.9.7-1.7 1.2-1.7 2.2M12 17h.01" /></svg>;
    case 'qr':
      return <svg {...common}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><path d="M14 14h3v3h-3zM20 14v3M14 20h7" /></svg>;
    case 'camera':
      return <svg {...common}><path d="M4 8h3l2-2h6l2 2h3a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2v-8a2 2 0 012-2z" /><circle cx="12" cy="14" r="3.5" /></svg>;
    case 'shield':
      return <svg {...common}><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" /><path d="M9.5 12l1.8 1.8 3.5-3.6" /></svg>;
    case 'refresh':
      return <svg {...common}><path d="M20 11a8 8 0 10-2 5.3" /><path d="M20 4v7h-7" /></svg>;
    case 'sheet':
      return <svg {...common}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 9h16M4 15h16M10 9v12" /></svg>;
    case 'download':
      return <svg {...common}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>;
    case 'sun':
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
    case 'moon':
      return <svg {...common}><path d="M21 12.8A8.5 8.5 0 1111.2 3a6.7 6.7 0 009.8 9.8z" /></svg>;
    case 'user':
      return <svg {...common}><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>;
    case 'plus':
      return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
    case 'copy':
      return <svg {...common}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>;
    case 'warning':
      return <svg {...common}><path d="M12 4L3 20h18L12 4z" /><path d="M12 10v4M12 17h.01" /></svg>;
  }
}

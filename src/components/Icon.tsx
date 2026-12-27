import type { ReactNode, SVGProps } from 'react';

/**
 * Lume's app-chrome icon set.
 *
 * Hand-drawn 24x24 stroke icons rendered inline as SVG (no icon dependency,
 * no external font, no network requests). Icons inherit `currentColor` and are
 * decorative by default (`aria-hidden`); interactive controls carry their own
 * accessible name via text or `aria-label`.
 */
export const ICON_NAMES = [
  'library',
  'contents',
  'annotations',
  'search',
  'chevron-left',
  'chevron-right',
  'chevron-up',
  'chevron-down',
  'book',
  'book-open',
  'book-plus',
  'folder-open',
  'scroll',
  'export',
  'fullscreen',
  'exit-fullscreen',
  'panel-hide',
  'panel-show',
  'settings',
  'close',
  'plus',
  'trash',
  'locate',
  'jump',
  'check',
  'alert',
  'sun',
  'coffee',
  'moon',
  'contrast',
  'type',
  'text',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

const ICON_PATHS: Record<IconName, ReactNode> = {
  library: (
    <>
      <path d="M4 4v16" />
      <path d="M8.5 4v16" />
      <path d="m13 5.2 3.8-1 3.5 14.6-3.8 1z" />
      <path d="M3 20h18" />
    </>
  ),
  contents: (
    <>
      <path d="M8.5 6h12.5" />
      <path d="M8.5 12h12.5" />
      <path d="M8.5 18h12.5" />
      <path d="M3.5 6h.01" />
      <path d="M3.5 12h.01" />
      <path d="M3.5 18h.01" />
    </>
  ),
  annotations: (
    <>
      <path d="m9 11-6 6v3h9l3-3" />
      <path d="m21.5 12.2-4.3 4.3a1.8 1.8 0 0 1-2.6 0l-5.1-5.1a1.8 1.8 0 0 1 0-2.6L13.8 4.5a1.8 1.8 0 0 1 2.6 0l5.1 5.1a1.8 1.8 0 0 1 0 2.6z" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </>
  ),
  'chevron-left': <path d="m15 18-6-6 6-6" />,
  'chevron-right': <path d="m9 18 6-6-6-6" />,
  'chevron-up': <path d="m18 15-6-6-6 6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  book: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </>
  ),
  'book-open': (
    <>
      <path d="M12 7v14" />
      <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
    </>
  ),
  'book-plus': (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <path d="M12 7v6" />
      <path d="M9 10h6" />
    </>
  ),
  'folder-open': (
    <>
      <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
    </>
  ),
  scroll: (
    <>
      <path d="M8 21h12a2 2 0 0 0 2-2v-2H10v2a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v3h4" />
      <path d="M19 17V5a2 2 0 0 0-2-2H4" />
      <path d="M15 8h-5" />
      <path d="M15 12h-5" />
    </>
  ),
  export: (
    <>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </>
  ),
  fullscreen: (
    <>
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
      <path d="M3 16v3a2 2 0 0 0 2 2h3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </>
  ),
  'exit-fullscreen': (
    <>
      <path d="M8 3v3a2 2 0 0 1-2 2H3" />
      <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
      <path d="M3 16h3a2 2 0 0 1 2 2v3" />
      <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
    </>
  ),
  'panel-hide': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
      <path d="m9 15 3-3 3 3" />
    </>
  ),
  'panel-show': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
      <path d="m9 13 3 3 3-3" />
    </>
  ),
  settings: (
    <>
      <path d="M4 21v-7" />
      <path d="M4 10V3" />
      <path d="M12 21v-9" />
      <path d="M12 8V3" />
      <path d="M20 21v-5" />
      <path d="M20 12V3" />
      <path d="M2 14h4" />
      <path d="M10 8h4" />
      <path d="M18 16h4" />
    </>
  ),
  close: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="m19 6-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </>
  ),
  locate: (
    <>
      <path d="M3 7V5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3" />
      <path d="M3 7v12a2 2 0 0 0 2 2h7" />
      <circle cx="16" cy="16" r="3" />
      <path d="m21 21-2.2-2.2" />
    </>
  ),
  jump: (
    <>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  alert: (
    <>
      <path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </>
  ),
  coffee: (
    <>
      <path d="M10 2v2" />
      <path d="M14 2v2" />
      <path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1" />
      <path d="M6 2v2" />
    </>
  ),
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  contrast: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
    </>
  ),
  type: (
    <>
      <path d="M4 7V4h16v3" />
      <path d="M9 20h6" />
      <path d="M12 4v16" />
    </>
  ),
  text: (
    <>
      <path d="M21 6H3" />
      <path d="M15 12H3" />
      <path d="M17 18H3" />
    </>
  ),
};

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  /** Rendered square size in pixels. */
  size?: number;
  strokeWidth?: number;
}

export function Icon({
  name,
  size = 16,
  strokeWidth = 1.8,
  className,
  ...rest
}: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      className={className ? `lume-icon ${className}` : 'lume-icon'}
      {...rest}
    >
      {ICON_PATHS[name]}
    </svg>
  );
}

export interface LumeMarkProps {
  size?: number;
  className?: string;
}

/** The Lume app mark: a flame over open-book pages in a gradient tile. */
export function LumeMark({ size = 24, className }: LumeMarkProps) {
  return (
    <span
      className={className ? `lume-mark ${className}` : 'lume-mark'}
      style={{ width: size, height: size }}
      aria-hidden="true"
      data-testid="lume-mark"
    >
      <svg
        viewBox="0 0 24 24"
        width={Math.round(size * 0.72)}
        height={Math.round(size * 0.72)}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        <path
          d="M12 3.2c.7 2.2 3.6 3.8 3.6 6.9a3.6 3.6 0 0 1-7.2 0c0-1.4.5-2.5 1.3-3.4.1 1.1.6 1.8 1.3 2.1.1-2.1.5-4 1-5.6z"
          fill="currentColor"
          stroke="none"
        />
        <path d="M5.2 16.2c2.2-.1 4.4.4 6.8 1.5 2.4-1.1 4.6-1.6 6.8-1.5" />
        <path d="M6.5 19.6c1.8.1 3.6.5 5.5 1.2 1.9-.7 3.7-1.1 5.5-1.2" />
      </svg>
    </span>
  );
}

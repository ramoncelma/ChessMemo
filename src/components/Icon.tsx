import type { ReactNode } from "react";

const PATHS = {
  dashboard: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="5" rx="1.5" />
      <rect x="13" y="10" width="8" height="11" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
    </>
  ),
  practice: (
    <>
      <path d="M21 12a9 9 0 1 1-3-6.7" />
      <path d="M21 3v5h-5" />
    </>
  ),
  read: (
    <>
      <path d="M3 5h6a3 3 0 0 1 3 3v11a2.5 2.5 0 0 0-2.5-2.5H3z" />
      <path d="M21 5h-6a3 3 0 0 0-3 3v11a2.5 2.5 0 0 1 2.5-2.5H21z" />
    </>
  ),
  realgames: (
    <>
      <path d="M12 3v18M3 12h18" opacity="0.35" />
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M8 16.5 10.5 12 13 14l3-6" />
    </>
  ),
  explorer: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20.5 20.5-4.6-4.6" />
    </>
  ),
  // A Game Boy: screen, D-pad, two buttons and the slanted speaker.
  games: (
    <>
      <path d="M7 2h10a2 2 0 0 1 2 2v14a4 4 0 0 1-4 4H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" />
      <rect x="8" y="5" width="8" height="6" rx="0.8" />
      <path d="M9 14v4M7 16h4" />
      <path d="M14 17.2h.01M16.3 15h.01" strokeWidth="2.6" />
    </>
  ),
  repertoire: (
    <>
      <path d="M4 5h11M4 10h11M4 15h6" />
      <path d="M17 13v8M13 17h8" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
      <circle cx="16" cy="7" r="2.6" />
      <circle cx="8" cy="17" r="2.6" />
    </>
  ),
  more: (
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
  ),
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.4 9.300a2.700 2.700 0 1 1 3.900 2.500c-.9.45-1.300 1-1.300 1.900" />
      <path d="M12 16.800h.01" strokeWidth="2.6" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
  first: <path d="M18 5l-7 7 7 7M7 5v14" />,
  pause: <path d="M9 6v12M15 6v12" />,
  play: <path d="M8 5.5v13l10-6.5z" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  check: <path d="M5 12.5 10 17.5 19.5 7" />,
  target: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.6" />
      <path d="M12 12h.01" strokeWidth="2.8" />
    </>
  ),
  bookmark: <path d="M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v15.5L12 16l-6.5 4.5V5A1.5 1.5 0 0 1 7 3.5z" />,
  pawn: (
    <path d="M12 3.5a3.6 3.6 0 0 0-2 6.6H8.5v2h1.7c0 3-1 4.7-3.200 6.4v2h10v-2c-2.200-1.7-3.200-3.4-3.200-6.4h1.7v-2H14a3.6 3.6 0 0 0-2-6.6z" />
  ),
  streak: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M8 2.5v4M16 2.5v4M8.5 13.3l2.5 2.5 4.7-5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  flip: <path d="M7 4v14M4 15l3 3 3-3M17 20V6M14 9l3-3 3 3" />,
  cloud: <path d="M7 18.5a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18.2 11a3.8 3.8 0 0 1-.7 7.5z" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

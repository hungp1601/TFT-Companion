import type { StatKey } from "../utils/statTokens";

export interface IconProps {
  size?: number;
  strokeWidth?: number;
  className?: string;
}

const baseProps = (size: number, strokeWidth: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
  className,
});

export const IconCopy = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const IconCheck = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const IconClose = ({ size = 13, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

export const IconRefresh = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
  </svg>
);

export const IconReset = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

export const IconHeart = ({ size = 13, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  </svg>
);

export const IconCoin = ({ size = 13, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v10" />
    <path d="M9.5 9.5c0-1 1-1.5 2.5-1.5s2.5.5 2.5 1.5-1 1.5-2.5 1.5-2.5.5-2.5 1.5 1 1.5 2.5 1.5 2.5-.5 2.5-1.5" />
  </svg>
);

export const IconUsers = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </svg>
);

export const IconChevronLeft = ({ size = 13, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polyline points="15 18 9 12 15 6" />
  </svg>
);

export const IconChevronRight = ({ size = 13, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polyline points="9 18 15 12 9 6" />
  </svg>
);

export const IconChevronDown = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

export const IconMonitor = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
    <line x1="8" y1="21" x2="16" y2="21" />
    <line x1="12" y1="17" x2="12" y2="21" />
  </svg>
);

export const IconSun = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <circle cx="12" cy="12" r="5" />
    <line x1="12" y1="1" x2="12" y2="3" />
    <line x1="12" y1="21" x2="12" y2="23" />
    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
    <line x1="1" y1="12" x2="3" y2="12" />
    <line x1="21" y1="12" x2="23" y2="12" />
    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
  </svg>
);

export const IconMoon = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
  </svg>
);

export const IconCoffee = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
    <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
    <line x1="6" y1="2" x2="6" y2="4" />
    <line x1="10" y1="2" x2="10" y2="4" />
    <line x1="14" y1="2" x2="14" y2="4" />
  </svg>
);

export const IconPayPal = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M7 19H4.8a1 1 0 0 1-1-1.2l2.1-13A2 2 0 0 1 7.9 3h6.4a4.5 4.5 0 0 1 4.4 5.3A5 5 0 0 1 13.8 12h-2.5l-1 7H7Z" />
    <path d="M11 19h2.2l.8-4.5h1.8a4 4 0 0 0 3.9-3.2" />
  </svg>
);

export const IconGrid = ({ size = 15, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </svg>
);

export const IconHexagon = ({ size = 15, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polygon points="12 2 20 7 20 17 12 22 4 17 4 7 12 2" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const IconSword = ({ size = 15, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
    <path d="m13 19 6-6" />
    <path d="m16 16 4 4" />
    <path d="m19 21 2-2" />
  </svg>
);

export const IconHome = ({ size = 15, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
  </svg>
);

/** Champion portrait in a hex frame (Champions rankings tab). */
export const IconChampion = ({ size = 15, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M12 2.5 20.5 7.5v9L12 21.5 3.5 16.5v-9z" />
    <circle cx="12" cy="10" r="2.6" />
    <path d="M7.8 16.6a4.6 4.6 0 0 1 8.4 0" />
  </svg>
);

export const IconClock = ({ size = 12, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </svg>
);

export const IconStar = ({ size = 12, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

export const IconEliminated = ({ size = 12, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <circle cx="12" cy="12" r="9" />
    <line x1="9" y1="9" x2="15" y2="15" />
    <line x1="15" y1="9" x2="9" y2="15" />
  </svg>
);

export const IconActivity = ({ size = 14, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </svg>
);

export const IconRecord = ({ size = 13, strokeWidth = 2.2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="3" fill="currentColor" />
  </svg>
);

export const IconRankings = ({ size = 16, strokeWidth = 1.8, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M3 9h6v11H3zM9 4h6v16H9zM15 12h6v8h-6z" />
  </svg>
);

export const IconProfile = ({ size = 16, strokeWidth = 1.8, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <circle cx="12" cy="7.5" r="4" />
    <path d="M4.5 21v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1" />
  </svg>
);

export const IconSettings = ({ size = 16, strokeWidth = 1.8, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M3 7h3m6 0h9M3 17h9m6 0h3" />
    <circle cx="9" cy="7" r="3" />
    <circle cx="15" cy="17" r="3" />
  </svg>
);

export const IconPin = ({ size = 15, strokeWidth = 1.8, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="m14 3 7 7-3 1-4 4-1 5-9-9 5-1 4-4zM8.5 15.5 3 21" />
  </svg>
);

export const IconLevelUp = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M12 19V5M5 12l7-7 7 7" />
  </svg>
);

export const IconFlame = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.3 1.5 1 2.5 2 3 0-3 0-6 1-8.5z" />
  </svg>
);

/** Game stat icon (armor, MR, AD, AP…) for TFT text, bundled under public/stat-icons. */
export const IconPlay = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
  </svg>
);

export const IconPause = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M8 5v14M16 5v14" strokeWidth="4" />
  </svg>
);

export const IconPrevious = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M19 5v14L8 12zM5 5v14" />
  </svg>
);

export const IconNext = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M5 5v14l11-7zM19 5v14" />
  </svg>
);

export const IconBack10 = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4v4.5h4.5" />
    <path d="M9.5 10v5M13 11.2v2.6a1.2 1.2 0 0 0 2.4 0v-2.6a1.2 1.2 0 0 0-2.4 0z" strokeWidth="1.6" />
  </svg>
);

export const IconForward10 = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 4v4.5h-4.5" />
    <path d="M9.5 10v5M13 11.2v2.6a1.2 1.2 0 0 0 2.4 0v-2.6a1.2 1.2 0 0 0-2.4 0z" strokeWidth="1.6" />
  </svg>
);

export const IconFullscreen = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
  </svg>
);

export const IconExitFullscreen = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />
  </svg>
);

export const IconExternal = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </svg>
);

export const IconPencil = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M4 20l1-5L16.5 3.5l4 4L9 19zM14 6l4 4" />
  </svg>
);

export const IconTrash = ({ size = 16, strokeWidth = 2, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
  </svg>
);

export const IconVideo = ({ size = 16, strokeWidth = 1.8, className }: IconProps) => (
  <svg {...baseProps(size, strokeWidth, className)}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M10 9v6l5-3z" />
  </svg>
);

export const StatIcon = ({ stat, size = 14, title }: { stat: StatKey; size?: number; title?: string }) => (
  <img
    src={`/stat-icons/${stat}.png`}
    width={size}
    height={size}
    alt={title ?? ""}
    title={title}
    className="hex-stat-icon"
    draggable={false}
  />
);

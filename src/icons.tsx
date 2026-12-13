import type { ReactNode } from 'react'

// One consistent line-icon set (24px grid, 1.8px stroke) so navigation and actions read as a family.
const Icon = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {children}
  </svg>
)

export const IconFriends = () => (
  <Icon>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
    <circle cx="17" cy="9" r="2.4" />
    <path d="M17.5 14.2c2 .4 3.2 1.9 3.5 4.3" />
  </Icon>
)
export const IconGroups = () => (
  <Icon>
    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
  </Icon>
)
export const IconActivity = () => (
  <Icon>
    <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" />
    <path d="M9 8.5h6M9 12.5h6" />
  </Icon>
)
export const IconAccount = () => (
  <Icon>
    <circle cx="12" cy="8.5" r="3.7" />
    <path d="M4.5 20c.9-3.6 3.8-5.5 7.5-5.5s6.6 1.9 7.5 5.5" />
  </Icon>
)
export const IconBack = () => (
  <Icon>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </Icon>
)
export const IconEdit = () => (
  <Icon size={20}>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
    <path d="m13.5 6.5 4 4" />
  </Icon>
)
export const IconClose = () => (
  <Icon size={20}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
)
export const IconPlus = () => (
  <Icon size={26}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)
export const IconEmpty = () => (
  <Icon size={30}>
    <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" />
    <path d="M12 8v6M9 11h6" />
  </Icon>
)

export const IconCheck = () => (
  <Icon size={18}>
    <path className="draw" pathLength={1} d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
)

export const IconSearch = () => (
  <Icon size={20}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </Icon>
)

import { useEffect, useState } from 'react'
import type { Entry } from './lib/money'
import { ME, newId, type LocalGroup, type LocalPerson } from './lib/sync'

export { ME }
export type Person = LocalPerson
export type Group = LocalGroup

export type Theme = 'system' | 'light' | 'dark'

export interface AppState {
  currency: string
  theme: Theme
  onboarded: boolean
  /** Set while this device holds a signed-in account's data. */
  account?: { uid: string; email: string }
  people: Person[]
  groups: Group[]
  entries: Entry[]
  /** What I plan to spend in a month, in cents. Kept on this device. */
  budget?: number
  /** Hash of the app-lock PIN. Kept on this device. */
  pin?: string
  /** Recently deleted entries, newest first, so they can be restored. Kept on this device. */
  trash?: { entry: Entry; at: string }[]
  /** Entries that arrived from friends' phones and have not been looked at yet. */
  unseen?: string[]
}

/** The PIN is stored as a hash, never as typed. */
export async function hashPin(pin: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`splitfriend:${pin}`))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const KEY = 'splitfriend:v1'

export const uid = newId

export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const DEMO_ENTRIES = ['e1', 'e2', 'e3', 'e4']
const DEMO_GROUPS = ['g-flat', 'g-trip']
const DEMO_PEOPLE = ['p-maya', 'p-omar', 'p-lena']

/** Earlier versions shipped sample data. Remove it, keeping anything the user added themselves. */
export function stripSampleData(s: AppState): AppState {
  const entries = s.entries.filter((e) => !DEMO_ENTRIES.includes(e.id))
  const groups = s.groups.filter((g) => !DEMO_GROUPS.includes(g.id) || entries.some((e) => e.groupId === g.id))
  const people = s.people.filter(
    (p) =>
      !DEMO_PEOPLE.includes(p.id) ||
      groups.some((g) => g.memberIds.includes(p.id)) ||
      entries.some((e) => e.paidBy === p.id || p.id in e.splits),
  )
  return { ...s, entries, groups, people }
}

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return stripSampleData({ theme: 'system', onboarded: true, ...JSON.parse(raw) } as AppState)
  } catch {
    // corrupted or unavailable storage: start fresh
  }
  return { ...emptyState('USD'), onboarded: false }
}

export function useAppState() {
  const [state, setState] = useState<AppState>(load)
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state))
    } catch {
      // storage full or blocked; the app still works for this session
    }
  }, [state])
  return [state, setState] as const
}

export const emptyState = (currency: string, name = 'You'): AppState => ({
  currency,
  theme: 'system',
  onboarded: true,
  people: [{ id: ME, name }],
  groups: [],
  entries: [],
})

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'PKR', 'CAD', 'AUD', 'AED', 'SAR', 'QAR', 'TRY', 'CNY', 'MYR', 'THB', 'SGD', 'CHF']

const formatters = new Map<string, (cents: number) => string>()
export const makeFormatter = (currency: string) => {
  let format = formatters.get(currency)
  if (!format) {
    const fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency })
    formatters.set(currency, (format = (cents) => fmt.format(cents / 100)))
  }
  return format
}

const ZONES: Record<string, string> = {
  'Asia/Karachi': 'PKR', 'Asia/Kolkata': 'INR', 'Asia/Calcutta': 'INR', 'Asia/Dubai': 'AED', 'Asia/Riyadh': 'SAR', 'Asia/Qatar': 'QAR',
  'Europe/Istanbul': 'TRY', 'Asia/Shanghai': 'CNY', 'Asia/Kuala_Lumpur': 'MYR', 'Asia/Bangkok': 'THB', 'Asia/Singapore': 'SGD',
  'Europe/London': 'GBP', 'Europe/Zurich': 'CHF', 'America/Toronto': 'CAD', 'America/Vancouver': 'CAD',
}
/** A sensible first guess at the currency, from where the phone says it is. */
export function guessCurrency(zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''): string {
  return ZONES[zone] ?? (zone.startsWith('Australia/') ? 'AUD' : zone.startsWith('Europe/') ? 'EUR' : 'USD')
}

export const CATEGORIES = [
  { emoji: '🧾', label: 'General' },
  { emoji: '🛒', label: 'Groceries' },
  { emoji: '🍽️', label: 'Eating out' },
  { emoji: '🚗', label: 'Transport' },
  { emoji: '🏠', label: 'Rent' },
  { emoji: '💡', label: 'Utilities' },
  { emoji: '🛏️', label: 'Lodging' },
  { emoji: '🎬', label: 'Entertainment' },
  { emoji: '✈️', label: 'Travel' },
  { emoji: '🎁', label: 'Gifts' },
  { emoji: '🛍️', label: 'Shopping' },
  { emoji: '⛽', label: 'Fuel' },
  { emoji: '📱', label: 'Phone and internet' },
  { emoji: '💊', label: 'Health' },
  { emoji: '🎓', label: 'Education' },
  { emoji: '🧹', label: 'Household' },
  { emoji: '🧒', label: 'Kids' },
  { emoji: '🐾', label: 'Pets' },
  { emoji: '🏋️', label: 'Sports' },
  { emoji: '💼', label: 'Work' },
]
export const categoryLabel = (emoji?: string) => CATEGORIES.find((c) => c.emoji === emoji)?.label ?? 'General'

export const GROUP_EMOJIS = ['👥', '🏠', '🏕️', '✈️', '🍽️', '🎉', '💼', '❤️', '🏔️']

/** True when the parsed value looks like a Splitfriend backup. */
export function isBackup(v: unknown): v is AppState {
  const s = v as AppState
  return (
    !!s &&
    typeof s === 'object' &&
    typeof s.currency === 'string' &&
    Array.isArray(s.people) &&
    s.people.some((p) => p?.id === ME) &&
    Array.isArray(s.groups) &&
    Array.isArray(s.entries)
  )
}

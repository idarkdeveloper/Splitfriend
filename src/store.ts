import { useEffect, useState } from 'react'
import type { Entry } from './lib/money'

export const ME = 'me'

export interface Person {
  id: string
  name: string
}

export interface Group {
  id: string
  name: string
  emoji: string
  memberIds: string[]
  /** A hidden two-person group that holds non-group expenses with one friend. */
  direct?: boolean
}

export type Theme = 'system' | 'light' | 'dark'

export interface AppState {
  currency: string
  theme: Theme
  onboarded: boolean
  people: Person[]
  groups: Group[]
  entries: Entry[]
}

const KEY = 'splitfriend:v1'

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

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

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'PKR', 'CAD', 'AUD', 'AED']

export const makeFormatter = (currency: string) => {
  const fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency })
  return (cents: number) => fmt.format(cents / 100)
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
]
export const categoryLabel = (emoji?: string) => CATEGORIES.find((c) => c.emoji === emoji)?.label ?? 'General'

export const GROUP_EMOJIS = ['👥', '🏠', '🏕️', '✈️', '🍽️', '🎉', '💼', '❤️']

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

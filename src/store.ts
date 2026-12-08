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

export function demoState(name: string, currency: string): AppState {
  const d = today()
  return {
    currency,
    theme: 'system',
    onboarded: true,
    people: [
      { id: ME, name },
      { id: 'p-maya', name: 'Maya' },
      { id: 'p-omar', name: 'Omar' },
      { id: 'p-lena', name: 'Lena' },
    ],
    groups: [
      { id: 'g-flat', name: 'Flat 4B', emoji: '🏠', memberIds: [ME, 'p-maya', 'p-omar'] },
      { id: 'g-trip', name: 'Lake weekend', emoji: '🏕️', memberIds: [ME, 'p-maya', 'p-omar', 'p-lena'] },
    ],
    entries: [
      {
        id: 'e1', groupId: 'g-flat', kind: 'expense', description: 'Groceries', category: '🛒',
        amount: 8640, paidBy: ME, splits: { [ME]: 2880, 'p-maya': 2880, 'p-omar': 2880 }, date: d, splitType: 'equal',
      },
      {
        id: 'e2', groupId: 'g-flat', kind: 'expense', description: 'Internet bill', category: '💡',
        amount: 6000, paidBy: 'p-maya', splits: { [ME]: 2000, 'p-maya': 2000, 'p-omar': 2000 }, date: d, splitType: 'equal',
      },
      {
        id: 'e3', groupId: 'g-trip', kind: 'expense', description: 'Cabin rental', category: '🛏️',
        amount: 42000, paidBy: 'p-lena',
        splits: { [ME]: 10500, 'p-maya': 10500, 'p-omar': 10500, 'p-lena': 10500 }, date: d, splitType: 'equal',
      },
      {
        id: 'e4', groupId: 'g-trip', kind: 'expense', description: 'Gas', category: '🚗',
        amount: 7200, paidBy: ME, splits: { [ME]: 1800, 'p-maya': 1800, 'p-omar': 1800, 'p-lena': 1800 }, date: d, splitType: 'equal',
      },
    ],
  }
}

function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { theme: 'system', onboarded: true, ...JSON.parse(raw) } as AppState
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

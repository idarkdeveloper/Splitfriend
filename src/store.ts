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
}

export interface AppState {
  currency: string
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

function demoState(): AppState {
  const d = today()
  return {
    currency: 'USD',
    people: [
      { id: ME, name: 'You' },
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
    if (raw) return JSON.parse(raw) as AppState
  } catch {
    // corrupted or unavailable storage: fall through to demo data
  }
  return demoState()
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

export const emptyState = (currency: string): AppState => ({
  currency,
  people: [{ id: ME, name: 'You' }],
  groups: [],
  entries: [],
})

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'PKR', 'CAD', 'AUD', 'AED']

export const makeFormatter = (currency: string) => {
  const fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency })
  return (cents: number) => fmt.format(cents / 100)
}

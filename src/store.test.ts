import { describe, expect, it } from 'vitest'
import { ME, emptyState, stripSampleData, type AppState } from './store'

const entry = (id: string, groupId: string, paidBy: string) => ({
  id, groupId, kind: 'expense' as const, description: 'x', amount: 1000, paidBy, splits: { [ME]: 500, [paidBy]: 500 }, date: '2026-01-01',
})

describe('stripSampleData', () => {
  const old: AppState = {
    ...emptyState('USD'),
    people: [{ id: ME, name: 'You' }, { id: 'p-maya', name: 'Maya' }, { id: 'p-omar', name: 'Omar' }, { id: 'real', name: 'Zed' }],
    groups: [
      { id: 'g-flat', name: 'Flat 4B', emoji: '🏠', memberIds: [ME, 'p-maya', 'p-omar'] },
      { id: 'g-trip', name: 'Lake weekend', emoji: '🏕️', memberIds: [ME, 'p-maya'] },
      { id: 'mine', name: 'Mine', emoji: '👥', memberIds: [ME, 'real'] },
    ],
    entries: [entry('e1', 'g-flat', 'p-maya'), entry('e3', 'g-trip', 'p-maya'), entry('u1', 'mine', 'real')],
  }

  it('removes untouched sample data and keeps the user\'s own', () => {
    const s = stripSampleData(old)
    expect(s.entries.map((e) => e.id)).toEqual(['u1'])
    expect(s.groups.map((g) => g.id)).toEqual(['mine'])
    expect(s.people.map((p) => p.id)).toEqual([ME, 'real'])
  })

  it('keeps a sample group the user added their own expense to', () => {
    const s = stripSampleData({ ...old, entries: [...old.entries, entry('u2', 'g-flat', 'p-omar')] })
    expect(s.groups.map((g) => g.id)).toEqual(['g-flat', 'mine'])
    expect(s.people.map((p) => p.id)).toEqual([ME, 'p-maya', 'p-omar', 'real'])
    expect(s.entries.map((e) => e.id)).toEqual(['u1', 'u2'])
  })
})

import { describe, expect, it } from 'vitest'
import { balancesWith, type Entry } from './money'
import { mergePeople } from './people'
import { guessCategory, suggestions } from './suggest'

const base = (id: string, groupId: string, paidBy: string, splits: Record<string, number>, extra: Partial<Entry> = {}): Entry => ({
  id, groupId, kind: 'expense', description: id, amount: Object.values(splits).reduce((a, b) => a + b, 0), paidBy, splits, date: '2026-12-01', ...extra,
})

describe('mergePeople', () => {
  const book = {
    people: [{ id: 'me', name: 'A' }, { id: 'old', name: 'Sara', mine: true }, { id: 'u_1', name: 'Sara K', linked: true }],
    groups: [
      { id: 'g', name: 'Trip', emoji: 'x', memberIds: ['me', 'old', 'u_1'], currency: 'PKR' },
      { id: 'd1', name: '', emoji: 'x', memberIds: ['me', 'old'], direct: true, currency: 'PKR' },
      { id: 'd2', name: '', emoji: 'x', memberIds: ['me', 'u_1'], direct: true, currency: 'PKR' },
    ],
    entries: [
      base('hotel', 'g', 'me', { me: 100, old: 100, u_1: 100 }, { splitType: 'equal' }),
      base('fuel', 'g', 'old', { me: 50, old: 50 }, { splitType: 'percent', inputs: { me: '50', old: '50' } }),
      base('lunch', 'd1', 'me', { me: 10, old: 10 }),
      base('tea', 'd2', 'u_1', { me: 5, u_1: 5 }),
      { ...base('pay', 'g', 'old', { u_1: 30 }), kind: 'payment' as const },
    ],
  }
  it('adds up to the same balance, in one person', () => {
    const ids = ['g', 'd1', 'd2']
    const before = balancesWith(book.entries, ids, 'me')
    const out = mergePeople(book, 'old', 'u_1')
    if (typeof out === 'string') throw new Error(out)
    expect(balancesWith(out.entries, ids, 'me')).toEqual({ u_1: before.old + before.u_1 })
    expect(out.people.map((p) => p.id)).toEqual(['me', 'u_1'])
    expect(out.groups.map((g) => g.id)).toEqual(['g', 'd2'])
    expect(out.groups[0].memberIds).toEqual(['me', 'u_1'])
    expect(out.entries.find((e) => e.id === 'lunch')?.groupId).toBe('d2')
    expect(out.entries.find((e) => e.id === 'hotel')).toMatchObject({ splitType: 'exact', splits: { me: 100, u_1: 200 }, inputs: { u_1: '2.00' } })
    expect(out.entries.find((e) => e.id === 'fuel')?.inputs).toEqual({ me: '50', u_1: '50' })
    expect(out.entries.some((e) => e.id === 'pay')).toBe(false)
    expect(JSON.stringify(out)).not.toContain('"old"')
  })
  it('refuses when one-to-one expenses use two currencies', () => {
    const groups = book.groups.map((g) => (g.id === 'd2' ? { ...g, currency: 'USD' } : g))
    expect(typeof mergePeople({ ...book, groups }, 'old', 'u_1')).toBe('string')
  })
})

describe('categories and suggestions', () => {
  const past = [base('Chai', 'g', 'me', { me: 1 }, { description: 'Chai', category: '🎬', date: '2026-12-02' }), base('Rent', 'h', 'me', { me: 1 }, { description: 'Rent Dec', category: '🏠' })]
  it('knows common words, whole words only, and learns from what you chose before', () => {
    expect(guessCategory('Uber to airport', [])).toBe('🚗')
    expect(guessCategory('K-Electric bill', [])).toBe('💡')
    expect(guessCategory('carpet', [])).toBeUndefined()
    expect(guessCategory('chai', past)).toBe('🎬')
    expect(guessCategory('', past)).toBeUndefined()
  })
  it('suggests matching past descriptions, this group first', () => {
    expect(suggestions('', past, 'g').map((s) => s.description)).toEqual(['Chai', 'Rent Dec'])
    expect(suggestions('re', past, 'g').map((s) => s.description)).toEqual(['Rent Dec'])
    expect(suggestions('Chai', past, 'g')).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { findDuplicate, whatChanged } from './history'
import type { Entry } from './money'

const e = (extra: Partial<Entry> = {}): Entry => ({ id: '1', groupId: 'g', kind: 'expense', description: 'Dinner', amount: 500, paidBy: 'a', splits: { a: 250, b: 250 }, date: '2026-12-01', ...extra })
const show = { money: (c: number) => `Rs ${c}`, nameOf: (id: string) => id.toUpperCase(), date: (d: string) => d.slice(8), category: (c?: string) => c ?? '-' }

describe('whatChanged', () => {
  it('names each change once', () => {
    expect(whatChanged(e(), e({ amount: 700, splits: { a: 350, b: 350 } }), show)).toEqual(['Rs 500 → Rs 700'])
    expect(whatChanged(e(), e({ description: 'Lunch', paidBy: 'b', date: '2026-12-02' }), show)).toEqual(['“Dinner” → “Lunch”', '01 → 02', 'paid by A → B'])
    expect(whatChanged(e(), e({ splits: { a: 100, b: 400 } }), show)).toEqual(['who owes what'])
    expect(whatChanged(e(), e(), show)).toEqual([])
  })
})

describe('findDuplicate', () => {
  it('matches the same amount on the same day in the same group only', () => {
    expect(findDuplicate([e()], e({ id: '2', description: 'Food' }))?.id).toBe('1')
    expect(findDuplicate([e()], e({ groupId: 'h' }))).toBeUndefined()
    expect(findDuplicate([e()], e({ date: '2026-12-02' }))).toBeUndefined()
    expect(findDuplicate([e({ kind: 'payment' })], e())).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { allocate, balancesWith, computeSplit, netBalances, parseCents, simplifyDebts, toCsv, type Entry } from './money'

const entry = (e: Partial<Entry> & Pick<Entry, 'amount' | 'paidBy' | 'splits'>): Entry => ({
  id: Math.random().toString(36),
  groupId: 'g',
  kind: 'expense',
  description: 'x',
  date: '2026-01-01',
  ...e,
})

describe('parseCents', () => {
  it('parses valid amounts', () => {
    expect(parseCents('12')).toBe(1200)
    expect(parseCents('12.5')).toBe(1250)
    expect(parseCents('0.07')).toBe(7)
    expect(parseCents('.5')).toBe(50)
    expect(parseCents('1,234.56')).toBe(123456)
  })
  it('rejects invalid amounts', () => {
    for (const bad of ['', '.', 'abc', '1.234', '-5']) expect(parseCents(bad)).toBeNull()
  })
})

describe('allocate', () => {
  it('never loses a cent', () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333])
    expect(allocate(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100)
    expect(allocate(1, [1, 1])).toEqual([1, 0])
  })
  it('respects weights', () => {
    expect(allocate(1000, [50, 30, 20])).toEqual([500, 300, 200])
    expect(allocate(999, [2, 1])).toEqual([666, 333])
  })
})

describe('computeSplit', () => {
  it('splits equally', () => {
    expect(computeSplit('equal', 1000, ['a', 'b', 'c'], {})).toEqual({
      ok: true,
      splits: { a: 334, b: 333, c: 333 },
    })
  })
  it('validates exact amounts', () => {
    expect(computeSplit('exact', 1000, ['a', 'b'], { a: '7', b: '3' })).toEqual({
      ok: true,
      splits: { a: 700, b: 300 },
    })
    expect(computeSplit('exact', 1000, ['a', 'b'], { a: '7', b: '2' }).ok).toBe(false)
  })
  it('validates percentages', () => {
    expect(computeSplit('percent', 1000, ['a', 'b'], { a: '75', b: '25' })).toEqual({
      ok: true,
      splits: { a: 750, b: 250 },
    })
    expect(computeSplit('percent', 1000, ['a', 'b'], { a: '75', b: '20' }).ok).toBe(false)
  })
  it('splits by shares', () => {
    expect(computeSplit('shares', 900, ['a', 'b'], { a: '2', b: '1' })).toEqual({
      ok: true,
      splits: { a: 600, b: 300 },
    })
  })
  it('needs participants', () => {
    expect(computeSplit('equal', 1000, [], {}).ok).toBe(false)
  })
})

describe('balances', () => {
  const entries = [
    entry({ amount: 3000, paidBy: 'a', splits: { a: 1000, b: 1000, c: 1000 } }),
    entry({ amount: 1500, paidBy: 'b', splits: { a: 500, b: 500, c: 500 } }),
  ]

  it('computes net positions that sum to zero', () => {
    const net = netBalances(entries)
    expect(net).toEqual({ a: 1500, b: 0, c: -1500 })
  })

  it('simplifies a debt chain into one payment', () => {
    // b owes a 10, c owes b 10  =>  c pays a 10
    expect(simplifyDebts({ a: 1000, b: 0, c: -1000 })).toEqual([{ from: 'c', to: 'a', amount: 1000 }])
  })

  it('settles everyone with at most n-1 payments', () => {
    const net = { a: 5000, b: -1000, c: -2500, d: -1500 }
    const transfers = simplifyDebts(net)
    expect(transfers.length).toBeLessThanOrEqual(3)
    const after: Record<string, number> = { ...net }
    for (const t of transfers) {
      after[t.from] += t.amount
      after[t.to] -= t.amount
    }
    expect(Object.values(after).every((v) => v === 0)).toBe(true)
  })

  it('treats a payment as settling debt', () => {
    const settled = [...entries, entry({ kind: 'payment', amount: 1500, paidBy: 'c', splits: { a: 1500 } })]
    expect(simplifyDebts(netBalances(settled))).toEqual([])
  })

  it('reports balances relative to one person', () => {
    expect(balancesWith(entries, ['g'], 'a')).toEqual({ c: 1500 })
    expect(balancesWith(entries, ['g'], 'c')).toEqual({ a: -1500 })
  })
})

describe('toCsv', () => {
  it('writes one row per entry and escapes commas and quotes', () => {
    const csv = toCsv(
      [entry({ description: 'Pizza, "large"', amount: 1000, paidBy: 'a', splits: { a: 500, b: 500 } })],
      ['a', 'b'],
      (id) => id.toUpperCase(),
    )
    expect(csv.split('\n')).toEqual([
      'Date,Type,Description,Paid by,Amount,A,B,Note',
      '2026-01-01,Expense,"Pizza, ""large""",A,10.00,5.00,5.00,',
    ])
  })
})

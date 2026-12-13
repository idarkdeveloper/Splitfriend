import { describe, expect, it } from 'vitest'
import { advanceRepeats, allocate, balancesWith, computeSplit, evalAmount, groupTransfers, itemSplit, scaleSplit, monthlyShare, netBalances, nextRepeatDate, parseCents, repeatId, simplifyDebts, toCsv, type Entry } from './money'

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

describe('pairwise debts', () => {
  const e = (id: string, paidBy: string, amount: number, splits: Record<string, number>): Entry => ({ id, groupId: 'g', kind: 'expense', description: id, amount, paidBy, splits, date: '2026-01-01' })
  it('keeps each debt between the two people it belongs to', () => {
    // a paid 300 for all three; b paid 300 for b and c
    const entries = [e('1', 'a', 300, { a: 100, b: 100, c: 100 }), e('2', 'b', 300, { b: 150, c: 150 })]
    expect(groupTransfers(entries, 'g', false)).toEqual([
      { from: 'c', to: 'b', amount: 150 },
      { from: 'b', to: 'a', amount: 100 },
      { from: 'c', to: 'a', amount: 100 },
    ])
    // simplified: b is +50, a is +200, c is -250
    expect(groupTransfers(entries, 'g')).toEqual([
      { from: 'c', to: 'a', amount: 200 },
      { from: 'c', to: 'b', amount: 50 },
    ])
  })
  it('lets a payment cancel a debt', () => {
    const entries: Entry[] = [e('1', 'a', 200, { a: 100, b: 100 }), { ...e('2', 'b', 100, { a: 100 }), kind: 'payment' }]
    expect(groupTransfers(entries, 'g', false)).toEqual([])
  })
})

describe('itemSplit', () => {
  it('shares each item between the people who had it and spreads the rest in proportion', () => {
    const items = [
      { name: 'Pizza', cents: 1000, who: ['a', 'b'] },
      { name: 'Juice', cents: 200, who: ['a'] },
    ]
    expect(itemSplit(1200, items)).toEqual({ ok: true, splits: { a: 700, b: 500 } })
    // 240 of tax and tip on top: a had 700 of 1200, b had 500
    expect(itemSplit(1440, items)).toEqual({ ok: true, splits: { a: 840, b: 600 } })
    expect(itemSplit(1000, items).ok).toBe(false)
    expect(itemSplit(1200, [{ name: 'Pizza', cents: 1000, who: [] }]).ok).toBe(false)
    expect(itemSplit(1200, []).ok).toBe(false)
  })
  it('resizes a split to a new total without losing a cent', () => {
    const out = scaleSplit({ a: 700, b: 500 }, 333333)
    expect(out.a + out.b).toBe(333333)
    expect(out.a).toBeGreaterThan(out.b)
  })
})

describe('computeSplit', () => {
  it('shares what is left equally after adjustments', () => {
    expect(computeSplit('adjust', 1000, ['a', 'b', 'c'], { a: '1.00' })).toEqual({ ok: true, splits: { a: 400, b: 300, c: 300 } })
    expect(computeSplit('adjust', 1000, ['a', 'b'], {})).toEqual({ ok: true, splits: { a: 500, b: 500 } })
    expect(computeSplit('adjust', 1000, ['a', 'b'], { a: '11' }).ok).toBe(false)
    expect(computeSplit('adjust', 1000, ['a', 'b'], { a: 'x' }).ok).toBe(false)
  })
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

describe('evalAmount', () => {
  it('reads plain amounts like parseCents', () => {
    expect(evalAmount('12.5')).toBe(1250)
    expect(evalAmount('')).toBeNull()
  })
  it('adds, subtracts, multiplies and divides with the usual precedence', () => {
    expect(evalAmount('1200+350')).toBe(155000)
    expect(evalAmount('100-20.5')).toBe(7950)
    expect(evalAmount('10+2×3')).toBe(1600)
    expect(evalAmount('900÷3')).toBe(30000)
    expect(evalAmount('10/3')).toBe(333)
  })
  it('rejects malformed or negative sums', () => {
    expect(evalAmount('12+')).toBeNull()
    expect(evalAmount('+5')).toBeNull()
    expect(evalAmount('5-10')).toBeNull()
    expect(evalAmount('5/0')).toBeNull()
    expect(evalAmount('abc')).toBeNull()
  })
})

describe('monthlyShare', () => {
  const e = (date: string, share: number, kind: Entry['kind'] = 'expense'): Entry => ({
    id: date + share,
    groupId: 'g',
    kind,
    description: 'x',
    amount: share * 2,
    paidBy: 'a',
    splits: { me: share, a: share },
    date,
  })
  it('totals my share per month across a year boundary and ignores payments', () => {
    const rows = monthlyShare([e('2026-01-05', 500), e('2025-12-31', 200), e('2025-12-01', 100), e('2026-01-09', 900, 'payment')], 'me', '2026-01-15', 3)
    expect(rows).toEqual([
      { month: '2025-11', cents: 0 },
      { month: '2025-12', cents: 300 },
      { month: '2026-01', cents: 500 },
    ])
  })
})

describe('several payers', () => {
  it('credits each payer with what they paid', () => {
    const e: Entry = {
      id: '1', groupId: 'g', kind: 'expense', description: 'Dinner', amount: 900, paidBy: 'a',
      payers: { a: 600, b: 300 }, splits: { a: 300, b: 300, c: 300 }, date: '2026-01-01',
    }
    expect(netBalances([e])).toEqual({ a: 300, b: 0, c: -300 })
    expect(toCsv([e], ['a', 'b', 'c'], (id) => id.toUpperCase()).split('\n')[1]).toContain('A + B')
  })
})

describe('repeating expenses', () => {
  const rent: Entry = {
    id: '70000000-0000-4000-8000-000000000007', groupId: 'g', kind: 'expense', description: 'Rent', amount: 1000, paidBy: 'a',
    splits: { a: 500, b: 500 }, date: '2026-01-31', repeat: 'monthly', receipt: 'r.jpg', comments: [{ id: 'c', by: 'a', text: 'hi', at: '2026-01-31T00:00:00Z' }],
  }
  it('steps dates by a week or a month, clamping to short months', () => {
    expect(nextRepeatDate('2026-12-28', 'weekly')).toBe('2027-01-04')
    expect(nextRepeatDate('2026-01-31', 'monthly')).toBe('2026-02-28')
    expect(nextRepeatDate('2026-12-15', 'monthly')).toBe('2027-01-15')
  })
  it('does nothing before the next date', () => {
    const list = [rent]
    expect(advanceRepeats(list, '2026-02-27')).toBe(list)
  })
  it('creates every copy that is due and moves the marker to the newest', () => {
    const out = advanceRepeats([rent], '2026-04-01')
    expect(out.map((e) => [e.date, e.repeat])).toEqual([
      ['2026-01-31', undefined],
      ['2026-02-28', undefined],
      ['2026-03-28', 'monthly'],
    ])
    expect(out[0].receipt).toBe('r.jpg')
    expect(out[1].receipt).toBeUndefined()
    expect(out[1].comments).toBeUndefined()
    expect(new Set(out.map((e) => e.id)).size).toBe(3)
  })
  it('agrees with a copy another phone already made', () => {
    const once = advanceRepeats([rent], '2026-03-01')
    const stale = [rent, once[1]] // this phone still has the marker on the original
    const merged = advanceRepeats(stale, '2026-03-01')
    expect(merged).toHaveLength(2)
    expect(merged[0].repeat).toBeUndefined()
    expect(repeatId(rent.id, '2026-02-28')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

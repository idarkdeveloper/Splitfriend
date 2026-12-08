// All amounts are integer minor units (cents) to avoid floating point drift.

export type Split = Record<string, number>

/** A ledger entry. A payment is modelled as an entry whose whole amount is "owed" by the receiver. */
export interface Entry {
  id: string
  groupId: string
  kind: 'expense' | 'payment'
  description: string
  amount: number
  paidBy: string
  splits: Split
  date: string
  category?: string
  note?: string
  splitType?: SplitType
  /** Raw per-person inputs (amounts, percentages or shares) kept so an expense can be edited. */
  inputs?: Record<string, string>
}

export type SplitType = 'equal' | 'exact' | 'percent' | 'shares'

export interface Transfer {
  from: string
  to: string
  amount: number
}

/** Parse a user-typed amount like "12.5" into cents. Returns null when invalid. */
export function parseCents(text: string): number | null {
  const t = text.trim().replace(/,/g, '')
  if (!/^\d*(\.\d{0,2})?$/.test(t) || t === '' || t === '.') return null
  const [whole, frac = ''] = t.split('.')
  return Number(whole || '0') * 100 + Number(frac.padEnd(2, '0'))
}

/**
 * Split `total` proportionally to `weights` so the parts always sum to exactly `total`.
 * Leftover cents go to the largest fractional remainders (ties: earliest first).
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum <= 0) throw new Error('Weights must sum to a positive number')
  const raw = weights.map((w) => (total * w) / sum)
  const out = raw.map(Math.floor)
  const leftover = total - out.reduce((a, b) => a + b, 0)
  const order = raw
    .map((r, i) => ({ frac: r - Math.floor(r), i }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (let k = 0; k < leftover; k++) out[order[k].i]++
  return out
}

export type SplitResult = { ok: true; splits: Split } | { ok: false; error: string }

/** Turn the split form's inputs into per-person cents. */
export function computeSplit(
  type: SplitType,
  total: number,
  participants: string[],
  inputs: Record<string, string>,
): SplitResult {
  if (participants.length === 0) return { ok: false, error: 'Pick at least one person to split with.' }
  const zip = (parts: number[]): Split => Object.fromEntries(participants.map((p, i) => [p, parts[i]]))

  if (type === 'equal') return { ok: true, splits: zip(allocate(total, participants.map(() => 1))) }

  if (type === 'exact') {
    const parts = participants.map((p) => parseCents(inputs[p] ?? '') ?? 0)
    const sum = parts.reduce((a, b) => a + b, 0)
    if (sum !== total) {
      const diff = (Math.abs(total - sum) / 100).toFixed(2)
      return { ok: false, error: `Amounts are ${diff} ${sum < total ? 'short of' : 'over'} the total.` }
    }
    return { ok: true, splits: zip(parts) }
  }

  const weights = participants.map((p) => Number(inputs[p] ?? ''))
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) return { ok: false, error: 'Enter valid numbers.' }
  const sum = weights.reduce((a, b) => a + b, 0)
  if (type === 'percent' && Math.abs(sum - 100) > 1e-9)
    return { ok: false, error: `Percentages add up to ${+sum.toFixed(2)}%, not 100%.` }
  if (sum <= 0) return { ok: false, error: 'Enter at least one share.' }
  return { ok: true, splits: zip(allocate(total, weights)) }
}

/** Net position per person: positive = is owed money, negative = owes money. */
export function netBalances(entries: Entry[]): Record<string, number> {
  const net: Record<string, number> = {}
  for (const e of entries) {
    net[e.paidBy] = (net[e.paidBy] ?? 0) + e.amount
    for (const [p, share] of Object.entries(e.splits)) net[p] = (net[p] ?? 0) - share
  }
  return net
}

/** Reduce net balances to a small set of payments that settles everyone up. */
export function simplifyDebts(net: Record<string, number>): Transfer[] {
  const debtors = Object.entries(net)
    .filter(([, v]) => v < 0)
    .map(([id, v]) => ({ id, left: -v }))
    .sort((a, b) => b.left - a.left || a.id.localeCompare(b.id))
  const creditors = Object.entries(net)
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ id, left: v }))
    .sort((a, b) => b.left - a.left || a.id.localeCompare(b.id))
  const transfers: Transfer[] = []
  let d = 0
  let c = 0
  while (d < debtors.length && c < creditors.length) {
    const amount = Math.min(debtors[d].left, creditors[c].left)
    transfers.push({ from: debtors[d].id, to: creditors[c].id, amount })
    debtors[d].left -= amount
    creditors[c].left -= amount
    if (debtors[d].left === 0) d++
    if (creditors[c].left === 0) c++
  }
  return transfers
}

/** Suggested settlements for one group. */
export function groupTransfers(entries: Entry[], groupId: string): Transfer[] {
  return simplifyDebts(netBalances(entries.filter((e) => e.groupId === groupId)))
}

/** What each other person owes `me` (positive) or is owed by `me` (negative), across all groups. */
export function balancesWith(entries: Entry[], groupIds: string[], me: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const g of groupIds) {
    for (const t of groupTransfers(entries, g)) {
      if (t.to === me) out[t.from] = (out[t.from] ?? 0) + t.amount
      else if (t.from === me) out[t.to] = (out[t.to] ?? 0) - t.amount
    }
  }
  return out
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** Spreadsheet export of a group's ledger: one row per entry, one share column per member. */
export function toCsv(entries: Entry[], memberIds: string[], nameOf: (id: string) => string): string {
  const fixed = (c: number) => (c / 100).toFixed(2)
  const rows = [['Date', 'Type', 'Description', 'Paid by', 'Amount', ...memberIds.map(nameOf), 'Note']]
  for (const e of entries)
    rows.push([
      e.date,
      e.kind === 'payment' ? 'Payment' : 'Expense',
      e.description,
      nameOf(e.paidBy),
      fixed(e.amount),
      ...memberIds.map((id) => fixed(e.splits[id] ?? 0)),
      e.note ?? '',
    ])
  return rows.map((r) => r.map(csvCell).join(',')).join('\n')
}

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
  /** Set on the newest copy of a repeating expense; the next copy is made when its date arrives. */
  repeat?: Repeat
  /** Who paid how much when more than one person paid. Sums to `amount`; `paidBy` is then the largest payer. */
  payers?: Split
  /** Storage path of an attached receipt photo. */
  receipt?: string
  comments?: Comment[]
  /** Receipt lines for an itemised split, in the currency the expense was entered in. */
  items?: Item[]
  /** Set when the expense was paid in another currency: the original amount and the rate used. */
  fx?: Fx
}

export interface Item {
  name: string
  cents: number
  /** Who shared this item. */
  who: string[]
}
export interface Fx {
  currency: string
  /** Amount in that currency, in its minor units. */
  amount: number
  /** How much one unit of it is worth in the app's currency. */
  rate: number
}

export type Repeat = 'weekly' | 'monthly'
export interface Comment {
  id: string
  by: string
  text: string
  /** ISO timestamp */
  at: string
}

/** What each person paid towards an entry. */
export const paidShares = (e: Entry): Split => e.payers ?? { [e.paidBy]: e.amount }

/** The date one period after `date` (YYYY-MM-DD). A monthly repeat on the 31st lands on the last day of shorter months. */
export function nextRepeatDate(date: string, repeat: Repeat): string {
  const [y, m, d] = date.split('-').map(Number)
  const iso = (t: Date) => t.toISOString().slice(0, 10)
  if (repeat === 'weekly') return iso(new Date(Date.UTC(y, m - 1, d + 7)))
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return iso(new Date(Date.UTC(y, m, Math.min(d, lastDay))))
}

/** A stable id for the copy of `parentId` due on `date`, so two phones creating the same copy agree on it. */
export function repeatId(parentId: string, date: string): string {
  const hash = (seed: number) => {
    let h = seed
    for (const ch of `${parentId}|${date}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0
    return h.toString(16).padStart(8, '0')
  }
  const hex = hash(0x811c9dc5) + hash(0x9e3779b9) + hash(0x85ebca6b) + hash(0xc2b2ae35)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Create the copies of repeating expenses that have come due by `today`. The repeat marker moves to the
 * newest copy. Returns the same array when nothing is due.
 */
export function advanceRepeats(entries: Entry[], today: string): Entry[] {
  let out = entries
  for (const start of entries) {
    let cur = start
    for (let guard = 0; cur.repeat && cur.kind === 'expense' && guard < 120; guard++) {
      const date = nextRepeatDate(cur.date, cur.repeat)
      if (date > today) break
      const id = repeatId(cur.id, date)
      const { repeat, ...settled } = cur
      const existing = out.find((e) => e.id === id)
      // Comments and the receipt belong to the occurrence they were added to, not to later ones.
      const { comments: _c, receipt: _r, ...carried } = cur
      const next: Entry = existing ?? { ...carried, id, date, repeat }
      const curId = cur.id
      out = out.map((e) => (e.id === curId ? settled : e))
      if (!existing) out = [...out, next]
      cur = next
    }
  }
  return out
}

export type SplitType = 'equal' | 'exact' | 'percent' | 'shares' | 'adjust' | 'items'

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
 * Like parseCents, but also accepts a simple sum such as "1200+350" or "900/3" (× and ÷ work too).
 * Returns null for anything malformed or negative.
 */
export function evalAmount(text: string): number | null {
  const t = text.replace(/[,\s]/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
  if (!/[+\-*/]/.test(t)) return parseCents(t)
  if (!/^(\d+\.?\d*|\.\d+)([+\-*/](\d+\.?\d*|\.\d+))*$/.test(t)) return null
  const nums = t.split(/[+\-*/]/).map(Number)
  const ops = t.match(/[+\-*/]/g) ?? []
  // Multiply and divide first, then add up the remaining terms.
  const terms = [nums[0]]
  const signs: number[] = []
  ops.forEach((op, i) => {
    const n = nums[i + 1]
    if (op === '*') terms[terms.length - 1] *= n
    else if (op === '/') terms[terms.length - 1] /= n
    else {
      signs.push(op === '+' ? 1 : -1)
      terms.push(n)
    }
  })
  const total = terms.slice(1).reduce((sum, term, i) => sum + signs[i] * term, terms[0])
  const cents = Math.round(total * 100)
  return Number.isFinite(cents) && cents >= 0 ? cents : null
}

/** One person's share of expenses per month ("YYYY-MM"), for the last `count` months ending at `now`. */
export function monthlyShare(entries: Entry[], personId: string, now: string, count = 6): { month: string; cents: number }[] {
  const [y, m] = now.split('-').map(Number)
  const months = Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  })
  return months.map((month) => ({
    month,
    cents: entries
      .filter((e) => e.kind === 'expense' && e.date.slice(0, 7) === month)
      .reduce((sum, e) => sum + (e.splits[personId] ?? 0), 0),
  }))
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

  if (type === 'items') return { ok: false, error: 'Add the items.' }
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

  if (type === 'adjust') {
    // Each person's extra comes off the top; what is left is shared equally.
    const extras = participants.map((p) => ((inputs[p] ?? '').trim() ? parseCents(inputs[p]) : 0))
    if (extras.some((x) => x === null)) return { ok: false, error: 'Enter valid adjustment amounts.' }
    const extra = (extras as number[]).reduce((a, b) => a + b, 0)
    if (extra > total) return { ok: false, error: 'The adjustments add up to more than the total.' }
    const base = allocate(total - extra, participants.map(() => 1))
    return { ok: true, splits: zip(base.map((b, i) => b + (extras as number[])[i])) }
  }

  const weights = participants.map((p) => Number(inputs[p] ?? ''))
  if (weights.some((w) => !Number.isFinite(w) || w < 0)) return { ok: false, error: 'Enter valid numbers.' }
  const sum = weights.reduce((a, b) => a + b, 0)
  if (type === 'percent' && Math.abs(sum - 100) > 1e-9)
    return { ok: false, error: `Percentages add up to ${+sum.toFixed(2)}%, not 100%.` }
  if (sum <= 0) return { ok: false, error: 'Enter at least one share.' }
  return { ok: true, splits: zip(allocate(total, weights)) }
}

/**
 * Split a bill by its items: each item is shared equally by the people who had it, and whatever the
 * total holds beyond the items (tax, tip, delivery) is spread in proportion to what each person had.
 */
export function itemSplit(total: number, items: Item[]): SplitResult {
  const priced = items.filter((i) => i.cents > 0)
  if (priced.length === 0) return { ok: false, error: 'Add at least one item with a price.' }
  const nobody = priced.find((i) => i.who.length === 0)
  if (nobody) return { ok: false, error: `Pick who shared ${nobody.name || 'each item'}.` }
  const had: Split = {}
  for (const item of priced) allocate(item.cents, item.who.map(() => 1)).forEach((c, i) => (had[item.who[i]] = (had[item.who[i]] ?? 0) + c))
  const sum = priced.reduce((a, i) => a + i.cents, 0)
  if (sum > total) return { ok: false, error: 'The items add up to more than the total.' }
  const people = Object.keys(had)
  const extra = allocate(total - sum, people.map((p) => had[p]))
  return { ok: true, splits: Object.fromEntries(people.map((p, i) => [p, had[p] + extra[i]])) }
}

/** The same shares, resized so they add up to `total` (used to turn a foreign-currency split into home currency). */
export function scaleSplit(split: Split, total: number): Split {
  const people = Object.keys(split)
  const parts = allocate(total, people.map((p) => split[p]))
  return Object.fromEntries(people.map((p, i) => [p, parts[i]]))
}

/** Net position per person: positive = is owed money, negative = owes money. */
export function netBalances(entries: Entry[]): Record<string, number> {
  const net: Record<string, number> = {}
  for (const e of entries) {
    for (const [p, paid] of Object.entries(paidShares(e))) net[p] = (net[p] ?? 0) + paid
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

/**
 * Who owes whom exactly, pair by pair, without rerouting debts through other people:
 * each person owes the payers of an expense their share of it, and opposite debts cancel.
 */
export function pairwiseDebts(entries: Entry[]): Transfer[] {
  const owed = new Map<string, number>()
  for (const e of entries) {
    const paid = paidShares(e)
    const payers = Object.keys(paid)
    for (const [person, share] of Object.entries(e.splits)) {
      allocate(share, payers.map((q) => paid[q])).forEach((part, i) => {
        if (payers[i] === person || part === 0) return
        // Keep one signed number per pair: positive means the first id owes the second.
        const [a, b] = [person, payers[i]].sort()
        owed.set(`${a}|${b}`, (owed.get(`${a}|${b}`) ?? 0) + (a === person ? part : -part))
      })
    }
  }
  return [...owed]
    .filter(([, v]) => v !== 0)
    .map(([key, v]): Transfer => {
      const [a, b] = key.split('|')
      return v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v }
    })
    .sort((x, y) => y.amount - x.amount || x.from.localeCompare(y.from))
}

/** Suggested settlements for one group: the fewest payments, or the exact pair-by-pair debts when `simplify` is off. */
export function groupTransfers(entries: Entry[], groupId: string, simplify = true): Transfer[] {
  const own = entries.filter((e) => e.groupId === groupId)
  return simplify ? simplifyDebts(netBalances(own)) : pairwiseDebts(own)
}

/** What each other person owes `me` (positive) or is owed by `me` (negative), across all groups. */
export function balancesWith(entries: Entry[], groupIds: string[], me: string, exact?: ReadonlySet<string>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const g of groupIds) {
    for (const t of groupTransfers(entries, g, !exact?.has(g))) {
      if (t.to === me) out[t.from] = (out[t.from] ?? 0) + t.amount
      else if (t.from === me) out[t.to] = (out[t.to] ?? 0) - t.amount
    }
  }
  return out
}

export const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** Spreadsheet export of a group's ledger: one row per entry, one share column per member. */
export function toCsv(entries: Entry[], memberIds: string[], nameOf: (id: string) => string): string {
  const fixed = (c: number) => (c / 100).toFixed(2)
  const rows = [['Date', 'Type', 'Description', 'Paid by', 'Amount', ...memberIds.map(nameOf), 'Note']]
  for (const e of entries)
    rows.push([
      e.date,
      e.kind === 'payment' ? 'Payment' : 'Expense',
      e.description,
      Object.keys(paidShares(e)).map(nameOf).join(' + '),
      fixed(e.amount),
      ...memberIds.map((id) => fixed(e.splits[id] ?? 0)),
      e.note ?? '',
    ])
  return rows.map((r) => r.map(csvCell).join(',')).join('\n')
}

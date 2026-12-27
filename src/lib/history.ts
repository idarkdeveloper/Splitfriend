import { paidShares, type Entry } from './money'

/** One recorded change to an expense or payment. */
export interface Change {
  id: number
  /** ISO timestamp */
  at: string
  action: 'add' | 'change' | 'delete'
  /** Local id of who did it. */
  by: string
  entryId: string
  before?: Entry
  after?: Entry
}

const same = (a: Record<string, number>, b: Record<string, number>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

/** What an edit changed, in words, e.g. "PKR 500 → PKR 700". */
export function whatChanged(
  before: Entry,
  after: Entry,
  show: { money: (cents: number) => string; nameOf: (id: string) => string; date: (iso: string) => string; category: (emoji?: string) => string },
): string[] {
  const out: string[] = []
  const add = (a: string, b: string) => out.push(`${a} → ${b}`)
  const payers = (e: Entry) => Object.keys(paidShares(e)).map(show.nameOf).join(' and ')
  if (before.description !== after.description) add(`“${before.description}”`, `“${after.description}”`)
  if (before.amount !== after.amount) add(show.money(before.amount), show.money(after.amount))
  if (before.date !== after.date) add(show.date(before.date), show.date(after.date))
  if (payers(before) !== payers(after)) add(`paid by ${payers(before)}`, payers(after))
  if (before.category !== after.category) add(show.category(before.category), show.category(after.category))
  // Shares always move with the amount, so only mention them when they changed on their own.
  if (before.amount === after.amount && !same(before.splits, after.splits)) out.push('who owes what')
  return out
}

/** An expense in the same group with the same amount on the same day: probably the same one, added twice. */
export const findDuplicate = (entries: Entry[], next: Pick<Entry, 'groupId' | 'amount' | 'date'>) =>
  entries.find((e) => e.kind === 'expense' && e.groupId === next.groupId && e.amount === next.amount && e.date === next.date)

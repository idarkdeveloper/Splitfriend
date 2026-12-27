// Joining two entries for the same person into one, for example a friend added by name
// who later joined as a separate member.
import { ME, type LocalGroup, type LocalPerson } from './sync'
import type { Entry } from './money'

interface Book {
  people: LocalPerson[]
  groups: LocalGroup[]
  entries: Entry[]
}

/** Replaces `from` with `into` everywhere and removes `from`. Returns an error message when that is not possible. */
export function mergePeople<T extends Book>(book: T, from: string, into: string): T | string {
  const directOf = (id: string) => book.groups.find((g) => g.direct && !g.deletedAt && g.memberIds.includes(id))
  const oldDirect = directOf(from)
  const newDirect = directOf(into)
  if (oldDirect && newDirect && oldDirect.currency !== newDirect.currency)
    return 'Your one-to-one expenses with them are in two different currencies, so they cannot be combined.'

  const id = (x: string) => (x === from ? into : x)
  const sum = (split: Record<string, number>) => {
    const out: Record<string, number> = {}
    for (const [k, v] of Object.entries(split)) out[id(k)] = (out[id(k)] ?? 0) + v
    return out
  }
  const list = (ids: string[]) => [...new Set(ids.map(id))]

  const mergeEntry = (e: Entry): Entry => {
    const { inputs, ...rest } = e
    const out: Entry = { ...rest, paidBy: id(e.paidBy), splits: sum(e.splits) }
    if (oldDirect && newDirect && e.groupId === oldDirect.id) out.groupId = newDirect.id
    if (e.payers) out.payers = sum(e.payers)
    if (e.items) out.items = e.items.map((i) => ({ ...i, who: list(i.who) }))
    if (from in e.splits && into in e.splits) {
      // Both had a share: the total stays right, but it no longer follows from the original split, so keep the amounts.
      delete out.items
      out.splitType = 'exact'
      out.inputs = Object.fromEntries(Object.entries(out.splits).map(([k, cents]) => [k, (cents / 100).toFixed(2)]))
      if (e.fx) delete out.fx
    } else if (inputs) out.inputs = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [id(k), v]))
    return out
  }

  return {
    ...book,
    people: book.people.filter((p) => p.id !== from),
    groups: book.groups
      .filter((g) => !(oldDirect && newDirect && g.id === oldDirect.id))
      .map((g) => {
        if (!g.memberIds.includes(from)) return g
        const { defaultSplit, ...rest } = g
        // A usual split naming both of them cannot be carried over.
        const usable = defaultSplit && !(defaultSplit.who.includes(from) && defaultSplit.who.includes(into))
        return {
          ...rest,
          memberIds: list(g.memberIds),
          ...(usable
            ? { defaultSplit: { ...defaultSplit, who: list(defaultSplit.who), inputs: Object.fromEntries(Object.entries(defaultSplit.inputs).map(([k, v]) => [id(k), v])) } }
            : {}),
        }
      }),
    entries: book.entries
      .map(mergeEntry)
      // A payment between the two would now be from someone to themselves.
      .filter((e) => !(e.kind === 'payment' && Object.keys(e.splits).length === 1 && e.paidBy in e.splits)),
  }
}

/** Friends who could be a second entry for `person`. Only someone you added by name can be folded into another. */
export const mergeTargets = (people: LocalPerson[], person: LocalPerson) => people.filter((p) => p.id !== ME && p.id !== person.id)

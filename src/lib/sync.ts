// Pure translation between the app's local state and the rows stored online.
//
// Online, a person is a row: either a user's own row or a placeholder a friend created for them.
// One user can therefore appear as several rows. Locally each user is one person:
//   'me'            the signed-in user
//   'u_<user id>'   another signed-up user
//   '<row id>'      a placeholder friend who has not joined yet
import type { Entry } from './money'

export const ME = 'me'

export interface LocalPerson {
  id: string
  name: string
  /** Has their own account. */
  linked?: boolean
  /** A placeholder this user created (so it can be invited, renamed or removed). */
  mine?: boolean
  inviteCode?: string
  /** How to pay this person, written by themselves. */
  payInfo?: string
}
/** The split a group normally uses for a new expense. */
export interface DefaultSplit {
  type: 'equal' | 'percent' | 'shares'
  who: string[]
  inputs: Record<string, string>
}
export interface LocalGroup {
  id: string
  name: string
  emoji: string
  memberIds: string[]
  direct?: boolean
  /** Shared notes for the group. */
  note?: string
  /** False when the group shows exact pair-by-pair debts instead of the fewest payments. */
  simplify?: boolean
  /** A code anyone can use to join this group. */
  inviteCode?: string
  /** The currency every amount in this group is in, the same for all its members. */
  currency?: string
  /** Day the group was deleted (YYYY-MM-DD). It is hidden, and can be restored for 30 days. */
  deletedAt?: string
  defaultSplit?: DefaultSplit
  /** Whether the signed-in user created this group; unset while it only exists on this device. */
  mine?: boolean
}
export interface LocalData {
  people: LocalPerson[]
  groups: LocalGroup[]
  entries: Entry[]
}

export interface PersonRow {
  id: string
  name: string
  user_id: string | null
  created_by: string
  invite_code: string | null
  pay_info?: string | null
}
export interface GroupRow {
  id: string
  name: string
  emoji: string
  direct: boolean
  note?: string | null
  simplify?: boolean | null
  invite_code?: string | null
  currency?: string | null
  deleted_at?: string | null
  created_by?: string | null
  default_split?: DefaultSplit | null
}
export interface MemberRow {
  group_id: string
  person_id: string
}
export interface EntryRow {
  id: string
  group_id: string
  kind: 'expense' | 'payment'
  description: string
  amount: number
  paid_by: string
  splits: Record<string, number>
  date: string
  category: string | null
  split_type: string | null
  inputs: Record<string, string> | null
  note: string | null
  repeat?: string | null
  payers?: Record<string, number> | null
  receipt?: string | null
  comments?: { id: string; by: string; text: string; at: string }[] | null
  items?: { name: string; cents: number; who: string[] }[] | null
  fx?: { currency: string; amount: number; rate: number } | null
}
export interface Rows {
  people: PersonRow[]
  groups: GroupRow[]
  members: MemberRow[]
  entries: EntryRow[]
}
export const emptyRows = (): Rows => ({ people: [], groups: [], members: [], entries: [] })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const newId = () => crypto.randomUUID()

const canon = (row: PersonRow, uid: string) => (row.user_id ? (row.user_id === uid ? ME : `u_${row.user_id}`) : row.id)
const isSelf = (row: PersonRow, uid: string) => row.user_id === uid && row.created_by === uid

function mapKeys<V>(obj: Record<string, V>, f: (k: string) => string, merge: (a: V, b: V) => V): Record<string, V> {
  const out: Record<string, V> = {}
  for (const [k, v] of Object.entries(obj)) {
    const key = f(k)
    out[key] = key in out ? merge(out[key], v) : v
  }
  return out
}

/** Build the local view of everything this user can see online. */
export function toLocal(rows: Rows, uid: string): LocalData {
  const byId = new Map(rows.people.map((p) => [p.id, p]))
  const idOf = (rowId: string) => {
    const row = byId.get(rowId)
    return row ? canon(row, uid) : rowId
  }

  const people = new Map<string, LocalPerson>()
  // A user's own row carries the name they chose, so it wins over placeholder names.
  const ordered = [...rows.people].sort((a, b) => Number(isSelf(b, b.user_id ?? '')) - Number(isSelf(a, a.user_id ?? '')))
  for (const row of ordered) {
    const id = canon(row, uid)
    const known = people.get(id)
    if (known) {
      if (row.user_id && row.pay_info && !known.payInfo) known.payInfo = row.pay_info
      continue
    }
    const person: LocalPerson = { id, name: row.name }
    if (row.user_id) person.linked = true
    else if (row.created_by === uid) {
      person.mine = true
      if (row.invite_code) person.inviteCode = row.invite_code
    }
    if (row.user_id && row.pay_info) person.payInfo = row.pay_info
    people.set(id, person)
  }
  const me = people.get(ME)
  people.delete(ME)

  const groups = rows.groups.map((g): LocalGroup => {
    const memberIds = [...new Set(rows.members.filter((m) => m.group_id === g.id && byId.has(m.person_id)).map((m) => idOf(m.person_id)))]
    memberIds.sort((a, b) => Number(b === ME) - Number(a === ME))
    return { id: g.id, name: g.name, emoji: g.emoji, memberIds, ...(g.direct ? { direct: true } : {}), ...(g.note ? { note: g.note } : {}), ...(g.simplify === false ? { simplify: false } : {}), ...(g.invite_code ? { inviteCode: g.invite_code } : {}), ...(g.currency ? { currency: g.currency } : {}), ...(g.deleted_at ? { deletedAt: g.deleted_at } : {}), ...(g.created_by ? { mine: g.created_by === uid } : {}), ...(g.default_split ? { defaultSplit: { type: g.default_split.type, who: [...new Set(g.default_split.who.map(idOf))], inputs: mapKeys(g.default_split.inputs, idOf, (a) => a) } } : {}) }
  })

  const entries = rows.entries.map((e): Entry => {
    const entry: Entry = {
      id: e.id,
      groupId: e.group_id,
      kind: e.kind,
      description: e.description,
      amount: e.amount,
      paidBy: idOf(e.paid_by),
      splits: mapKeys(e.splits, idOf, (a, b) => a + b),
      date: e.date,
    }
    if (e.category) entry.category = e.category
    if (e.split_type) entry.splitType = e.split_type as Entry['splitType']
    if (e.inputs) entry.inputs = mapKeys(e.inputs, idOf, (a) => a)
    if (e.note) entry.note = e.note
    if (e.repeat === 'weekly' || e.repeat === 'monthly') entry.repeat = e.repeat
    if (e.payers && Object.keys(e.payers).length) entry.payers = mapKeys(e.payers, idOf, (a, b) => a + b)
    if (e.receipt) entry.receipt = e.receipt
    if (e.comments?.length) entry.comments = e.comments.map((c) => ({ ...c, by: idOf(c.by) }))
    if (e.items?.length) entry.items = e.items.map((i) => ({ ...i, who: [...new Set(i.who.map(idOf))] }))
    if (e.fx) entry.fx = e.fx
    return entry
  })

  return { people: [{ id: ME, name: me?.name ?? 'You', ...(me?.payInfo ? { payInfo: me.payInfo } : {}) }, ...people.values()], groups, entries }
}

/** The rows the online store should hold so that it matches the local state. `prev` is what it holds now. */
export function toRows(local: LocalData, prev: Rows, uid: string): Rows {
  const self = prev.people.find((p) => isSelf(p, uid))
  if (!self) throw new Error('Account row missing')
  const localIds = new Set(local.people.map((p) => p.id))
  const localById = new Map(local.people.map((p) => [p.id, p]))

  const people: PersonRow[] = []
  for (const row of prev.people) {
    const id = canon(row, uid)
    const lp = localById.get(id)
    // Friends may only see one of this user's rows, so the payment details go on all of them.
    const pay_info = localById.get(ME)?.payInfo ?? null
    if (row.id === self.id) people.push({ ...row, name: lp?.name ?? row.name, pay_info })
    else if (row.user_id === uid) people.push({ ...row, pay_info })
    else if (row.created_by !== uid) people.push(row)
    else if (!localIds.has(id)) continue // a friend this user removed
    else if (row.user_id) people.push(row)
    else people.push({ ...row, name: lp!.name, invite_code: lp!.inviteCode ?? null })
  }
  const known = new Set(prev.people.map((p) => canon(p, uid)))
  for (const lp of local.people)
    if (!known.has(lp.id) && lp.id !== ME && !lp.id.startsWith('u_'))
      people.push({ id: lp.id, name: lp.name, user_id: null, created_by: uid, invite_code: lp.inviteCode ?? null })

  const rowById = new Map(prev.people.map((p) => [p.id, p]))
  const prevMembers = (gid: string) => prev.members.filter((m) => m.group_id === gid && rowById.has(m.person_id))
  /** The row to write for a local person inside a group: prefer the row already in that group. */
  const resolve = (id: string, gid: string) => {
    const inGroup = prevMembers(gid).find((m) => canon(rowById.get(m.person_id)!, uid) === id)
    if (inGroup) return inGroup.person_id
    if (id === ME) return self.id
    if (id.startsWith('u_')) return prev.people.find((p) => p.user_id === id.slice(2))?.id ?? id
    return id
  }

  const prevGroup = new Map(prev.groups.map((g) => [g.id, g]))
  const groups = local.groups.map((g): GroupRow => ({ id: g.id, name: g.name, emoji: g.emoji, direct: !!g.direct, note: g.note || null, simplify: g.simplify === false ? false : null, invite_code: g.inviteCode ?? null, currency: g.currency ?? null, deleted_at: g.deletedAt ?? null, created_by: prevGroup.has(g.id) ? (prevGroup.get(g.id)!.created_by ?? null) : uid,
    default_split: g.defaultSplit
      ? { type: g.defaultSplit.type, who: g.defaultSplit.who.map((id) => resolve(id, g.id)), inputs: mapKeys(g.defaultSplit.inputs, (id) => resolve(id, g.id), (a) => a) }
      : null,
  }))

  const members: MemberRow[] = []
  for (const g of local.groups) {
    const wanted = new Set(g.memberIds)
    const kept = prevMembers(g.id).filter((m) => wanted.has(canon(rowById.get(m.person_id)!, uid)))
    members.push(...kept)
    const covered = new Set(kept.map((m) => canon(rowById.get(m.person_id)!, uid)))
    for (const id of g.memberIds) if (!covered.has(id)) members.push({ group_id: g.id, person_id: resolve(id, g.id) })
  }
  // Memberships of people this user cannot see stay untouched.
  const liveGroups = new Set(local.groups.map((g) => g.id))
  members.push(...prev.members.filter((m) => liveGroups.has(m.group_id) && !rowById.has(m.person_id)))

  const entries = local.entries.map((e): EntryRow => {
    const r = (id: string) => resolve(id, e.groupId)
    return {
      id: e.id,
      group_id: e.groupId,
      kind: e.kind,
      description: e.description,
      amount: e.amount,
      paid_by: r(e.paidBy),
      splits: mapKeys(e.splits, r, (a, b) => a + b),
      date: e.date,
      category: e.category ?? null,
      split_type: e.splitType ?? null,
      inputs: e.inputs && Object.keys(e.inputs).length ? mapKeys(e.inputs, r, (a) => a) : null,
      note: e.note ?? null,
      repeat: e.repeat ?? null,
      payers: e.payers ? mapKeys(e.payers, r, (a, b) => a + b) : null,
      receipt: e.receipt ?? null,
      comments: e.comments?.length ? e.comments.map((c) => ({ ...c, by: r(c.by) })) : null,
      items: e.items?.length ? e.items.map((i) => ({ ...i, who: i.who.map(r) })) : null,
      fx: e.fx ?? null,
    }
  })

  return { people, groups, members, entries }
}

const stable = (v: unknown): string =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v)
        // A missing column and an empty one mean the same thing (rows saved before a column existed lack it).
        .filter((k) => (v as Record<string, unknown>)[k] != null)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
        .join(',')}}`
    : JSON.stringify(v)

export interface TableDiff<T> {
  insert: T[]
  update: T[]
  remove: T[]
}
export interface Diff {
  people: TableDiff<PersonRow>
  groups: TableDiff<GroupRow>
  members: TableDiff<MemberRow>
  entries: TableDiff<EntryRow>
}

function diffTable<T>(prev: T[], next: T[], key: (r: T) => string): TableDiff<T> {
  const before = new Map(prev.map((r) => [key(r), r]))
  const after = new Map(next.map((r) => [key(r), r]))
  return {
    insert: next.filter((r) => !before.has(key(r))),
    update: next.filter((r) => before.has(key(r)) && stable(before.get(key(r))) !== stable(r)),
    remove: prev.filter((r) => !after.has(key(r))),
  }
}

export function diffRows(prev: Rows, next: Rows): Diff {
  return {
    people: diffTable(prev.people, next.people, (r) => r.id),
    groups: diffTable(prev.groups, next.groups, (r) => r.id),
    members: diffTable(prev.members, next.members, (r) => `${r.group_id}/${r.person_id}`),
    entries: diffTable(prev.entries, next.entries, (r) => r.id),
  }
}

export const isEmptyDiff = (d: Diff) =>
  Object.values(d).every((t: TableDiff<unknown>) => t.insert.length + t.update.length + t.remove.length === 0)

/** Give data created before signing in fresh ids so it can be uploaded next to existing online data. */
export function remapLocalIds(local: LocalData): LocalData {
  const ids = new Map<string, string>()
  const fresh = (id: string) => {
    if (id === ME) return ME
    if (!ids.has(id)) ids.set(id, UUID.test(id) ? id : newId())
    return ids.get(id)!
  }
  return {
    people: local.people.map((p) => (p.id === ME ? { id: ME, name: p.name } : { id: fresh(p.id), name: p.name, mine: true })),
    groups: local.groups.map((g) => ({ ...g, id: fresh(g.id), memberIds: g.memberIds.map(fresh) })),
    entries: local.entries.map((e) => ({
      ...e,
      id: fresh(e.id),
      groupId: fresh(e.groupId),
      paidBy: fresh(e.paidBy),
      splits: mapKeys(e.splits, fresh, (a, b) => a + b),
      ...(e.inputs ? { inputs: mapKeys(e.inputs, fresh, (a) => a) } : {}),
      ...(e.payers ? { payers: mapKeys(e.payers, fresh, (a, b) => a + b) } : {}),
      ...(e.items ? { items: e.items.map((i) => ({ ...i, who: i.who.map(fresh) })) } : {}),
    })),
  }
}

/** Online data plus whatever was on this device before signing in. */
export function mergeLocal(remote: LocalData, local: LocalData): LocalData {
  const have = new Set([...remote.people.map((p) => p.id), ...remote.groups.map((g) => g.id), ...remote.entries.map((e) => e.id)])
  return {
    people: [...remote.people, ...local.people.filter((p) => !have.has(p.id))],
    groups: [...remote.groups, ...local.groups.filter((g) => !have.has(g.id))],
    entries: [...remote.entries, ...local.entries.filter((e) => !have.has(e.id))],
  }
}

/**
 * The code in whatever was typed or pasted: spaces, dashes and small letters are fine,
 * and so is the whole invite message, where the code comes last.
 */
export function readInviteCode(text: string): string {
  const upper = text.toUpperCase()
  const packed = upper.replace(/[^A-Z0-9]/g, '')
  return packed.length <= 8 ? packed : (upper.match(/\b[A-HJ-NP-Z2-9]{8}\b/g)?.at(-1) ?? packed)
}

export const newInviteCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => alphabet[b % alphabet.length]).join('')
}

/** What the user copied from a password reset email: the numeric code, or the reset link (which carries a token). */
export function parseResetProof(input: string): { code: string } | { tokenHash: string } | null {
  const text = input.trim()
  if (/^\d{6,10}$/.test(text)) return { code: text }
  const token = /[?&]token(?:_hash)?=([\w-]+)/.exec(text)?.[1]
  return token ? { tokenHash: token } : null
}

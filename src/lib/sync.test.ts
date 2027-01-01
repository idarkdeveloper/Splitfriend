import { describe, expect, it } from 'vitest'
import { ME, newInviteCode, parseResetProof, readInviteCode, diffRows, isEmptyDiff, mergeLocal, remapLocalIds, toLocal, toRows, type Rows } from './sync'

const A = 'aaaaaaaa-0000-4000-8000-000000000001' // user ids
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const selfA = '10000000-0000-4000-8000-000000000001' // person rows
const selfB = '20000000-0000-4000-8000-000000000002'
const maya = '30000000-0000-4000-8000-000000000003' // A's placeholder, later claimed by B
const omar = '40000000-0000-4000-8000-000000000004'
const trip = '50000000-0000-4000-8000-000000000005'

const rows = (mayaUser: string | null): Rows => ({
  people: [
    { id: selfA, name: 'Ali', user_id: A, created_by: A, invite_code: null },
    { id: selfB, name: 'Maya K', user_id: B, created_by: B, invite_code: null },
    { id: maya, name: 'Maya', user_id: mayaUser, created_by: A, invite_code: mayaUser ? null : 'ABCD2345' },
    { id: omar, name: 'Omar', user_id: null, created_by: A, invite_code: null },
  ],
  groups: [{ id: trip, name: 'Trip', emoji: '✈️', direct: false }],
  members: [selfA, maya, omar].map((person_id) => ({ group_id: trip, person_id })),
  entries: [
    {
      id: '60000000-0000-4000-8000-000000000006', group_id: trip, kind: 'expense', description: 'Hotel', amount: 9000,
      paid_by: maya, splits: { [selfA]: 3000, [maya]: 3000, [omar]: 3000 }, date: '2026-01-01',
      category: '🛏️', split_type: 'exact', inputs: { [maya]: '30' }, note: null,
    },
  ],
})
// What user A can see before B joins: B's own row is not visible yet.
const beforeJoin = (): Rows => ({ ...rows(null), people: rows(null).people.filter((p) => p.id !== selfB) })

describe('toLocal', () => {
  it('shows the creator their placeholder friends', () => {
    const local = toLocal(beforeJoin(), A)
    expect(local.people).toEqual([
      { id: ME, name: 'Ali' },
      { id: maya, name: 'Maya', mine: true, inviteCode: 'ABCD2345' },
      { id: omar, name: 'Omar', mine: true },
    ])
    expect(local.groups[0].memberIds).toEqual([ME, maya, omar])
    expect(local.entries[0].paidBy).toBe(maya)
  })

  it('shows the friend who joined the same data from their side', () => {
    const local = toLocal(rows(B), B)
    expect(local.people).toEqual([
      { id: ME, name: 'Maya K' },
      { id: `u_${A}`, name: 'Ali', linked: true },
      { id: omar, name: 'Omar' },
    ])
    expect(local.groups[0].memberIds).toEqual([ME, `u_${A}`, omar])
    expect(local.entries[0]).toMatchObject({ paidBy: ME, splits: { [`u_${A}`]: 3000, [ME]: 3000, [omar]: 3000 }, inputs: { [ME]: '30' } })
  })

  it('merges a joined friend into one person for the creator', () => {
    const local = toLocal(rows(B), A)
    expect(local.people.map((p) => p.id)).toEqual([ME, `u_${B}`, omar])
    expect(local.people[1]).toEqual({ id: `u_${B}`, name: 'Maya K', linked: true })
  })
})

describe('toRows', () => {
  it('round-trips without changes for every viewer', () => {
    for (const [r, uid] of [[beforeJoin(), A], [rows(B), A], [rows(B), B]] as const)
      expect(isEmptyDiff(diffRows(r, toRows(toLocal(r, uid), r, uid)))).toBe(true)
  })

  it('writes a joined friend\'s new expense with the rows already in the group', () => {
    const r = rows(B)
    const local = toLocal(r, B)
    local.entries.push({
      id: '70000000-0000-4000-8000-000000000007', groupId: trip, kind: 'expense', description: 'Taxi', amount: 2000,
      paidBy: ME, splits: { [ME]: 1000, [`u_${A}`]: 1000 }, date: '2026-01-02',
    })
    const d = diffRows(r, toRows(local, r, B))
    expect(d.entries.insert).toHaveLength(1)
    expect(d.entries.insert[0]).toMatchObject({ paid_by: maya, splits: { [maya]: 1000, [selfA]: 1000 } })
    expect(d.entries.update.length + d.entries.remove.length + d.people.insert.length + d.members.insert.length).toBe(0)
  })

  it('turns local edits into inserts, updates and removals', () => {
    const r = beforeJoin()
    const local = toLocal(r, A)
    local.people.push({ id: '80000000-0000-4000-8000-000000000008', name: 'Lena', mine: true })
    local.groups[0] = { ...local.groups[0], name: 'Road trip', memberIds: [ME, maya, '80000000-0000-4000-8000-000000000008'] }
    local.entries = []
    const d = diffRows(r, toRows(local, r, A))
    expect(d.people.insert.map((p) => p.name)).toEqual(['Lena'])
    expect(d.people.remove).toEqual([])
    expect(d.groups.update).toEqual([{ id: trip, name: 'Road trip', emoji: '✈️', direct: false, note: null, simplify: null, invite_code: null, currency: null, deleted_at: null, created_by: null, default_split: null }])
    expect(d.members.insert).toEqual([{ group_id: trip, person_id: '80000000-0000-4000-8000-000000000008' }])
    expect(d.members.remove).toEqual([{ group_id: trip, person_id: omar }])
    expect(d.entries.remove).toHaveLength(1)
  })

  it('never rewrites people created by someone else', () => {
    const r = rows(B)
    const local = toLocal(r, B)
    local.people = local.people.filter((p) => p.id !== omar).map((p) => ({ ...p, name: p.name + '!' }))
    const d = diffRows(r, toRows(local, r, B))
    expect(d.people.remove).toEqual([])
    expect(d.people.update.map((p) => p.id)).toEqual([selfB])
  })
})

describe('payment details and usual split', () => {
  it('puts my payment details on every row that is me, and reads a friend\'s from any row', () => {
    const r = rows(B)
    const local = toLocal(r, B)
    local.people[0].payInfo = '0300 1234567'
    const next = toRows(local, r, B)
    expect(next.people.filter((p) => p.user_id === B).map((p) => p.pay_info)).toEqual(['0300 1234567', '0300 1234567'])
    expect(next.people.filter((p) => p.user_id !== B).every((p) => !p.pay_info)).toBe(true)
    const seen = toLocal({ ...r, people: next.people }, A)
    expect(seen.people.find((p) => p.id === `u_${B}`)?.payInfo).toBe('0300 1234567')
  })
  it('round-trips a usual split through the online ids', () => {
    const r = rows(B)
    const local = toLocal(r, B)
    local.groups[0].defaultSplit = { type: 'percent', who: [ME, `u_${A}`], inputs: { [ME]: '40', [`u_${A}`]: '60' } }
    const next = toRows(local, r, B)
    expect(next.groups[0].default_split).toEqual({ type: 'percent', who: [maya, selfA], inputs: { [maya]: '40', [selfA]: '60' } })
    expect(toLocal(next, A).groups[0].defaultSplit?.inputs).toEqual({ [`u_${B}`]: '40', [ME]: '60' })
  })
})

describe('group currency and deletion', () => {
  it('keeps currency, deletion day and creator in step without extra writes', () => {
    const r = { ...rows(B), groups: rows(B).groups.map((g) => ({ ...g, currency: 'PKR', deleted_at: '2026-12-01', created_by: A })) }
    const mine = toLocal(r, A)
    expect(mine.groups[0]).toMatchObject({ currency: 'PKR', deletedAt: '2026-12-01', mine: true })
    expect(toLocal(r, B).groups[0].mine).toBe(false)
    expect(isEmptyDiff(diffRows(r, toRows(mine, r, A)))).toBe(true)
    const { deletedAt: _gone, ...restored } = mine.groups[0]
    const d = diffRows(r, toRows({ ...mine, groups: [restored] }, r, A))
    expect(d.groups.update).toMatchObject([{ currency: 'PKR', deleted_at: null }])
    expect(d.groups.remove).toEqual([])
  })
})

describe('first sign-in', () => {
  it('gives pre-account data fresh ids and adds it to the account', () => {
    const local = remapLocalIds({
      people: [{ id: ME, name: 'Me' }, { id: 'p1', name: 'Zed' }],
      groups: [{ id: 'g1', name: 'Old', emoji: '👥', memberIds: [ME, 'p1'] }],
      entries: [{ id: 'x1', groupId: 'g1', kind: 'expense', description: 'Tea', amount: 500, paidBy: 'p1', splits: { [ME]: 250, p1: 250 }, date: '2026-01-01' }],
    })
    const zed = local.people[1].id
    expect(zed).toMatch(/^[0-9a-f-]{36}$/)
    expect(local.groups[0].memberIds).toEqual([ME, zed])
    expect(local.entries[0]).toMatchObject({ groupId: local.groups[0].id, paidBy: zed, splits: { [ME]: 250, [zed]: 250 } })

    const merged = mergeLocal(toLocal(beforeJoin(), A), local)
    expect(merged.people.map((p) => p.name)).toEqual(['Ali', 'Maya', 'Omar', 'Zed'])
    const d = diffRows(beforeJoin(), toRows(merged, beforeJoin(), A))
    expect([d.people.insert.length, d.groups.insert.length, d.members.insert.length, d.entries.insert.length]).toEqual([1, 1, 2, 1])
    expect(d.members.insert.map((m) => m.person_id).sort()).toEqual([selfA, zed].sort())
  })
})

describe('parseResetProof', () => {
  it('accepts a code or a pasted reset link', () => {
    expect(parseResetProof(' 123456 ')).toEqual({ code: '123456' })
    expect(parseResetProof('https://x.supabase.co/auth/v1/verify?token=abc123DEF-_&type=recovery&redirect_to=http://localhost:3000')).toEqual({
      tokenHash: 'abc123DEF-_',
    })
    expect(parseResetProof('https://x.example/reset?token_hash=pkce_9f&type=recovery')).toEqual({ tokenHash: 'pkce_9f' })
    expect(parseResetProof('hello')).toBeNull()
    expect(parseResetProof('')).toBeNull()
  })
})

describe('newer entry fields', () => {
  it('survive a round trip and leave untouched rows alone', () => {
    const base = beforeJoin()
    const local = toLocal(base, A)
    expect(isEmptyDiff(diffRows(base, toRows(local, base, A)))).toBe(true) // rows saved before the columns existed

    const entry = { ...local.entries[0], repeat: 'monthly' as const, payers: { [ME]: 4000, [maya]: 5000 }, receipt: 'x.jpg', comments: [{ id: 'c1', by: ME, text: 'ok', at: '2026-01-02T00:00:00Z' }] }
    const wanted = toRows({ ...local, entries: [entry] }, base, A)
    expect(wanted.entries[0]).toMatchObject({ repeat: 'monthly', payers: { [selfA]: 4000, [maya]: 5000 }, receipt: 'x.jpg', comments: [{ by: selfA, text: 'ok' }] })
    expect(diffRows(base, wanted).entries.update).toHaveLength(1)
    expect(toLocal(wanted, A).entries[0]).toMatchObject({ repeat: 'monthly', payers: { [ME]: 4000, [maya]: 5000 }, comments: [{ by: ME }] })
  })
})

describe('readInviteCode', () => {
  it('accepts codes however they are typed or pasted', () => {
    for (const typed of ['ABCD2345', 'abcd2345', ' ABCD 2345 ', 'ABCD-2345', 'a b c d 2 3 4 5']) expect(readInviteCode(typed)).toBe('ABCD2345')
    const code = newInviteCode()
    expect(readInviteCode(`Join our group "Expenses 2026" on Splitfriend. Install the app and enter invite code ${code}`)).toBe(code)
    expect(readInviteCode('')).toBe('')
  })
})

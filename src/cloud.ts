import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient, type PostgrestError } from '@supabase/supabase-js'
import {
  diffRows,
  isEmptyDiff,
  mergeLocal,
  newId,
  remapLocalIds,
  toLocal,
  toRows,
  type Diff,
  type Rows,
} from './lib/sync'
import { parseResetProof } from './lib/sync'
import type { Change } from './lib/history'
import { ME, emptyState, type AppState } from './store'

// Public project address and publishable key. Access is enforced by row level security in the database.
const supabase = createClient('https://adzcvpwqrxekzvkdtptu.supabase.co', 'sb_publishable_j3QMoOKiCOMLqXg-BdpZtQ_s1AoXmXX', {
  auth: { detectSessionInUrl: false },
})

const ROWS_KEY = 'splitfriend:rows'
const POLL_MS = 15000

export type SyncStatus = 'synced' | 'syncing' | 'offline'

/** The server refused a change (as opposed to the network being unreachable). */
class Rejected extends Error {}
const check = (error: PostgrestError | null) => {
  if (!error) return
  if (error.code) throw new Rejected(error.message)
  throw new Error(error.message)
}

async function fetchAll<T>(table: string, columns: string, order: string, tie = 'id'): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(columns).order(order).order(tie).range(from, from + 999)
    check(error)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) return out
  }
}

async function fetchRows(): Promise<Rows> {
  const [people, groups, members, entries] = await Promise.all([
    fetchAll<Rows['people'][number]>('people', 'id,name,user_id,created_by,invite_code,pay_info', 'created_at'),
    fetchAll<Rows['groups'][number]>('groups', 'id,name,emoji,direct,note,simplify,invite_code,currency,deleted_at,created_by,default_split', 'created_at'),
    fetchAll<Rows['members'][number]>('group_members', 'group_id,person_id', 'group_id', 'person_id'),
    fetchAll<Rows['entries'][number]>(
      'entries',
      'id,group_id,kind,description,amount,paid_by,splits,date,category,split_type,inputs,note,repeat,payers,receipt,comments,items,fx',
      'updated_at',
    ),
  ])
  return { people, groups, members, entries }
}

/** Store a receipt photo online and return its path. Needs a signed-in user. */
export async function uploadReceipt(photo: Blob): Promise<string> {
  const path = `${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from('receipts').upload(path, photo, { contentType: 'image/jpeg' })
  if (error) throw new Error(error.message)
  return path
}

/** A temporary link to a stored receipt photo, or null when it cannot be read (signed out, offline, no access yet). */
export async function receiptUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('receipts').createSignedUrl(path, 3600)
  return data?.signedUrl ?? null
}

async function pushDiff(d: Diff) {
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id)
  const now = new Date().toISOString()

  if (d.people.insert.length)
    check((await supabase.from('people').insert(d.people.insert.map(({ id, name, user_id }) => ({ id, name, user_id })))).error)
  for (const p of [...d.people.update, ...d.people.insert.filter((p) => p.invite_code)])
    check((await supabase.from('people').update({ name: p.name, invite_code: p.invite_code, ...(p.user_id ? { pay_info: p.pay_info ?? null } : {}) }).eq('id', p.id)).error)

  if (d.groups.insert.length) check((await supabase.from('groups').insert(d.groups.insert)).error)
  for (const { id, ...rest } of d.groups.update) check((await supabase.from('groups').update(rest).eq('id', id)).error)

  if (d.members.insert.length) check((await supabase.from('group_members').insert(d.members.insert)).error)

  if (d.entries.insert.length) check((await supabase.from('entries').insert(d.entries.insert)).error)
  for (const { id, ...rest } of d.entries.update)
    check((await supabase.from('entries').update({ ...rest, updated_at: now }).eq('id', id)).error)

  if (d.entries.remove.length) check((await supabase.from('entries').delete().in('id', ids(d.entries.remove))).error)
  for (const m of d.members.remove)
    check((await supabase.from('group_members').delete().eq('group_id', m.group_id).eq('person_id', m.person_id)).error)
  if (d.groups.remove.length) check((await supabase.from('groups').delete().in('id', ids(d.groups.remove))).error)
  if (d.people.remove.length) check((await supabase.from('people').delete().in('id', ids(d.people.remove))).error)
}

const loadSnapshot = (): Rows | null => {
  try {
    return JSON.parse(localStorage.getItem(ROWS_KEY) ?? 'null') as Rows | null
  } catch {
    return null
  }
}
const saveSnapshot = (rows: Rows | null) => {
  try {
    if (rows) localStorage.setItem(ROWS_KEY, JSON.stringify(rows))
    else localStorage.removeItem(ROWS_KEY)
  } catch {
    // storage unavailable: sync still works while the app stays open
  }
}

export interface Cloud {
  /** Signed-in email, or null when using the app without an account or as a guest. */
  email: string | null
  /** True while this phone is syncing, with an account or as a guest. */
  signedIn: boolean
  /** Syncing without an email: the data is tied to this phone until an email is added. */
  guest: boolean
  /** Start syncing as a guest, with no email or password. Resolves to an error message or null. */
  startGuest: () => Promise<string | null>
  /** Guest only: send a confirmation email to this address. Resolves to an error message or null. */
  addEmail: (email: string) => Promise<string | null>
  /** Guest only: finish with the code or link from that email and set a password. */
  confirmEmail: (email: string, codeOrLink: string, password: string) => Promise<string | null>
  status: SyncStatus
  /** Signed in, but the first load from the account has not arrived yet. */
  loading: boolean
  /** Fetch other people's changes now. */
  refresh: () => Promise<void>
  signIn: (email: string, password: string) => Promise<string | null>
  /** Resolves to an error message, 'confirm' when the address must be confirmed first, or null on success. */
  signUp: (email: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
  /** Email a password reset message. Resolves to an error message or null. */
  requestReset: (email: string) => Promise<string | null>
  /** Finish a reset with the 6-digit code, or the link, from that email. Logs the user in on success. */
  resetPassword: (email: string, codeOrLink: string, password: string) => Promise<string | null>
  /**
   * Use an invite code. Resolves to null when it worked, an error message, or, for a group whose members
   * were added by name, the names to choose from. Call again with the chosen id, or null for none of them.
   */
  redeem: (code: string, as?: string | null) => Promise<string | null | JoinChoice>
  /** Who added, changed or deleted what, newest first; for one entry or a whole group. Null when it cannot be read now. */
  history: (groupId: string, entryId?: string) => Promise<Change[] | null>
  /** Leave a group someone else created. Resolves to an error message or null. */
  leave: (groupId: string) => Promise<string | null>
}

/** A row of the change record, as stored online. */
interface HistoryRow {
  id: number
  entry_id: string
  action: Change['action']
  by_user: string | null
  at: string
  before: Rows['entries'][number] | null
  after: Rows['entries'][number] | null
}

export interface JoinChoice {
  name: string
  people: { id: string; name: string }[]
}

/**
 * Keeps the local state and the online store in step while signed in:
 * local edits are pushed as row changes, and other people's changes are pulled every few seconds.
 */
export function useCloud(
  state: AppState,
  setState: (f: (s: AppState) => AppState) => void,
  notify: (text: string) => void,
): Cloud {
  const [user, setUser] = useState<{ id: string; email: string; guest: boolean } | null>(null)
  const [status, setStatus] = useState<SyncStatus>('syncing')
  const [loaded, setLoaded] = useState(false)
  const stateRef = useRef(state)
  stateRef.current = state
  const snapshot = useRef<Rows | null>(null)
  const started = useRef<string | null>(null)
  const running = useRef(false)
  const queued = useRef<boolean | null>(null)
  /** Set while a phone with no groups joins its first: it takes over that group's currency. */
  const adoptCurrency = useRef(false)

  /** Fingerprint of the online data this phone last took in; while it is unchanged there is nothing to download. */
  const mark = useRef<string | null>(null)

  const setSnapshot = (rows: Rows | null) => {
    snapshot.current = rows
    saveSnapshot(rows)
  }

  const sync = useCallback(async (pull: boolean) => {
    const uid = started.current
    if (!uid || !snapshot.current) return
    if (running.current) {
      queued.current = queued.current || pull
      return
    }
    running.current = true
    const pending = () => diffRows(snapshot.current!, toRows(stateRef.current, snapshot.current!, uid))
    try {
      // Record exactly what was uploaded: edits made while the upload is in flight must stay pending.
      const wanted = toRows(stateRef.current, snapshot.current, uid)
      const diff = diffRows(snapshot.current, wanted)
      if (!isEmptyDiff(diff)) {
        setStatus('syncing')
        await pushDiff(diff)
        if (started.current !== uid) return
        setSnapshot(wanted)
        pull = true
      }
      // Taken before the data itself, so a change that lands in between is picked up next time rather than missed.
      const seen = pull ? await supabase.rpc('sync_mark') : null
      if (seen?.error && !seen.error.code) throw new Error(seen.error.message)
      if (pull && !(seen?.data && seen.data === mark.current)) {
        const rows = await fetchRows()
        if (started.current !== uid) return
        const busy = !isEmptyDiff(pending())
        mark.current = busy ? null : ((seen?.data as string | null) ?? null)
        if (busy) queued.current = true // edited while fetching: push that first
        else if (!isEmptyDiff(diffRows(snapshot.current!, rows))) {
          setSnapshot(rows)
          const adopt = adoptCurrency.current
          adoptCurrency.current = false
          // Entries that arrive from other phones are remembered as unseen until the Activity tab is opened.
          setState((s) => {
            const next = toLocal(rows, uid)
            const had = new Set(s.entries.map((e) => e.id))
            const fresh = next.entries.filter((e) => !had.has(e.id)).map((e) => e.id)
            const currency = (adopt && next.groups.find((g) => g.currency)?.currency) || s.currency
            return { ...s, ...next, currency, ...(fresh.length ? { unseen: [...(s.unseen ?? []), ...fresh].slice(-200) } : {}) }
          })
        }
      }
      setStatus('synced')
    } catch (e) {
      if (e instanceof Rejected && started.current === uid) {
        // The server refused the change: fall back to what is stored online.
        try {
          const rows = await fetchRows()
          setSnapshot(rows)
          setState((s) => ({ ...s, ...toLocal(rows, uid) }))
          setStatus('synced')
          notify('A change could not be saved and was undone')
        } catch {
          setStatus('offline')
        }
      } else setStatus('offline')
    } finally {
      running.current = false
      if (queued.current !== null && started.current === uid) {
        const again = queued.current
        queued.current = null
        void sync(again)
      }
    }
    // setState and notify are stable enough for this long-lived loop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user
      setUser((cur) => {
        if (!u) return null
        const next = { id: u.id, email: u.email ?? '', guest: !!u.is_anonymous }
        // Keep the same object unless something changed, so syncing does not restart for nothing.
        return cur && cur.id === next.id && cur.email === next.email && cur.guest === next.guest ? cur : next
      })
    })
    return () => data.subscription.unsubscribe()
  }, [])

  // Start (or resume) syncing once signed in.
  useEffect(() => {
    mark.current = null
    if (!user) {
      started.current = null
      setLoaded(false)
      return
    }
    let cancelled = false
    const start = async () => {
      setStatus('syncing')
      const account = stateRef.current.account
      const saved = account?.uid === user.id ? loadSnapshot() : null
      if (saved) {
        // Same account as last time: keep edits made while offline and push them.
        snapshot.current = saved
        started.current = user.id
        return sync(true)
      }
      let rows = await fetchRows()
      if (!rows.people.some((p) => p.user_id === user.id && p.created_by === user.id)) {
        const me = stateRef.current.people.find((p) => p.id === ME)
        const name = me?.name ?? 'You'
        check((await supabase.from('people').insert({ id: newId(), name, user_id: user.id, pay_info: me?.payInfo ?? null })).error)
        rows = await fetchRows()
      }
      if (cancelled) return
      // First sign-in on this device: bring along whatever was entered before signing in.
      const s = stateRef.current
      const local = account ? { people: [], groups: [], entries: [] } : remapLocalIds(s)
      setSnapshot(rows)
      started.current = user.id
      const theirs = local.groups.length ? undefined : rows.groups.find((g) => g.currency)?.currency
      setState((cur) => ({ ...cur, ...(theirs ? { currency: theirs } : {}), ...mergeLocal(toLocal(rows, user.id), local), account: { uid: user.id, email: user.email } }))
    }
    start()
      .catch(() => !cancelled && setStatus('offline'))
      .finally(() => !cancelled && setLoaded(true))
    return () => {
      cancelled = true
    }
  }, [user, sync, setState])

  // Push local edits as they happen.
  useEffect(() => {
    if (started.current) void sync(false)
  }, [state, sync])

  // Pick up other people's changes.
  useEffect(() => {
    if (!user) return
    const tick = () => {
      if (document.visibilityState !== 'visible') return
      if (started.current) void sync(true)
      else setUser((u) => (u ? { ...u } : u)) // the first load failed (offline): try again
    }
    const timer = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('online', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('online', tick)
    }
  }, [user, sync])

  return {
    email: user?.email || null,
    signedIn: !!user,
    guest: !!user?.guest,
    startGuest: async () => {
      const { error } = await supabase.auth.signInAnonymously()
      if (!error) return null
      return error.code === 'anonymous_provider_disabled'
        ? 'Syncing without an account is not switched on yet. Log in or create an account instead.'
        : error.status
          ? error.message
          : 'Could not reach the server. Check your connection.'
    },
    addEmail: async (email) => (await supabase.auth.updateUser({ email })).error?.message ?? null,
    confirmEmail: async (email, codeOrLink, password) => {
      const proof = parseResetProof(codeOrLink)
      if (!proof) return 'Enter the 6-digit code from the email, or paste the link.'
      const verified = await supabase.auth.verifyOtp(
        'code' in proof ? { email, token: proof.code, type: 'email_change' } : { token_hash: proof.tokenHash, type: 'email_change' },
      )
      if (verified.error) return 'That code or link is wrong or has expired. Send the email again and retry.'
      return (await supabase.auth.updateUser({ password })).error?.message ?? null
    },
    status,
    loading: !!user && !loaded,
    refresh: () => sync(true),
    signIn: async (email, password) => (await supabase.auth.signInWithPassword({ email, password })).error?.message ?? null,
    signUp: async (email, password) => {
      const { data, error } = await supabase.auth.signUp({ email, password })
      if (error) return error.message
      return data.session ? null : 'confirm'
    },
    signOut: async () => {
      started.current = null
      await supabase.auth.signOut()
      setSnapshot(null)
      // Everything stays in the account; this device goes back to an empty local app.
      setState((s) => ({ ...emptyState(s.currency, s.people.find((p) => p.id === ME)?.name), theme: s.theme }))
    },
    requestReset: async (email) => (await supabase.auth.resetPasswordForEmail(email)).error?.message ?? null,
    resetPassword: async (email, codeOrLink, password) => {
      const proof = parseResetProof(codeOrLink)
      if (!proof) return 'Enter the 6-digit code from the email, or paste the reset link.'
      const verified = await supabase.auth.verifyOtp(
        'code' in proof ? { email, token: proof.code, type: 'recovery' } : { token_hash: proof.tokenHash, type: 'recovery' },
      )
      if (verified.error) return 'That code or link is wrong or has expired. Request a new reset email and try again.'
      return (await supabase.auth.updateUser({ password })).error?.message ?? null
    },
    history: async (groupId, entryId) => {
      const snap = snapshot.current
      if (!user || !snap) return null
      let query = supabase.from('entry_history').select('id,entry_id,action,by_user,at,before,after').eq('group_id', groupId)
      if (entryId) query = query.eq('entry_id', entryId)
      const { data, error } = await query.order('id', { ascending: false }).limit(100)
      if (error) return null
      const local = (row: Rows['entries'][number] | null) => (row ? toLocal({ ...snap, entries: [row] }, user.id).entries[0] : undefined)
      return (data as HistoryRow[]).map((r) => ({
        id: r.id,
        at: r.at,
        action: r.action,
        by: r.by_user === user.id ? ME : `u_${r.by_user}`,
        entryId: r.entry_id,
        before: local(r.before),
        after: local(r.after),
      }))
    },
    leave: async (groupId) => {
      const { error } = await supabase.rpc('leave_group', { gid: groupId })
      if (error) return error.code ? error.message : 'Could not reach the server. Check your connection.'
      await sync(true)
      return null
    },
    redeem: async (code, as) => {
      const offline = 'Could not reach the server. Check your connection.'
      const problem = (e: { code?: string; message: string }) => (e.code ? e.message : offline)
      // A code is either for one friend's place in your groups, or for a whole group.
      const personal = as === undefined ? await supabase.rpc('redeem_invite', { code }) : null
      if (personal?.error && !personal.error.code) return offline
      if (!personal || personal.error) {
        if (as === undefined) {
          const { data, error } = await supabase.rpc('group_invite', { code })
          if (error) return problem(error)
          const invite = data as JoinChoice & { member: boolean }
          if (!invite.member && invite.people.length) return { name: invite.name, people: invite.people }
        }
        const { error } = await supabase.rpc('join_group_as', { code, person: as ?? null })
        if (error) return problem(error)
      }
      adoptCurrency.current = stateRef.current.groups.length === 0
      await sync(true)
      return null
    },
  }
}

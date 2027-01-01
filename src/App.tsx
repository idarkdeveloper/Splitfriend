import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { App as NativeApp } from '@capacitor/app'
import { advanceRepeats, balancesWith, csvCell, groupTransfers, monthlyShare, netBalances, nextRepeatDate, paidShares, parseCents, toCsv, type Entry, type Transfer } from './lib/money'
import { Empty, ExpenseForm, GroupForm, PasswordInput, PayInfo, SettleForm, Sheet, type Ctx } from './forms'
import { receiptUrl, uploadReceipt, useCloud, type Cloud, type JoinChoice } from './cloud'
import { newInviteCode, readInviteCode, type DefaultSplit } from './lib/sync'
import { mergePeople, mergeTargets } from './lib/people'
import { whatChanged, type Change } from './lib/history'
import { balancePicture } from './lib/picture'
import { IconAccount, IconActivity, IconBack, IconCheck, IconEdit, IconFriends, IconGroups, IconPlus, IconSearch } from './icons'
import { EntryGlyph, Glyph } from './glyphs'
import { Lock as LockIcon, MessageCircle, Paperclip, Pencil, Plus, Repeat, Trash2 } from 'lucide-react'
import { exportFile, isNative, sharePicture, shareText } from './platform'
import { HoldButton, Skeleton, SwipeRow, burst, buzz, reducedMotion, revealTheme, transition, useElastic, useHidingBar } from './motion'
import logoUrl from './assets/logo.png'
import { APP_VERSION, useUpdate } from './update'
import {
  CATEGORIES,
  CURRENCIES,
  ME,
  categoryLabel,
  emptyState,
  guessCurrency,
  hashPin,
  isBackup,
  makeFormatter,
  today,
  uid,
  useAppState,
  type AppState,
  type Group,
  type Person,
  type Theme,
} from './store'

type Tab = 'friends' | 'groups' | 'activity' | 'account'
type Screen = { name: 'tabs' } | { name: 'group'; id: string } | { name: 'friend'; id: string }
type Modal =
  | { type: 'expense'; group: Group; entry?: Entry; copy?: boolean }
  | { type: 'detail'; group: Group; entry: Entry }
  | { type: 'settle'; group: Group; transfer?: Transfer; entry?: Entry }
  | { type: 'search' }
  | { type: 'report' }
  | { type: 'payment'; entry: Entry }
  | { type: 'group'; group?: Group }
  | { type: 'pick' }
  | { type: 'friend'; person?: { id: string; name: string } }
  | { type: 'pin' }
  | { type: 'merge'; personId: string }
  | null
interface Join {
  code: string
  phase: 'waiting' | 'busy' | 'choose'
  choice?: JoinChoice
}
interface Toast {
  text: string
  /** Takes back just this action, leaving anything that changed since alone. */
  undo?: (s: AppState) => AppState
}

/** Views get the shared context plus a way to name any group, including one-to-one ones. */
type ViewCtx = Ctx & {
  groupLabel: (g: Group) => string
  /** The currency a group's amounts are in. */
  currencyIn: (groupId: string) => string
  moneyIn: (groupId: string) => (cents: number) => string
}

const daysAgo = (n: number) => {
  const d = new Date(Date.now() - n * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Groups that show exact pair-by-pair debts instead of the fewest payments. */
const exactGroups = (s: AppState) => new Set(s.groups.filter((g) => g.simplify === false).map((g) => g.id))

const otherMember = (g: Group) => g.memberIds.find((id) => id !== ME) ?? ME

const navigate = transition

/** Things any list row can do to entries, wherever it sits. */
const Actions = createContext<{ remove: (ids: string[]) => void; edit: (e: Entry) => void; unseen: ReadonlySet<string>; moneyIn: (groupId: string) => (cents: number) => string }>({
  remove: () => {},
  edit: () => {},
  unseen: new Set(),
  moneyIn: () => String,
})

const GOOD_NEWS = /added|recorded|updated|restored|joined|changed|downloaded|copied|combined/i

// Choices made on a tab, kept while a friend or group opened from it is on screen.
const kept = new Map<string, unknown>()

function useKept<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial))
  useEffect(() => void kept.set(key, value), [key, value])
  return [value, setValue] as const
}

/** How many rows of a long list are drawn at first, and added each time its end comes near. */
const PAGE = 50

/** Draws a long list in parts. Put `more` after the rows; `resetKey` starts over, for example on a new search. */
function usePages(total: number, resetKey: string) {
  const [pages, setPages] = useState({ key: resetKey, count: PAGE })
  const count = pages.key === resetKey ? pages.count : PAGE
  const end = useRef<HTMLButtonElement>(null)
  const next = () => setPages({ key: resetKey, count: count + PAGE })
  const nextRef = useRef(next)
  nextRef.current = next
  useEffect(() => {
    if (!end.current) return
    const watch = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && nextRef.current(), { rootMargin: '800px' })
    watch.observe(end.current)
    return () => watch.disconnect()
  }, [count, total, resetKey])
  const more = count < total && (
    <button ref={end} className="link" onClick={next}>
      Show more
    </button>
  )
  return { count, more }
}

// Last value each counter showed, so a number only rolls when it actually changes (and once on first load).
const counted = new Map<string, number>()

function useCountUp(key: string, target: number) {
  const [shown, setShown] = useState(() => counted.get(key) ?? 0)
  useEffect(() => {
    const start = counted.get(key) ?? 0
    if (start === target || reducedMotion()) {
      counted.set(key, target)
      setShown(target)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 650)
      const value = Math.round(start + (target - start) * (1 - Math.pow(1 - p, 3)))
      counted.set(key, value)
      setShown(value)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [key, target])
  return shown
}

export default function App() {
  const [stored, setState] = useAppState()
  // Deleted groups stay stored so they can be restored, but nothing on screen or in the sums should see them.
  const state = useMemo(() => {
    const gone = new Set(stored.groups.filter((g) => g.deletedAt).map((g) => g.id))
    if (!gone.size) return stored
    return { ...stored, groups: stored.groups.filter((g) => !gone.has(g.id)), entries: stored.entries.filter((e) => !gone.has(e.groupId)) }
  }, [stored])
  // Only the phone that created a group settles its currency and clears it away for good after 30 days.
  useEffect(() => {
    const owned = (g: Group) => (stored.account ? g.mine === true : true)
    const expired = (g: Group) => !!g.deletedAt && g.deletedAt < daysAgo(30) && owned(g)
    if (!stored.onboarded || !stored.groups.some((g) => (!g.currency && owned(g)) || expired(g))) return
    setState((s) => {
      const drop = new Set(s.groups.filter(expired).map((g) => g.id))
      return {
        ...s,
        groups: s.groups.filter((g) => !drop.has(g.id)).map((g) => (!g.currency && owned(g) ? { ...g, currency: s.currency } : g)),
        entries: drop.size ? s.entries.filter((e) => !drop.has(e.groupId)) : s.entries,
      }
    })
  }, [stored, setState])
  const [tab, setTab] = useState<Tab>('friends')
  const [screen, setScreen] = useState<Screen>({ name: 'tabs' })
  const openScreen = (next: Screen) => navigate(next.name === 'tabs' ? 'back' : 'forward', () => setScreen(next))
  const [modal, setModal] = useState<Modal>(null)
  const [toast, setToast] = useState<Toast | null>(null)

  // Things friends added stay marked as new while the Activity tab is open, and are cleared on leaving it.
  const lastTab = useRef(tab)
  useEffect(() => {
    if (lastTab.current === 'activity' && tab !== 'activity' && state.unseen?.length) setState((s) => ({ ...s, unseen: [] }))
    lastTab.current = tab
  }, [tab, state.unseen, setState])
  const liveIds = useMemo(() => new Set(state.entries.map((e) => e.id)), [state.entries])
  const unseen = useMemo(() => new Set((state.unseen ?? []).filter((id) => liveIds.has(id))), [state.unseen, liveIds])

  // App lock: ask for the PIN when the app opens, and again after it has been in the background for a minute.
  const [locked, setLocked] = useState(() => !!state.pin)
  useEffect(() => {
    let hiddenAt = 0
    const onChange = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) setLocked(true)
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme
  }, [state.theme])

  useEffect(() => {
    if (!toast) return
    // Good news gets a few sparks from its tick; a payment gets confetti.
    const tick = document.querySelector('.toast-check')?.getBoundingClientRect()
    if (toast.text === 'Payment recorded') burst(window.innerWidth / 2, window.innerHeight - 150, { count: 44, reach: 230, up: true })
    else if (tick) burst(tick.left + 12, tick.top + 12, { count: 10, reach: 46 })
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  // Repeating expenses: add the copies that have come due since the app was last open.
  useEffect(() => {
    if (advanceRepeats(state.entries, today()) !== state.entries) setState((s) => ({ ...s, entries: advanceRepeats(s.entries, today()) }))
  }, [state.entries, setState])

  // Android hardware back: close the sheet, then leave the detail screen, then the tab, then the app.
  const goBack = () => {
    // Through the panel itself, so it can ask before throwing away what was typed.
    if (modal || join?.phase === 'choose') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    else if (screen.name !== 'tabs') openScreen({ name: 'tabs' })
    else if (tab !== 'friends') setTab('friends')
    else return false
    return true
  }
  const goBackRef = useRef(goBack)
  goBackRef.current = goBack
  useEffect(() => {
    if (!isNative) return
    const handle = NativeApp.addListener('backButton', () => {
      if (!goBackRef.current()) void NativeApp.exitApp()
    })
    return () => void handle.then((h) => h.remove())
  }, [])

  const money = useMemo(() => makeFormatter(state.currency), [state.currency])
  const nameOf = (id: string) => state.people.find((p) => p.id === id)?.name ?? 'Someone'
  const groupLabel = (g: Group) => (g.direct ? nameOf(otherMember(g)) : g.name)
  const currencyIn = (groupId: string) => state.groups.find((g) => g.id === groupId)?.currency ?? state.currency
  const moneyIn = (groupId: string) => makeFormatter(currencyIn(groupId))
  const ctx: ViewCtx = { state, money, nameOf, groupLabel, currencyIn, moneyIn }
  /** The context for screens about one group: amounts, and new expenses, are in that group's currency. */
  const ctxFor = (g: Group): ViewCtx => {
    const currency = g.currency ?? state.currency
    return { ...ctx, state: { ...state, currency }, money: makeFormatter(currency) }
  }

  const notify = (text: string, undo?: Toast['undo']) => setToast({ text, undo })
  const cloud = useCloud(stored, setState, notify)

  // Joining with an invite code: turn on guest sync if needed, use the code, and ask who you are when the group knows names.
  const [join, setJoin] = useState<Join | null>(null)
  const [joinError, setJoinError] = useState('')
  const startJoin = async (typed: string) => {
    const code = readInviteCode(typed)
    setJoinError('')
    setJoin({ code, phase: 'waiting' })
    const problem = cloud.signedIn ? null : await cloud.startGuest()
    if (!problem) return
    setJoin(null)
    setJoinError(problem)
  }
  const finishJoin = async (code: string, as?: string | null) => {
    setJoin({ code, phase: 'busy' })
    const result = await cloud.redeem(code, as)
    if (result && typeof result === 'object') return setJoin({ code, phase: 'choose', choice: result })
    setJoin(null)
    if (result) return setJoinError(result)
    notify('Joined! Shared groups and expenses are now on this phone.')
    navigate('tab', () => setTab('groups'))
  }
  useEffect(() => {
    if (join?.phase === 'waiting' && cloud.signedIn && !cloud.loading) void finishJoin(join.code)
    // the helpers are read as they are when the phone comes online
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join, cloud.signedIn, cloud.loading])

  const updates = useUpdate()
  const [laterVersion, setLaterVersion] = useState('')
  const pageRef = useRef<HTMLElement>(null)
  const pullRef = useRef<HTMLDivElement>(null)
  useHidingBar()
  useElastic(pageRef, pullRef, cloud.signedIn ? cloud.refresh : undefined)

  // An invite asked for before sync existed: give the friend a code as soon as this phone's data is online.
  const [inviteAfterSync, setInviteAfterSync] = useState<string | null>(null)
  useEffect(() => {
    if (!inviteAfterSync || !cloud.signedIn || cloud.loading) return
    const code = newInviteCode()
    const groupId = inviteAfterSync.startsWith('group:') ? inviteAfterSync.slice(6) : null
    setState((s) =>
      groupId
        ? { ...s, groups: s.groups.map((g) => (g.id === groupId && !g.inviteCode ? { ...g, inviteCode: code } : g)) }
        : { ...s, people: s.people.map((p) => (p.id === inviteAfterSync && !p.inviteCode ? { ...p, inviteCode: code } : p)) },
    )
    setInviteAfterSync(null)
    setToast({ text: groupId ? 'Sync is on. Tap Share code to send the group invite.' : 'Sync is on. Tap Share code to send the invite.' })
  }, [inviteAfterSync, cloud.signedIn, cloud.loading, setState])

  // Placeholder rows cover the first load from the account, then cross-fade into the real lists.
  const [skeleton, setSkeleton] = useState(false)
  useEffect(() => {
    if (cloud.loading) setSkeleton(state.entries.length === 0 && state.people.length <= 1)
    else if (skeleton) transition('swap', () => setSkeleton(false))
    // only the loading flag drives this: local data is read once, when loading starts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloud.loading, skeleton])

  if (!state.onboarded)
    return (
      <Welcome
        onStart={(name, currency, login, code) => {
          setState(() => emptyState(currency, name))
          if (login || code) setTab('account')
          if (code) void startJoin(code)
        }}
      />
    )

  if (locked && state.pin)
    return (
      <Lock
        hash={state.pin}
        onOpen={() => setLocked(false)}
        onReset={() => {
          if (cloud.signedIn) void cloud.signOut()
          else setState((s) => ({ ...emptyState(s.currency, s.people.find((p) => p.id === ME)?.name), theme: s.theme }))
          setLocked(false)
        }}
        signedIn={cloud.signedIn && !cloud.guest}
      />
    )

  const saveEntry = (entry: Entry, group: Group, usual?: DefaultSplit) => {
    const isNew = !state.entries.some((e) => e.id === entry.id)
    transition('swap', () => {
      setState((s) => ({
        ...s,
        groups: (s.groups.some((g) => g.id === group.id) ? s.groups : [...s.groups, group]).map((g) =>
          usual && g.id === group.id ? { ...g, defaultSplit: usual } : g,
        ),
        entries: isNew ? [...s.entries, entry] : s.entries.map((e) => (e.id === entry.id ? entry : e)),
      }))
      setModal(null)
    })
    buzz(12)
    notify(entry.kind === 'payment' ? (isNew ? 'Payment recorded' : 'Payment updated') : isNew ? 'Expense added' : 'Expense updated')
  }
  const deleteEntry = (entry: Entry) => {
    removeEntries([entry.id])
  }
  const removeEntries = (ids: string[]) => {
    const gone = state.entries.filter((e) => ids.includes(e.id))
    if (!gone.length) return
    transition('swap', () => {
      setState((s) => ({
        ...s,
        entries: s.entries.filter((e) => !ids.includes(e.id)),
        trash: [...gone.map((entry) => ({ entry, at: today() })), ...(s.trash ?? [])].filter((t) => t.at >= daysAgo(30)).slice(0, 60),
      }))
      setModal(null)
    })
    notify(gone.length > 1 ? `${gone.length} items deleted` : gone[0].kind === 'payment' ? 'Payment deleted' : 'Expense deleted', (s) => ({
      ...s,
      entries: [...s.entries, ...gone.filter((e) => !s.entries.some((x) => x.id === e.id))],
      trash: (s.trash ?? []).filter((t) => !ids.includes(t.entry.id)),
    }))
  }
  const editEntry = (entry: Entry) => {
    const group = state.groups.find((g) => g.id === entry.groupId)
    if (group && entry.kind === 'expense') setModal({ type: 'expense', group, entry })
  }
  const openEntry = (entry: Entry) => {
    const group = state.groups.find((g) => g.id === entry.groupId)
    if (!group) return
    if (entry.kind === 'expense') setModal({ type: 'detail', group, entry })
    else setModal({ type: 'payment', entry })
  }

  /** The hidden one-to-one group for a friend; created on first use. */
  const directGroup = (personId: string): Group =>
    state.groups.find((g) => g.direct && g.memberIds.includes(personId)) ?? {
      id: uid(),
      name: '',
      emoji: '🤝',
      memberIds: [ME, personId],
      direct: true,
      currency: state.currency,
    }

  const share = async (title: string, text: string) => {
    const result = await shareText(title, text)
    if (result === 'copied') notify('Copied to clipboard')
  }

  const myPayInfo = state.people.find((p) => p.id === ME)?.payInfo
  const restoreEntry = (entry: Entry) => {
    transition('swap', () =>
      setState((s) => ({
        ...s,
        entries: s.entries.some((e) => e.id === entry.id) ? s.entries : [...s.entries, entry],
        trash: (s.trash ?? []).filter((t) => t.entry.id !== entry.id),
      })),
    )
    notify(entry.kind === 'payment' ? 'Payment restored' : 'Expense restored')
  }
  const historyProps = { load: cloud.history, onRestore: restoreEntry }

  const openGroup = screen.name === 'group' ? state.groups.find((g) => g.id === screen.id) : undefined
  const openFriend = screen.name === 'friend' ? state.people.find((p) => p.id === screen.id) : undefined
  const onTabs = !openGroup && !openFriend
  const title = openGroup ? openGroup.name : openFriend ? openFriend.name : 'Splitfriend'
  const choices = state.groups.filter((g) => !g.direct).length + state.people.length - 1

  return (
    <Actions.Provider value={{ remove: removeEntries, edit: editEntry, unseen, moneyIn }}>
    <div className="app">
      <header className="topbar">
        {onTabs ? (
          <img className="logo" src={logoUrl} alt="" />
        ) : (
          <button className="icon-btn" onClick={() => openScreen({ name: 'tabs' })} aria-label="Back">
            <IconBack />
          </button>
        )}
        <h1>
          {openGroup && <Glyph of={openGroup.emoji} />}
          <span>{title}</span>
        </h1>
        {onTabs && (
          <button className="icon-btn" onClick={() => setModal({ type: 'search' })} aria-label="Search">
            <IconSearch />
          </button>
        )}
        {openGroup && (
          <button className="icon-btn" onClick={() => setModal({ type: 'group', group: openGroup })} aria-label="Edit group">
            <IconEdit />
          </button>
        )}
        {cloud.signedIn && cloud.status === 'syncing' && <span className="progress" role="progressbar" aria-label="Syncing" />}
      </header>
      <div ref={pullRef} className="pull" aria-hidden>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12a8 8 0 1 1-2.6-5.9" />
          <path d="M20 4v5h-5" />
        </svg>
      </div>

      <main className="page" ref={pageRef} tabIndex={-1}>
        {updates.update && onTabs && tab !== 'account' && laterVersion !== updates.update.version && (
          <section className="card update-card" role="status">
            <span className="row-main">
              Version {updates.update.version} is ready
              <small>You have {APP_VERSION}. Your data is kept when you update.</small>
            </span>
            <a className="btn small" href={updates.update.url} target="_blank" rel="noreferrer">
              Update
            </a>
            <button className="btn small ghost" onClick={() => setLaterVersion(updates.update!.version)}>
              Later
            </button>
          </section>
        )}
        {skeleton && onTabs && tab !== 'account' ? (
          <Skeleton />
        ) : openGroup ? (
          <GroupView
            {...ctxFor(openGroup)}
            group={openGroup}
            onAddExpense={() => setModal({ type: 'expense', group: openGroup })}
            onOpenEntry={openEntry}
            onSettle={(transfer) => setModal({ type: 'settle', group: openGroup, transfer })}
            onShare={share}
            signedIn={cloud.signedIn}
            onInvite={async () => {
              if (!cloud.signedIn) {
                const problem = await cloud.startGuest()
                if (problem) return notify(problem)
                setInviteAfterSync(`group:${openGroup.id}`)
                return notify('Turning on sync…')
              }
              const code = openGroup.inviteCode ?? newInviteCode()
              if (!openGroup.inviteCode) setState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === openGroup.id ? { ...g, inviteCode: code } : g)) }))
              void share(
                `Join ${openGroup.name} on Splitfriend`,
                `Join our group "${openGroup.name}" on Splitfriend. Install the app and enter invite code ${code}`,
              )
            }}
            history={historyProps}
            onSharePicture={async (canvas) => {
              const result = await sharePicture(`${openGroup.name.replace(/[^\w-]+/g, '-') || 'balances'}.png`, canvas)
              if (result === 'saved') notify('Picture downloaded')
            }}
            onSetCode={(inviteCode) => {
              const before = openGroup.inviteCode
              const put = (code?: string) => (s: AppState) => ({ ...s, groups: s.groups.map((g) => (g.id === openGroup.id ? { ...g, inviteCode: code } : g)) })
              setState(put(inviteCode))
              notify(inviteCode ? 'Code changed. The old one no longer works.' : 'Invite code turned off', put(before))
            }}
            onClearSplit={() => setState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === openGroup.id ? { ...g, defaultSplit: undefined } : g)) }))}
            onSimplify={(on) =>
              setState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === openGroup.id ? { ...g, simplify: on ? undefined : false } : g)) }))
            }
            onSaveNote={(note) =>
              setState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === openGroup.id ? { ...g, note: note || undefined } : g)) }))
            }
            onExport={async () => {
              const entries = state.entries.filter((e) => e.groupId === openGroup.id)
              const result = await exportFile(
                `${openGroup.name.replace(/[^\w-]+/g, '-')}.csv`,
                toCsv(entries, openGroup.memberIds, nameOf),
                'text/csv',
              )
              if (result === 'saved') notify('CSV downloaded')
              if (result === 'copied') notify('Copied to clipboard')
            }}
          />
        ) : openFriend ? (
          <FriendView
            {...ctx}
            personId={openFriend.id}
            onOpenGroup={(id) => openScreen({ name: 'group', id })}
            onAddExpense={() => setModal({ type: 'expense', group: directGroup(openFriend.id) })}
            onOpenEntry={openEntry}
            onSettle={(group, transfer) => setModal({ type: 'settle', group, transfer })}
            onSettleAll={(open) => {
              const payments = open.map(({ group, transfer }): Entry => ({
                id: uid(),
                groupId: group.id,
                kind: 'payment',
                description: 'Payment',
                amount: transfer.amount,
                paidBy: transfer.from,
                splits: { [transfer.to]: transfer.amount },
                date: today(),
              }))
              transition('swap', () => setState((s) => ({ ...s, entries: [...s.entries, ...payments] })))
              buzz(12)
              const ids = new Set(payments.map((e) => e.id))
              notify('Payment recorded', (s) => ({ ...s, entries: s.entries.filter((e) => !ids.has(e.id)) }))
            }}
            keepFriend={stored.groups.some((g) => g.deletedAt && g.memberIds.includes(openFriend.id))}
            onRemind={(amount) =>
              share(
                'Splitfriend reminder',
                `Hi ${openFriend.name}, a friendly reminder that you owe me ${amount}.${myPayInfo ? ` You can pay me here: ${myPayInfo}.` : ''} Tracked with Splitfriend.`,
              )
            }
            signedIn={cloud.signedIn}
            onInvite={async () => {
              if (!cloud.signedIn) {
                // No account yet: start guest sync, then make the code once this phone's data is online.
                const problem = await cloud.startGuest()
                if (problem) return notify(problem)
                setInviteAfterSync(openFriend.id)
                return notify('Turning on sync…')
              }
              const code = openFriend.inviteCode ?? newInviteCode()
              if (!openFriend.inviteCode)
                setState((s) => ({
                  ...s,
                  people: s.people.map((p) => (p.id === openFriend.id ? { ...p, inviteCode: code } : p)),
                }))
              void share(
                'Join me on Splitfriend',
                `Join me on Splitfriend so we can share expenses. Install the app and enter invite code ${code}`,
              )
            }}
            onMerge={() => setModal({ type: 'merge', personId: openFriend.id })}
            onRename={() => setModal({ type: 'friend', person: { id: openFriend.id, name: openFriend.name } })}
            onRemove={() => {
              setState((s) => ({
                ...s,
                people: s.people.filter((p) => p.id !== openFriend.id),
                groups: s.groups.filter((g) => !(g.direct && g.memberIds.includes(openFriend.id))),
              }))
              openScreen({ name: 'tabs' })
              const direct = state.groups.filter((g) => g.direct && g.memberIds.includes(openFriend.id))
              notify(`${openFriend.name} removed`, (s) => ({ ...s, people: [...s.people, openFriend], groups: [...s.groups, ...direct] }))
            }}
          />
        ) : tab === 'friends' ? (
          <Friends {...ctx} onOpen={(id) => openScreen({ name: 'friend', id })} onAdd={() => setModal({ type: 'friend' })} />
        ) : tab === 'groups' ? (
          <Groups {...ctx} onOpen={(id) => openScreen({ name: 'group', id })} onNew={() => setModal({ type: 'group' })} />
        ) : tab === 'activity' ? (
          <Activity
            {...ctx}
            onOpen={openEntry}
            onReport={() => setModal({ type: 'report' })}
          />
        ) : (
          <Account state={state} stored={stored} restoreEntry={restoreEntry} setState={setState} notify={notify} cloud={cloud} moneyIn={moneyIn} join={{ busy: !!join, error: joinError, start: startJoin }} groupLabel={groupLabel} onSetPin={() => setModal({ type: 'pin' })} updates={updates} />
        )}
      </main>

      {onTabs && (
        <nav className="tabs">
          {(
            [
              ['friends', IconFriends, 'Friends'],
              ['groups', IconGroups, 'Groups'],
              ['activity', IconActivity, 'Activity'],
              ['account', IconAccount, 'Account'],
            ] as const
          ).map(([id, TabIcon, label]) => (
            <Fragment key={id}>
            {id === 'activity' && (
              <button className="fab" aria-label="Add expense" onClick={() => setModal({ type: choices > 0 ? 'pick' : 'friend' })}>
                <IconPlus />
              </button>
            )}
            <button className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => tab !== id && navigate('tab', () => setTab(id))}>
              <span className="tab-icon">
                <TabIcon />
                {id === 'activity' && unseen.size > 0 && (
                  <b className="badge" aria-label={`${unseen.size} new`}>
                    {unseen.size > 9 ? '9+' : unseen.size}
                  </b>
                )}
              </span>
              <span className="tab-label">{label}</span>
            </button>
            </Fragment>
          ))}
        </nav>
      )}

      {toast && (
        <div className="toast" role="status">
          {GOOD_NEWS.test(toast.text) && (
            <span className="toast-check">
              <IconCheck />
            </span>
          )}
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              onClick={() => {
                setState(toast.undo!)
                setToast(null)
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}

      {modal?.type === 'detail' && (
        <ExpenseDetail
          {...ctxFor(modal.group)}
          entry={state.entries.find((e) => e.id === modal.entry.id) ?? modal.entry}
          group={modal.group}
          signedIn={cloud.signedIn}
          history={historyProps}
          onEdit={(entry) => setModal({ type: 'expense', group: modal.group, entry })}
          onCopy={(entry) => setModal({ type: 'expense', group: modal.group, entry, copy: true })}
          onComment={(text) =>
            setState((s) => ({
              ...s,
              entries: s.entries.map((e) =>
                e.id === modal.entry.id
                  ? { ...e, comments: [...(e.comments ?? []), { id: uid(), by: ME, text, at: new Date().toISOString() }] }
                  : e,
              ),
            }))
          }
          onDeleteComment={(id) =>
            setState((s) => ({
              ...s,
              entries: s.entries.map((e) => (e.id === modal.entry.id ? { ...e, comments: (e.comments ?? []).filter((c) => c.id !== id) } : e)),
            }))
          }
          onDelete={() => deleteEntry(modal.entry)}
          onShare={share}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'expense' && (
        <ExpenseForm
          {...ctxFor(modal.group)}
          group={modal.group}
          entry={modal.entry}
          copy={modal.copy}
          upload={cloud.signedIn ? uploadReceipt : undefined}
          onSave={(e, usual) => saveEntry(e, modal.group, usual)}
          onDelete={() => modal.entry && deleteEntry(modal.entry)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'settle' && (
        <SettleForm
          {...ctxFor(modal.group)}
          group={modal.group}
          transfer={modal.transfer}
          entry={modal.entry}
          onSave={(e) => saveEntry(e, modal.group)}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'group' && (
        <GroupForm
          state={state}
          group={modal.group}
          onLeave={
            modal.group?.mine === false
              ? async () => {
                  const { id, name } = modal.group!
                  const problem = await cloud.leave(id)
                  if (problem) return notify(problem)
                  setModal(null)
                  openScreen({ name: 'tabs' })
                  notify(`You left ${name}`)
                }
              : undefined
          }
          onSave={(group, people) => {
            const { name, emoji, memberIds, currency } = group
            setState((s) => ({
              ...s,
              // Only what the form edits: a friend may have changed the notes or added people meanwhile.
              people: [...s.people, ...people.filter((p) => !s.people.some((x) => x.id === p.id))],
              groups: s.groups.some((g) => g.id === group.id)
                ? s.groups.map((g) => (g.id === group.id ? { ...g, name, emoji, memberIds, currency } : g))
                : [...s.groups, group],
            }))
            setModal(null)
            openScreen({ name: 'group', id: group.id })
          }}
          onDelete={(id) => {
            const mark = (deletedAt?: string) => (s: AppState) => ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, deletedAt } : g)) })
            setState(mark(today()))
            setModal(null)
            openScreen({ name: 'tabs' })
            notify('Group deleted', mark())
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'pick' && (
        <Sheet title="Add expense with…" onClose={() => setModal(null)}>
          <ul className="list plain">
            {state.groups
              .filter((g) => !g.direct)
              .map((g) => (
                <li key={g.id}>
                  <button className="row row-btn" onClick={() => setModal({ type: 'expense', group: g })}>
                    <span className="group-emoji">
                      <Glyph of={g.emoji} />
                    </span>
                    <span className="row-main">
                      {g.name}
                      <small>{g.memberIds.length} members</small>
                    </span>
                  </button>
                </li>
              ))}
            {state.people
              .filter((p) => p.id !== ME)
              .map((p) => (
                <li key={p.id}>
                  <button className="row row-btn" onClick={() => setModal({ type: 'expense', group: directGroup(p.id) })}>
                    <Avatar name={p.name} />
                    <span className="row-main">
                      {p.name}
                      <small>Just the two of you</small>
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        </Sheet>
      )}
      {modal?.type === 'friend' && (
        <FriendForm
          person={modal.person}
          taken={state.people.filter((p) => p.id !== modal.person?.id).map((p) => p.name.toLowerCase())}
          onSave={(name) => {
            const editing = modal.person
            transition('swap', () => {
              setState((s) => ({
                ...s,
                people: editing ? s.people.map((p) => (p.id === editing.id ? { ...p, name } : p)) : [...s.people, { id: uid(), name, mine: true }],
              }))
              setModal(null)
            })
            notify(editing ? 'Name updated' : `${name} added`)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'search' && (
        <Search
          {...ctx}
          onClose={() => setModal(null)}
          onFriend={(id) => {
            setModal(null)
            openScreen({ name: 'friend', id })
          }}
          onGroup={(id) => {
            setModal(null)
            openScreen({ name: 'group', id })
          }}
          onEntry={openEntry}
        />
      )}
      {modal?.type === 'report' && (
        <Report
          {...ctx}
          onClose={() => setModal(null)}
          onExport={async (name, csv) => {
            const result = await exportFile(name, csv, 'text/csv')
            if (result === 'saved') notify('CSV downloaded')
            if (result === 'copied') notify('Copied to clipboard')
          }}
        />
      )}
      {join?.phase === 'choose' && join.choice && (
        <Sheet title="Which one is you?" onClose={() => setJoin(null)}>
          <p className="muted hint">These people are already in {join.choice.name}. Pick your name to take over what you owe and are owed.</p>
          <ul className="list plain">
            {join.choice.people.map((p) => (
              <li key={p.id}>
                <button className="row row-btn" onClick={() => void finishJoin(join.code, p.id)}>
                  <Avatar name={p.name} />
                  <span className="row-main">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="actions">
            <button className="btn ghost" onClick={() => void finishJoin(join.code, null)}>
              None of these, I'm new
            </button>
          </div>
        </Sheet>
      )}
      {modal?.type === 'merge' && (
        <MergeForm
          person={state.people.find((p) => p.id === modal.personId)!}
          people={state.people}
          onClose={() => setModal(null)}
          onMerge={(into) => {
            const from = modal.personId
            const name = nameOf(from)
            const result = mergePeople(stored, from, into)
            if (typeof result === 'string') return notify(result)
            transition('swap', () => {
              setState((s) => {
                const next = mergePeople(s, from, into)
                if (typeof next === 'string') return s
                // Deleted expenses follow along, so restoring one later still names the right person.
                const bin = mergePeople({ ...s, entries: (s.trash ?? []).map((t) => t.entry) }, from, into)
                const moved = new Map(typeof bin === 'string' ? [] : bin.entries.map((e) => [e.id, e]))
                return { ...next, trash: (s.trash ?? []).flatMap((t) => (moved.has(t.entry.id) ? [{ ...t, entry: moved.get(t.entry.id)! }] : [])) }
              })
              setModal(null)
              setScreen({ name: 'friend', id: into })
            })
            notify(`${name} and ${nameOf(into)} are combined`)
          }}
        />
      )}
      {modal?.type === 'pin' && (
        <PinSetup
          onSave={(pin) => {
            setState((s) => ({ ...s, pin }))
            setModal(null)
            notify('App lock turned on. PIN added.')
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'payment' && (
        <Sheet title="Payment" onClose={() => setModal(null)}>
          <div className="detail-head">
            <span className="group-emoji big">
              <Glyph of="💸" size={30} />
            </span>
            <p className="detail-title">
              {nameOf(modal.entry.paidBy)} paid {nameOf(Object.keys(modal.entry.splits)[0])}
            </p>
            <p className="detail-amount">{moneyIn(modal.entry.groupId)(modal.entry.amount)}</p>
            <p className="muted">{dateOf(modal.entry.date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
            {modal.entry.note && <p className="notice">{modal.entry.note.replace(' · ', ', ')}</p>}
          </div>
          <div className="actions">
            <button
              className="btn"
              onClick={() => {
                const group = state.groups.find((g) => g.id === modal.entry.groupId)
                if (group) setModal({ type: 'settle', group, entry: modal.entry })
              }}
            >
              Edit
            </button>
            <HoldButton onConfirm={() => deleteEntry(modal.entry)}>Hold to delete</HoldButton>
          </div>
        </Sheet>
      )}
    </div>
    </Actions.Provider>
  )
}

function Welcome({ onStart }: { onStart: (name: string, currency: string, login: boolean, code?: string) => void }) {
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState(() => guessCurrency())
  const [invited, setInvited] = useState(false)
  const [code, setCode] = useState('')
  return (
    <div className="app welcome">
      <img className="logo big" src={logoUrl} alt="" />
      <h1>Splitfriend</h1>
      <p>Split bills with friends and always know who owes whom.</p>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          onStart(name.trim() || 'You', currency, false, invited ? code.trim() || undefined : undefined)
        }}
      >
        <label className="field">
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sam" autoFocus />
        </label>
        {invited ? (
          <label className="field">
            Invite code
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. ABCD2345" autoCapitalize="characters" autoFocus required />
          </label>
        ) : (
          <label className="field">
            Currency
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
        <div className="actions">
          <button className="btn" type="submit">
            {invited ? 'Join' : 'Get started'}
          </button>
        </div>
        <button className="link" type="button" onClick={() => setInvited((v) => !v)}>
          {invited ? 'Start without a code' : 'I have an invite code'}
        </button>
        <button className="link" type="button" onClick={() => onStart(name.trim() || 'You', currency, true)}>
          Log in or create an account
        </button>
      </form>
    </div>
  )
}

function Avatar({ name }: { name: string }) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return (
    <span className="avatar" style={{ background: `hsl(${hue} 55% 88%)`, color: `hsl(${hue} 45% 30%)` }} aria-hidden>
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

function Balance({ cents, money, self }: { cents: number; money: Ctx['money']; self?: boolean }) {
  if (cents === 0) return <span className="muted">settled up</span>
  return (
    <span className={cents > 0 ? 'pos' : 'neg'}>
      {cents > 0 ? (self ? 'you are owed ' : 'owes you ') : 'you owe '}
      <b>{money(Math.abs(cents))}</b>
    </span>
  )
}

/** One line per currency someone has a balance in. */
function Balances({ nets }: { nets: Net[] }) {
  if (nets.length < 2) return <Balance cents={nets[0]?.[1] ?? 0} money={makeFormatter(nets[0]?.[0] ?? 'USD')} />
  return (
    <span className="nets">
      {nets.map(([currency, cents]) => (
        <Balance key={currency} cents={cents} money={makeFormatter(currency)} />
      ))}
    </span>
  )
}

/** An amount and its currency; amounts in different currencies are never added together. */
type Net = [currency: string, cents: number]

function Friends({ state, currencyIn, onOpen, onAdd }: ViewCtx & { onOpen: (id: string) => void; onAdd: () => void }) {
  const currencies = [...new Set([state.currency, ...state.groups.map((g) => currencyIn(g.id))])]
  const balances = currencies.map(
    (currency) =>
      [
        currency,
        balancesWith(
          state.entries,
          state.groups.filter((g) => currencyIn(g.id) === currency).map((g) => g.id),
          ME,
          exactGroups(state),
        ),
      ] as const,
  )
  const size = (nets: Net[]) => Math.max(0, ...nets.map(([, cents]) => Math.abs(cents)))
  const friends = state.people
    .filter((p) => p.id !== ME)
    .map((p) => ({ ...p, nets: balances.map(([currency, b]): Net => [currency, b[p.id] ?? 0]).filter(([, cents]) => cents !== 0) }))
    .sort((a, b) => size(b.nets) - size(a.nets) || a.name.localeCompare(b.name))
  const sums = balances
    .map(([currency, b]) => {
      const all = Object.values(b)
      return { currency, owed: all.reduce((s, c) => s + Math.max(c, 0), 0), owe: all.reduce((s, c) => s + Math.max(-c, 0), 0) }
    })
    .filter((x) => x.owed || x.owe)
  const { currency, owed, owe } = sums[0] ?? { currency: state.currency, owed: 0, owe: 0 }
  const others = sums.slice(1)
  const money = makeFormatter(currency)
  const total = owed - owe
  const overall = (cents: number, amount: string) => (cents === 0 ? 'You are all settled up' : cents > 0 ? `You get back ${amount}` : `You pay back ${amount}`)
  const [filter, setFilter] = useKept<'all' | 'owed' | 'owe' | 'settled'>('friends-filter', 'all')
  const shownFriends = friends.filter((f) => (filter === 'all' ? true : filter === 'owed' ? f.nets.some(([, c]) => c > 0) : filter === 'owe' ? f.nets.some(([, c]) => c < 0) : f.nets.length === 0))
  const shownTotal = useCountUp(`total-${currency}`, Math.abs(total))
  const shownOwed = useCountUp(`owed-${currency}`, owed)
  const shownOwe = useCountUp(`owe-${currency}`, owe)

  return (
    <>
      <section className="hero">
        <p className="hero-total">
          {total === 0 && owed > 0 ? 'What you owe and are owed cancels out' : overall(total, money(shownTotal))}
        </p>
        {others.map((x) => (
          <p key={x.currency} className="hero-other">
            {overall(x.owed - x.owe, makeFormatter(x.currency)(Math.abs(x.owed - x.owe)))}
          </p>
        ))}
        <div className="hero-split">
          <div>
            <span>You are owed</span>
            <b>{money(shownOwed)}</b>
          </div>
          <div>
            <span>You owe</span>
            <b>{money(shownOwe)}</b>
          </div>
        </div>
      </section>

      <div className="section-head spaced">
        <h2>Friends</h2>
        <button className="btn small" onClick={onAdd}>
          + Add friend
        </button>
      </div>
      {friends.length === 0 ? (
        <Empty text="Add a friend to start splitting expenses." />
      ) : (
        <>
          {friends.length > 3 && (
            <Filters
              value={filter}
              onChange={setFilter}
              options={[
                ['all', 'All'],
                ['owed', 'Owe you'],
                ['owe', 'You owe'],
                ['settled', 'Settled'],
              ]}
            />
          )}
          {shownFriends.length === 0 && <Empty text="No friends in this view." />}
          <ul className="list">
          {shownFriends.map((f) => (
            <li key={f.id}>
              <button className="row row-btn" onClick={() => onOpen(f.id)}>
                <Avatar name={f.name} />
                <span className="row-main">{f.name}</span>
                <Balances nets={f.nets} />
              </button>
            </li>
          ))}
          </ul>
        </>
      )}
    </>
  )
}

function FriendForm({
  person,
  taken,
  onSave,
  onClose,
}: {
  person?: { id: string; name: string }
  taken: string[]
  onSave: (name: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState(person?.name ?? '')
  const [error, setError] = useState('')
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    const n = name.trim()
    if (!n) return setError('Enter a name.')
    if (taken.includes(n.toLowerCase())) return setError('You already have a friend with that name.')
    onSave(n)
  }
  return (
    <Sheet title={person ? 'Rename friend' : 'Add friend'} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Friend's name" autoFocus />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="btn" type="submit">
            {person ? 'Save name' : 'Add friend'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

function FriendView({
  state,
  nameOf,
  personId,
  onOpenGroup,
  onAddExpense,
  onOpenEntry,
  onSettle,
  onSettleAll,
  onRemind,
  onInvite,
  onRename,
  onMerge,
  onRemove,
  keepFriend,
  currencyIn,
  moneyIn,
  signedIn,
}: ViewCtx & {
  onRename: () => void
  onMerge: () => void
  personId: string
  onOpenGroup: (id: string) => void
  onAddExpense: () => void
  onOpenEntry: (e: Entry) => void
  onSettle: (g: Group, t: Transfer) => void
  onSettleAll: (open: { group: Group; transfer: Transfer }[]) => void
  onRemind: (amount: string) => void
  /** They are in a deleted group that can still be restored. */
  keepFriend: boolean
  onInvite: () => void
  onRemove: () => void
  signedIn: boolean
}) {
  const shared = state.groups.filter((g) => g.memberIds.includes(personId))
  const rows = shared.map((group) => {
    const transfer = groupTransfers(state.entries, group.id, group.simplify !== false).find(
      (t) => (t.from === ME && t.to === personId) || (t.from === personId && t.to === ME),
    )
    return { group, transfer, cents: transfer ? (transfer.to === ME ? transfer.amount : -transfer.amount) : 0 }
  })
  const totals = new Map<string, number>()
  for (const r of rows) totals.set(currencyIn(r.group.id), (totals.get(currencyIn(r.group.id)) ?? 0) + r.cents)
  const nets = [...totals].filter(([, cents]) => cents !== 0)
  const owedToMe = nets.filter(([, cents]) => cents > 0).map(([currency, cents]) => makeFormatter(currency)(cents))
  const open = rows.filter((r) => r.transfer)
  const direct = shared.find((g) => g.direct)
  const directEntries = direct ? state.entries.filter((e) => e.groupId === direct.id) : []
  const removable = !keepFriend && shared.every((g) => g.direct) && directEntries.length === 0
  const person = state.people.find((p) => p.id === personId)

  return (
    <>
      <section className="card">
        <p className="friend-total">
          <Balances nets={nets} />
        </p>
        {open.length > 0 && (
          <ul className="list plain">
            {open.map(({ group, transfer, cents }) => (
              <li key={group.id} className="row">
                <span className="group-emoji">
                  <Glyph of={group.emoji} />
                </span>
                {group.direct ? (
                  <span className="row-main">Non-group expenses</span>
                ) : (
                  <button className="row-main link-text" onClick={() => onOpenGroup(group.id)}>
                    {group.name}
                  </button>
                )}
                <Balance cents={cents} money={moneyIn(group.id)} />
                <button className="btn small quiet" onClick={() => onSettle(group, transfer!)}>
                  Settle
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="actions">
        <button className="btn" onClick={onAddExpense}>
          + Add expense
        </button>
        {owedToMe.length > 0 && (
          <button className="btn ghost" onClick={() => onRemind(owedToMe.join(' and '))}>
            Remind
          </button>
        )}
        {open.length > 1 && (
          <button className="btn ghost" onClick={() => onSettleAll(open.map((r) => ({ group: r.group, transfer: r.transfer! })))}>
            Settle all
          </button>
        )}
      </div>

      {person?.linked ? (
        <p className="muted join-note">{person.name} is on Splitfriend, so expenses you share update on both phones.</p>
      ) : (
        (person?.mine || !signedIn) && (
          <section className="card invite">
            <p className="muted">
              {person?.inviteCode
                ? `Invite code ${person.inviteCode}. ${person.name} has not joined yet.`
                : `${person?.name} is not on Splitfriend yet. Invite them to see and add shared expenses from their own phone. No account needed.`}
            </p>
            <button className="btn small ghost" onClick={onInvite}>
              {person?.inviteCode ? 'Share code' : 'Invite'}
            </button>
          </section>
        )
      )}

      {person?.payInfo && <PayInfo name={person.name} info={person.payInfo} />}

      <h2>Expenses with {nameOf(personId)}</h2>
      {directEntries.length === 0 ? (
        <Empty text="No one-to-one expenses yet. Expenses you share in groups show up in each group." />
      ) : (
        <EntryList entries={directEntries} state={state} money={String} nameOf={nameOf} onClick={onOpenEntry} />
      )}

      {person && !person.linked && (person.mine || !signedIn) && (
        <button className="link" onClick={onRename}>
          Rename {person.name}
        </button>
      )}
      {person && !person.linked && (person.mine || !signedIn) && mergeTargets(state.people, person).length > 0 && (
        <button className="link" onClick={onMerge}>
          {person.name} is in my list twice
        </button>
      )}
      {removable && (
        <button className="link danger-text" onClick={onRemove}>
          Remove friend
        </button>
      )}
    </>
  )
}

function Groups({ state, moneyIn, onOpen, onNew }: ViewCtx & { onOpen: (id: string) => void; onNew: () => void }) {
  const all = state.groups.filter((g) => !g.direct)
  const isSettled = (g: Group) => state.entries.some((e) => e.groupId === g.id) && groupTransfers(state.entries, g.id, g.simplify !== false).length === 0
  const groups = all.filter((g) => !isSettled(g))
  const settled = all.filter(isSettled)
  const [showSettled, setShowSettled] = useKept('settled-groups', false)
  const row = (g: Group) => {
    const net = Object.values(balancesWith(state.entries, [g.id], ME, exactGroups(state))).reduce((a, b) => a + b, 0)
    return (
      <li key={g.id}>
        <button className="row row-btn" onClick={() => onOpen(g.id)}>
          <span className="group-emoji">
                      <Glyph of={g.emoji} />
                    </span>
          <span className="row-main">
            {g.name}
            <small>{g.memberIds.length} members</small>
          </span>
          <Balance cents={net} money={moneyIn(g.id)} self />
        </button>
      </li>
    )
  }
  return (
    <>
      <div className="section-head">
        <h2>Your groups</h2>
        <button className="btn small" onClick={onNew}>
          + New group
        </button>
      </div>
      {all.length === 0 ? (
        <Empty text="Create a group for a trip, a flat or a night out." />
      ) : groups.length === 0 ? (
        <Empty text="Every group is settled up." />
      ) : (
        <ul className="list">{groups.map(row)}</ul>
      )}
      {settled.length > 0 && (
        <>
          <button className="link fold" aria-expanded={showSettled} onClick={() => transition('swap', () => setShowSettled((v) => !v))}>
            {showSettled ? 'Hide' : 'Show'} settled groups ({settled.length})
          </button>
          {showSettled && <ul className="list">{settled.map(row)}</ul>}
        </>
      )}
    </>
  )
}

// Dates are stored as YYYY-MM-DD; parse the parts so the day never shifts with the time zone.
const dateOf = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}
// A non-breaking space keeps "Dec 19" on one line.
const shortDate = (iso: string) => dateOf(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }).replace(/ /g, '\u00a0')
const monthLabel = (month: string) => dateOf(`${month}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
const byMonth = (entries: Entry[]) => {
  const groups: [string, Entry[]][] = []
  for (const e of entries) {
    const month = e.date.slice(0, 7)
    if (groups.at(-1)?.[0] === month) groups.at(-1)![1].push(e)
    else groups.push([month, [e]])
  }
  return groups
}

const NO_FILTER = { category: '', person: '', period: '' }

/** Tests a date against a named period: this month, last month, this year, or (empty) any time. */
const periodTest = (period: string) => {
  const now = today()
  const d = dateOf(`${now.slice(0, 7)}-01`)
  d.setMonth(d.getMonth() - 1)
  const last = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  const prefix = period === 'month' ? now.slice(0, 7) : period === 'last' ? last : period === 'year' ? now.slice(0, 4) : ''
  return (date: string) => date.startsWith(prefix)
}

/** Newest first, searchable list of ledger entries. */
function EntryList({
  entries,
  state,
  nameOf,
  onClick,
  labelFor,
}: Ctx & { entries: Entry[]; onClick: (e: Entry) => void; labelFor?: (e: Entry) => string | undefined }) {
  const [query, setQuery] = useState('')
  const { remove, edit, unseen, moneyIn } = useContext(Actions)
  // A sum only means something when everything in it is in one currency.
  const sumOf = (list: Entry[]) => {
    const texts = new Set(list.map((e) => moneyIn(e.groupId)(0)))
    return texts.size === 1 ? `${moneyIn(list[0].groupId)(list.reduce((sum, e) => sum + e.amount, 0))} in total` : 'in different currencies'
  }
  const [picked, setPicked] = useState<string[]>([])
  const chosen = picked.map((id) => entries.find((e) => e.id === id)).filter((e): e is Entry => !!e)
  const [selectMode, setSelectMode] = useState(false)
  const picking = selectMode || chosen.length > 0
  const stopPicking = () => {
    setPicked([])
    setSelectMode(false)
  }
  const toggle = (id: string) => setPicked((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  useEffect(() => {
    document.documentElement.classList.toggle('selecting', picking)
    return () => document.documentElement.classList.remove('selecting')
  }, [picking])
  const q = query.trim().toLowerCase()
  const sorted = [...entries].reverse().sort((a, b) => b.date.localeCompare(a.date))
  const [filtering, setFiltering] = useState(false)
  const [only, setOnly] = useState(NO_FILTER)
  const filtered = only.category || only.person || only.period
  const inPeriod = periodTest(only.period)
  const shown = sorted.filter(
    (e) =>
      (!q ||
        [e.description, e.note ?? '', nameOf(e.paidBy), categoryLabel(e.category), labelFor?.(e) ?? '']
          .join(' ')
          .toLowerCase()
          .includes(q)) &&
      (!only.category || (e.kind === 'expense' && (e.category ?? '🧾') === only.category)) &&
      (!only.person || only.person in paidShares(e) || only.person in e.splits) &&
      inPeriod(e.date),
  )
  const { count, more } = usePages(shown.length, `${q}|${only.category}|${only.person}|${only.period}`)
  const usedCategories = CATEGORIES.filter((c) => entries.some((e) => e.kind === 'expense' && (e.category ?? '🧾') === c.emoji))
  const usedPeople = state.people.filter((p) => entries.some((e) => p.id in paidShares(e) || p.id in e.splits))
  return (
    <>
      {entries.length > 1 && (
        <div className="list-tools">
          {entries.length > 3 && (
            <input
              className="search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search expenses"
              aria-label="Search expenses"
            />
          )}
          {entries.length > 3 && (
            <button className={filtered ? 'btn small' : 'btn small ghost'} aria-expanded={filtering} onClick={() => setFiltering((v) => !v)}>
              Filter
            </button>
          )}
          <button className="btn small ghost" onClick={() => (picking ? stopPicking() : setSelectMode(true))}>
            {picking ? 'Done' : 'Select'}
          </button>
        </div>
      )}
      {filtering && (
        <section className="card filter-panel">
          <label className="field">
            Category
            <select value={only.category} onChange={(e) => setOnly((f) => ({ ...f, category: e.target.value }))}>
              <option value="">All categories</option>
              {usedCategories.map((c) => (
                <option key={c.emoji} value={c.emoji}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid2">
            <label className="field">
              Person
              <select value={only.person} onChange={(e) => setOnly((f) => ({ ...f, person: e.target.value }))}>
                <option value="">Everyone</option>
                {usedPeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              When
              <select value={only.period} onChange={(e) => setOnly((f) => ({ ...f, period: e.target.value }))}>
                <option value="">Any time</option>
                <option value="month">This month</option>
                <option value="last">Last month</option>
                <option value="year">This year</option>
              </select>
            </label>
          </div>
        </section>
      )}
      {(filtered || q) && shown.length > 0 && (
        <p className="muted filter-sum" role="status">
          {shown.length} {shown.length === 1 ? 'item' : 'items'}, {sumOf(shown)}
          {filtered && (
            <button className="link small-link" onClick={() => setOnly(NO_FILTER)}>
              Clear filters
            </button>
          )}
        </p>
      )}
      {shown.length === 0 ? (
        <Empty text={q ? `Nothing matches “${query}”.` : 'Nothing matches these filters.'}>
          {filtered && (
            <button className="btn small ghost" onClick={() => setOnly(NO_FILTER)}>
              Clear filters
            </button>
          )}
        </Empty>
      ) : (
        <>
        {byMonth(shown.slice(0, count)).map(([month, items]) => (
          <section key={month}>
            <h3 className="list-head">{monthLabel(month)}</h3>
            <ul className="list">
              {items.map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  state={state}
                  money={moneyIn(e.groupId)}
                  nameOf={nameOf}
                  label={labelFor?.(e)}
                  picking={picking}
                  picked={picked.includes(e.id)}
                  isNew={unseen.has(e.id)}
                  onPick={() => toggle(e.id)}
                  onClick={() => onClick(e)}
                  onDelete={() => remove([e.id])}
                  onEdit={e.kind === 'expense' ? () => edit(e) : undefined}
                />
              ))}
            </ul>
          </section>
        ))}
        {more}
        </>
      )}
      {picking &&
        createPortal(
          <div className="selbar" role="toolbar" aria-label="Selected items">
            <span className="stack" aria-hidden>
              {chosen.slice(-3).map((e, i, shown) => (
                <span key={e.id} className="group-emoji" style={{ ['--tilt' as string]: `${(i - (shown.length - 1) / 2) * 9}deg` }}>
                  <EntryGlyph entry={e} size={18} />
                </span>
              ))}
              {chosen.length > 0 && (
                <b key={chosen.length} className="stack-count">
                  {chosen.length}
                </b>
              )}
            </span>
            <span className="row-main" role="status">
              {chosen.length ? `${chosen.length} selected` : 'Tap to select'}
              {chosen.length > 0 && <small>{sumOf(chosen)}</small>}
            </span>
            <button className="btn small ghost" onClick={stopPicking}>
              Cancel
            </button>
            <button
              className="btn small danger"
              disabled={chosen.length === 0}
              onClick={() => {
                remove(picked)
                stopPicking()
              }}
            >
              Delete
            </button>
          </div>,
          document.body,
        )}
    </>
  )
}

function EntryRow({
  entry,
  money,
  nameOf,
  onClick,
  label,
  picking,
  picked,
  isNew,
  onPick,
  onDelete,
  onEdit,
}: Ctx & {
  isNew?: boolean
  entry: Entry
  onClick: () => void
  label?: string
  picking: boolean
  picked: boolean
  onPick: () => void
  onDelete: () => void
  onEdit?: () => void
}) {
  const isPayment = entry.kind === 'payment'
  const receiver = Object.keys(entry.splits)[0]
  const myShare = entry.splits[ME] ?? 0
  const effect = isPayment ? 0 : (paidShares(entry)[ME] ?? 0) - myShare
  const payerCount = Object.keys(paidShares(entry)).length
  return (
    <li className={picked ? 'picked' : ''}>
      <SwipeRow
        onTap={picking ? onPick : onClick}
        onHold={onPick}
        locked={picking}
        left={{ label: 'Delete', tone: 'danger', run: onDelete }}
        right={onEdit && { label: 'Edit', tone: 'primary', run: onEdit }}
      >
        <span className="group-emoji pick">
          {picked ? (
            <span className="pick-mark">
              <IconCheck />
            </span>
          ) : (
            <EntryGlyph entry={entry} />
          )}
        </span>
        <span className="row-main">
          <span>
            {isPayment ? `${nameOf(entry.paidBy)} paid ${nameOf(receiver)}` : entry.description}
            {isNew && <b className="new-pill">New</b>}
          </span>
          <small>
            {isPayment ? 'Payment' : `${payerCount > 1 ? `${payerCount} people` : nameOf(entry.paidBy)} paid ${money(entry.amount)}`} on {shortDate(entry.date)}
            {label ? ` ${label}` : ''}
            {entry.note ? `. ${entry.note.replace(' · ', ', ')}` : ''}
            {(entry.repeat || entry.receipt || !!entry.comments?.length) && (
              <span className="marks">
                {entry.repeat && <Repeat size={14} role="img" aria-label="Repeats" />}
                {entry.receipt && <Paperclip size={14} role="img" aria-label="Has a receipt" />}
                {!!entry.comments?.length && (
                  <>
                    <MessageCircle size={14} role="img" aria-label="Comments:" />
                    {entry.comments.length}
                  </>
                )}
              </span>
            )}
          </small>
        </span>
        {isPayment ? (
          <b>{money(entry.amount)}</b>
        ) : effect === 0 ? (
          <span className="muted">not involved</span>
        ) : (
          <span className={effect > 0 ? 'pos' : 'neg'}>
            {effect > 0 ? 'you lent ' : 'you borrowed '}
            <b>{money(Math.abs(effect))}</b>
          </span>
        )}
      </SwipeRow>
    </li>
  )
}

function GroupView({
  state,
  money,
  nameOf,
  group,
  onAddExpense,
  onOpenEntry,
  onSettle,
  onShare,
  onSaveNote,
  onSimplify,
  onClearSplit,
  onSharePicture,
  onSetCode,
  history,
  signedIn,
  onInvite,
  onExport,
}: ViewCtx & {
  group: Group
  onSharePicture: (canvas: HTMLCanvasElement) => Promise<void>
  /** Replace the group's invite code, or turn it off. */
  onSetCode: (code?: string) => void
  history: HistoryProps
  onClearSplit: () => void
  onInvite: () => void
  signedIn: boolean
  onSimplify: (on: boolean) => void
  onSaveNote: (note: string) => void
  onAddExpense: () => void
  onOpenEntry: (e: Entry) => void
  onSettle: (t?: Transfer) => void
  onShare: (title: string, text: string) => void
  onExport: () => void
}) {
  const [section, setSection] = useState<'expenses' | 'totals' | 'details'>('expenses')
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const entries = state.entries.filter((e) => e.groupId === group.id)
  const transfers = groupTransfers(state.entries, group.id, group.simplify !== false)
  const net = netBalances(entries)

  const summary = () =>
    [
      `${group.name} balances`,
      ...(transfers.length
        ? transfers.map((t) => `${nameOf(t.from)} owes ${nameOf(t.to)} ${money(t.amount)}`)
        : ['Everyone is settled up.']),
      'Tracked with Splitfriend',
    ].join('\n')
  const picture = () =>
    balancePicture(
      group.name,
      `Who owes whom on ${dateOf(today()).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`,
      transfers.map((t) => ({
        left: `${nameOf(t.from)} owes ${nameOf(t.to)}`,
        right: money(t.amount),
        tone: t.to === ME ? 'pos' : t.from === ME ? 'neg' : 'plain',
      })),
      logoUrl,
    )

  return (
    <>
      <section className="card">
        <div className="section-head">
          <h2>Who owes whom</h2>
          <span className="button-pair">
            <button className="btn small ghost" onClick={() => void picture().then(onSharePicture)}>
              Picture
            </button>
            <button className="btn small ghost" onClick={() => onShare(`${group.name} balances`, summary())}>
              Share
            </button>
          </span>
        </div>
        {transfers.length === 0 ? (
          <p className="muted">Everyone is settled up.</p>
        ) : (
          <ul className="list plain">
            {transfers.map((t) => (
              <li key={t.from + t.to} className="row">
                <Avatar name={nameOf(t.from)} />
                <span className="row-main">
                  <span>
                    <b>{t.from === ME ? 'You' : nameOf(t.from)}</b> {t.from === ME ? 'owe' : 'owes'} <b>{t.to === ME ? 'you' : nameOf(t.to)}</b>
                  </span>
                  <small className={t.to === ME ? 'pos' : t.from === ME ? 'neg' : ''}>{money(t.amount)}</small>
                </span>
                <button className="btn small quiet" onClick={() => onSettle(t)}>
                  Settle
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="actions">
        <button className="btn" onClick={onAddExpense}>
          + Add expense
        </button>
        <button className="btn ghost" onClick={() => onSettle()}>
          Settle up
        </button>
      </div>

      <div className="segments three wide" role="tablist">
        {(['expenses', 'totals', 'details'] as const).map((s) => (
          <button key={s} role="tab" aria-selected={section === s} className={section === s ? 'active' : ''} onClick={() => setSection(s)}>
            {s === 'expenses' ? 'Expenses' : s === 'totals' ? 'Totals' : 'Details'}
          </button>
        ))}
      </div>

      {section === 'details' ? (
        <>
          <section className="card">
            <h2 className="flush">Members</h2>
            {group.defaultSplit && (
              <div className="row usual">
                <span className="row-main">
                  Usual split
                  <small>
                    {group.defaultSplit.who
                      .map((id) =>
                        group.defaultSplit!.type === 'equal'
                          ? nameOf(id)
                          : `${nameOf(id)} ${group.defaultSplit!.inputs[id] || 0}${group.defaultSplit!.type === 'percent' ? '%' : ` share${group.defaultSplit!.inputs[id] === '1' ? '' : 's'}`}`,
                      )
                      .join(', ')}
                    {group.defaultSplit.type === 'equal' ? ', equally' : ''}
                  </small>
                </span>
                <button className="btn small ghost" onClick={onClearSplit}>
                  Remove
                </button>
              </div>
            )}
        {group.memberIds.length > 2 && (
          <label className="switch">
            <input type="checkbox" checked={group.simplify !== false} onChange={(e) => onSimplify(e.target.checked)} />
            <span className="row-main">
              Simplify debts
              <small>{group.simplify !== false ? 'Fewest payments to settle everyone' : 'Exact debts between each pair of people'}</small>
            </span>
          </label>
        )}
        <div className="chips">
          {group.memberIds.map((id) => (
            <span key={id} className="chip">
              {nameOf(id)}{' '}
              <b className={(net[id] ?? 0) > 0 ? 'pos' : (net[id] ?? 0) < 0 ? 'neg' : 'muted'}>
                {(net[id] ?? 0) > 0 ? '+' : ''}
                {money(net[id] ?? 0)}
              </b>
            </span>
          ))}
        </div>
          </section>
      <section className="card invite">
        <p className="muted">
          {group.inviteCode
            ? `Group invite code ${group.inviteCode}. Anyone who enters it under Account joins this group.`
            : 'Invite people to this group with one code. They join from their own phone, no account needed.'}
        </p>
        <button className="btn small ghost" onClick={onInvite}>
          {group.inviteCode ? 'Share code' : 'Invite'}
        </button>
        {group.inviteCode && (
          <div className="invite-more">
            <button className="link small-link" onClick={() => onSetCode(newInviteCode())}>
              Get a new code
            </button>
            <button className="link small-link" onClick={() => onSetCode(undefined)}>
              Turn off
            </button>
          </div>
        )}
      </section>

      <section className="card notes">
        <div className="section-head">
          <h2>Notes</h2>
          {noteDraft === null && (
            <button className="btn small ghost" onClick={() => setNoteDraft(group.note ?? '')}>
              {group.note ? 'Edit' : 'Add'}
            </button>
          )}
        </div>
        {noteDraft === null ? (
          <p className={group.note ? 'note-text' : 'muted'}>{group.note || 'Keep the address, wifi password or plans here. Everyone in the group can see it.'}</p>
        ) : (
          <>
            <textarea
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value.slice(0, 2000))}
              rows={4}
              placeholder="Write a note for the group"
              aria-label="Group notes"
              autoFocus
            />
            <div className="actions">
              <button
                className="btn"
                onClick={() => {
                  onSaveNote(noteDraft.trim())
                  setNoteDraft(null)
                }}
              >
                Save
              </button>
              <button className="btn ghost" onClick={() => setNoteDraft(null)}>
                Cancel
              </button>
            </div>
          </>
        )}
      </section>
      {signedIn && <History key={group.id} {...history} groupId={group.id} live={state.entries} money={money} nameOf={nameOf} />}
        </>
      ) : entries.length === 0 ? (
        <Empty text="No expenses yet. Add the first one, or invite people to the group.">
          <button className="btn small ghost" onClick={() => setSection('details')}>
            Invite people
          </button>
        </Empty>
      ) : section === 'expenses' ? (
        <EntryList entries={entries} state={state} money={money} nameOf={nameOf} onClick={onOpenEntry} />
      ) : (
        <Totals entries={entries} group={group} money={money} nameOf={nameOf} onExport={onExport} />
      )}
    </>
  )
}

function Totals({
  entries,
  group,
  money,
  nameOf,
  onExport,
}: Pick<Ctx, 'money' | 'nameOf'> & { entries: Entry[]; group: Group; onExport: () => void }) {
  const expenses = entries.filter((e) => e.kind === 'expense')
  const total = expenses.reduce((s, e) => s + e.amount, 0)
  const paid = (id: string) => expenses.reduce((s, e) => s + (paidShares(e)[id] ?? 0), 0)
  const shareOf = (id: string) => expenses.reduce((s, e) => s + (e.splits[id] ?? 0), 0)
  const byCategory = CATEGORIES.map((c) => ({
    ...c,
    cents: expenses.filter((e) => (e.category ?? '🧾') === c.emoji).reduce((s, e) => s + e.amount, 0),
  }))
    .filter((c) => c.cents > 0)
    .sort((a, b) => b.cents - a.cents)
  const max = byCategory[0]?.cents ?? 1
  // The last six months, each the whole group's spending.
  const months = monthlyShare(expenses.map((e) => ({ ...e, splits: { all: e.amount } })), 'all', today())
  const busiest = months.reduce((a, b) => (b.cents > a.cents ? b : a))
  const topMonth = Math.max(busiest.cents, 1)

  return (
    <>
      <section className="card stats">
        <div>
          <span>Group spent</span>
          <b>{money(total)}</b>
        </div>
        <div>
          <span>You paid</span>
          <b>{money(paid(ME))}</b>
        </div>
        <div>
          <span>Your share</span>
          <b>{money(shareOf(ME))}</b>
        </div>
      </section>

      {total > 0 && (
        <section className="card">
          <h2 className="flush">By month</h2>
          <div className="months" role="img" aria-label={`Group spending: ${months.map((m) => `${monthLabel(m.month)} ${money(m.cents)}`).join(', ')}`}>
            {months.map((m, i) => (
              <div key={m.month} className={i === months.length - 1 ? 'month now' : 'month'}>
                <span className="month-bar">
                  <i style={{ height: `${Math.max((m.cents / topMonth) * 100, m.cents ? 4 : 0)}%` }} />
                </span>
                <small>{dateOf(`${m.month}-01`).toLocaleDateString(undefined, { month: 'short' })}</small>
              </div>
            ))}
          </div>
          <p className="muted hint">
            {monthLabel(months.at(-1)!.month)}: {money(months.at(-1)!.cents)}
            {busiest.cents > 0 && busiest.month !== months.at(-1)!.month ? `. The highest was ${monthLabel(busiest.month)}, ${money(busiest.cents)}.` : ''}
          </p>
        </section>
      )}

      {byCategory.length > 0 && (
        <section className="card">
          <h2 className="flush">By category</h2>
          {byCategory.map((c) => (
            <div key={c.emoji} className="bar-row">
              <span>
                <Glyph of={c.emoji} size={16} /> {c.label}
              </span>
              <b>{money(c.cents)}</b>
              <div className="bar">
                <i style={{ width: `${(c.cents / max) * 100}%` }} />
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <h2 className="flush">By person</h2>
        <table className="people-table">
          <thead>
            <tr>
              <th />
              <th>Paid</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody>
            {group.memberIds.map((id) => (
              <tr key={id}>
                <td>{nameOf(id)}</td>
                <td>{money(paid(id))}</td>
                <td>{money(shareOf(id))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <button className="btn ghost wide" onClick={onExport}>
        Export as spreadsheet (CSV)
      </button>
    </>
  )
}

function Filters<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="filters" role="tablist">
      {options.map(([id, label]) => (
        <button key={id} role="tab" aria-selected={value === id} className={value === id ? 'active' : ''} onClick={() => value !== id && transition('swap', () => onChange(id))}>
          {label}
        </button>
      ))}
    </div>
  )
}

const DONUT = ['var(--primary)', '#f0457a', '#ffb020', '#12a37f', '#8b6cf6']

/** What I spent (my share of expenses) over the last six months, plus where this month's money went. */
function Insights({ state, money, currencyIn }: ViewCtx) {
  const mine = state.entries.filter((e) => currencyIn(e.groupId) === state.currency)
  const months = monthlyShare(mine, ME, today())
  const max = Math.max(...months.map((m) => m.cents), 1)
  const current = months.at(-1)!
  const previous = months.at(-2)!
  const shown = useCountUp('month-spend', current.cents)
  // Compare like with like: last month only up to the same day.
  const day = today().slice(8)
  const [prevYear, prevMonth] = previous.month.split('-').map(Number)
  const lastDay = new Date(prevYear, prevMonth, 0).getDate()
  const spent = (month: string) => mine.reduce((s, e) => (e.kind === 'expense' && e.date.startsWith(month) && e.date.slice(8) <= day ? s + (e.splits[ME] ?? 0) : s), 0)
  const before = spent(previous.month)
  const change = before > 0 ? Math.round(((spent(current.month) - before) / before) * 100) : null
  const elsewhere = state.entries.filter((e) => e.kind === 'expense' && e.date.startsWith(current.month) && e.splits[ME] && currencyIn(e.groupId) !== state.currency).length

  const byCategory = new Map<string, number>()
  for (const e of mine)
    if (e.kind === 'expense' && e.date.slice(0, 7) === current.month && e.splits[ME])
      byCategory.set(e.category ?? '🧾', (byCategory.get(e.category ?? '🧾') ?? 0) + e.splits[ME])
  const sorted = [...byCategory].sort((a, b) => b[1] - a[1])
  const top = sorted.length > 5 ? [...sorted.slice(0, 4), ['➕', sorted.slice(4).reduce((a, c) => a + c[1], 0)] as [string, number]] : sorted
  const sum = top.reduce((a, c) => a + c[1], 0)
  let turn = 0
  const ring = top
    .map(([, cents], i) => {
      const from = turn
      turn += (cents / sum) * 100
      return `${DONUT[i]} ${from}% ${turn}%`
    })
    .join(', ')

  return (
    <section className="card insights">
      <p className="hero-label">Your spending this month</p>
      <p className="insights-total">
        {money(shown)}
        {change !== null && change !== 0 && (
          <span className={change > 0 ? 'trend neg' : 'trend pos'}>
            {Math.abs(change)}% {change > 0 ? 'more' : 'less'} than {lastDay > Number(day) ? `${shortDate(`${previous.month}-01`)} to ${Number(day)}` : monthLabel(previous.month)}
          </span>
        )}
      </p>
      {elsewhere > 0 && (
        <p className="muted hint">
          Not counted: {elsewhere} {elsewhere === 1 ? 'expense' : 'expenses'} in other currencies.
        </p>
      )}
      {!!state.budget && (
        <div className="budget">
          <div className="bar">
            <i className={current.cents > state.budget ? 'over' : ''} style={{ width: `${Math.min(100, (current.cents / state.budget) * 100)}%` }} />
          </div>
          <small className={current.cents > state.budget ? 'neg' : 'muted'}>
            {current.cents > state.budget
              ? `${money(current.cents - state.budget)} over your ${money(state.budget)} budget`
              : `${money(state.budget - current.cents)} left of your ${money(state.budget)} budget`}
          </small>
        </div>
      )}
      <div className="months" role="img" aria-label="Your share of expenses for the last six months">
        {months.map((m) => (
          <div key={m.month} className={m.month === current.month ? 'month now' : 'month'}>
            <span className="month-bar">
              <i style={{ height: `${Math.max((m.cents / max) * 100, m.cents ? 4 : 0)}%` }} />
            </span>
            <small>{dateOf(`${m.month}-01`).toLocaleDateString(undefined, { month: 'short' })}</small>
          </div>
        ))}
      </div>
      {top.length > 0 && (
        <div className="donut-row">
          <div className="donut" style={{ background: `conic-gradient(${ring})` }} role="img" aria-label="This month by category" />
          <ul className="legend">
            {top.map(([emoji, cents], i) => (
              <li key={emoji}>
                <i style={{ background: DONUT[i] }} />
                <span>
                  <Glyph of={emoji} size={16} /> {emoji === '➕' ? 'Other' : categoryLabel(emoji)}
                </span>
                <b>{money(cents)}</b>
                <small>{Math.round((cents / sum) * 100)}%</small>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function Activity({ onOpen, onReport, ...ctx }: ViewCtx & { onOpen: (e: Entry) => void; onReport: () => void }) {
  const { state, money, nameOf, groupLabel } = ctx
  const [kind, setKind] = useState<'all' | 'expense' | 'payment'>('all')
  const label = (e: Entry) => {
    const g = state.groups.find((x) => x.id === e.groupId)
    return g ? `${g.direct ? 'with' : 'in'} ${groupLabel(g)}` : undefined
  }
  const entries = kind === 'all' ? state.entries : state.entries.filter((e) => e.kind === kind)
  return (
    <>
      {state.entries.length === 0 ? (
        <Empty text="Nothing here yet. Tap + to add your first expense." />
      ) : (
        <>
          <Insights {...ctx} />
          <button className="btn ghost wide" onClick={onReport}>
            Spending report
          </button>
          <h2>Recent activity</h2>
          <Filters
            value={kind}
            onChange={setKind}
            options={[
              ['all', 'All'],
              ['expense', 'Expenses'],
              ['payment', 'Payments'],
            ]}
          />
          {entries.length === 0 ? (
            <Empty text="Nothing in this view yet." />
          ) : (
            <EntryList entries={entries} state={state} money={money} nameOf={nameOf} onClick={onOpen} labelFor={label} />
          )}
        </>
      )}
    </>
  )
}

function ReceiptPhoto({ path, signedIn }: { path: string; signedIn: boolean }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setUrl(undefined)
    if (signedIn) void receiptUrl(path).then((u) => live && setUrl(u))
    else setUrl(null)
    return () => {
      live = false
    }
  }, [path, signedIn])
  if (url === undefined) return <div className="receipt-photo loading" aria-label="Loading receipt photo" />
  if (url === null) return <p className="muted">{signedIn ? 'The receipt photo could not be loaded right now.' : 'Log in to see the receipt photo.'}</p>
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img className="receipt-photo" src={url} alt="Receipt" />
    </a>
  )
}

interface JoinProps {
  busy: boolean
  error: string
  start: (code: string) => Promise<void>
}

/** One expense: who paid, what each person owes, its receipt and comments, and the actions on it. */
function ExpenseDetail({
  state,
  entry,
  group,
  money,
  nameOf,
  groupLabel,
  signedIn,
  history,
  onEdit,
  onCopy,
  onComment,
  onDeleteComment,
  onDelete,
  onShare,
  onClose,
}: ViewCtx & {
  onDeleteComment: (id: string) => void
  history: HistoryProps
  entry: Entry
  group: Group
  signedIn: boolean
  onShare: (title: string, text: string) => void
  onEdit: (e: Entry) => void
  onCopy: (e: Entry) => void
  onComment: (text: string) => void
  onDelete: () => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState('')
  const paid = paidShares(entry)
  const payerIds = Object.keys(paid)
  const ids = [...new Set([...payerIds, ...Object.keys(entry.splits)])].sort((a, b) => Number(b === ME) - Number(a === ME))
  const fullDate = (iso: string) => dateOf(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  const send = (ev: FormEvent) => {
    ev.preventDefault()
    if (!draft.trim()) return
    onComment(draft.trim())
    setDraft('')
  }
  return (
    <Sheet title="Expense" onClose={onClose}>
      <div className="detail-head">
        <span className="group-emoji big">
          <EntryGlyph entry={entry} size={30} />
        </span>
        <p className="detail-title">{entry.description}</p>
        <p className="detail-amount">{money(entry.amount)}</p>
        <p className="muted">
          {payerIds.length > 1 ? `${payerIds.length} people paid` : `${nameOf(entry.paidBy)} paid`} on {fullDate(entry.date)}, {group.direct ? 'with' : 'in'} {groupLabel(group)}
        </p>
        {entry.repeat && (
          <p className="muted">
            Repeats every {entry.repeat === 'weekly' ? 'week' : 'month'}, next on {fullDate(nextRepeatDate(entry.date, entry.repeat))}
          </p>
        )}
        {entry.fx && (
          <p className="muted">
            Paid as {makeFormatter(entry.fx.currency)(entry.fx.amount)}, at 1 {entry.fx.currency} = {entry.fx.rate} {state.currency}
          </p>
        )}
        {entry.note && <p className="notice">{entry.note}</p>}
      </div>

      {entry.items?.length ? (
        <>
          <h3 className="list-head">Items</h3>
          <ul className="list plain">
            {entry.items.map((item, i) => (
              <li key={i} className="row">
                <span className="row-main">
                  {item.name || 'Item'}
                  <small>{item.who.map(nameOf).join(', ')}</small>
                </span>
                <b>{(entry.fx ? makeFormatter(entry.fx.currency) : money)(item.cents)}</b>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className="list-head">Split between {Object.keys(entry.splits).length}</h3>
      <ul className="list plain">
        {ids.map((id) => (
          <li key={id} className="row">
            <Avatar name={nameOf(id)} />
            <span className="row-main">
              {nameOf(id)}
              <small>{paid[id] ? `paid ${money(paid[id])}` : payerIds.length > 1 ? 'did not pay' : `owes ${nameOf(entry.paidBy)}`}</small>
            </span>
            <b>{money(entry.splits[id] ?? 0)}</b>
          </li>
        ))}
      </ul>

      {entry.receipt && (
        <>
          <h3 className="list-head">Receipt</h3>
          <ReceiptPhoto path={entry.receipt} signedIn={signedIn} />
        </>
      )}

      <h3 className="list-head">Comments</h3>
      {entry.comments?.length ? (
        <ul className="comments">
          {entry.comments.map((c) => (
            <li key={c.id} className={c.by === ME ? 'mine' : ''}>
              <small>
                {nameOf(c.by)}, {new Date(c.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              </small>
              {c.text}
              {c.by === ME && (
                <button className="comment-delete" onClick={() => onDeleteComment(c.id)} aria-label="Delete comment">
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No comments yet.</p>
      )}
      <form className="add-person comment-box" onSubmit={send}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Write a comment" aria-label="Write a comment" maxLength={500} />
        <button className="btn small" type="submit" disabled={!draft.trim()}>
          Send
        </button>
      </form>

      <div className="actions">
        <button className="btn" onClick={() => onEdit(entry)}>
          Edit
        </button>
        <button className="btn ghost" onClick={() => onCopy(entry)}>
          Duplicate
        </button>
        <button
          className="btn ghost"
          onClick={() =>
            onShare(
              entry.description,
              [
                `${entry.description}: ${money(entry.amount)}`,
                `${payerIds.map(nameOf).join(' and ')} paid on ${fullDate(entry.date)} (${groupLabel(group)})`,
                ...Object.entries(entry.splits).map(([id, cents]) => `${nameOf(id)}: ${money(cents)}`),
                'Tracked with Splitfriend',
              ].join('\n'),
            )
          }
        >
          Share
        </button>
      </div>
      {signedIn && <History {...history} groupId={group.id} entryId={entry.id} live={[entry]} money={money} nameOf={nameOf} />}
      <div className="actions">
        <HoldButton className="btn danger wide" onConfirm={onDelete}>
          Hold to delete
        </HoldButton>
      </div>
    </Sheet>
  )
}

function Account({
  state,
  stored,
  join,
  restoreEntry,
  setState,
  notify,
  cloud,
  moneyIn,
  groupLabel,
  onSetPin,
  updates,
}: {
  state: AppState
  setState: (f: (s: AppState) => AppState) => void
  notify: (text: string, undo?: Toast['undo']) => void
  cloud: Cloud
  moneyIn: ViewCtx['moneyIn']
  /** Everything on the phone, deleted groups included. */
  stored: AppState
  restoreEntry: (entry: Entry) => void
  join: JoinProps
  groupLabel: (g: Group) => string
  onSetPin: () => void
  updates: ReturnType<typeof useUpdate>
}) {
  const trash = (state.trash ?? []).filter((t) => t.at >= daysAgo(30))
  const deletedGroups = stored.groups.filter((g) => g.deletedAt && g.deletedAt >= daysAgo(30))
  const savedName = state.people.find((p) => p.id === ME)?.name ?? ''
  const myPayInfo = state.people.find((p) => p.id === ME)?.payInfo ?? ''
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [budgetText, setBudgetText] = useState(state.budget ? String(state.budget / 100) : '')
  const badBudget = budgetText.trim() !== '' && !parseCents(budgetText)
  const restoreFromTrash = (entry: Entry) =>
    state.groups.some((g) => g.id === entry.groupId) ? restoreEntry(entry) : notify('Restore its group first, or it has been deleted for good')
  const fileRef = useRef<HTMLInputElement>(null)

  const backup = async () => {
    const result = await exportFile(`splitfriend-backup-${today()}.json`, JSON.stringify({ ...stored, account: undefined, pin: undefined }, null, 2), 'application/json')
    if (result === 'saved') notify('Backup downloaded')
    if (result === 'copied') notify('Backup copied to clipboard')
  }
  const restore = async (file: File) => {
    try {
      const data: unknown = JSON.parse(await file.text())
      if (!isBackup(data)) throw new Error('not a backup')
      if (!confirm('Replace everything in the app with this backup?')) return
      setState((s) => ({ ...emptyState(data.currency), ...data, onboarded: true, account: undefined, pin: s.pin }))
      notify('Backup restored', () => stored)
    } catch {
      notify('That file is not a Splitfriend backup')
    }
  }

  return (
    <>
      <h2>Account</h2>
      <section className="card">
        <label className="field">
          Your name
          <input
            value={nameDraft ?? savedName}
            maxLength={80}
            onChange={(e) => {
              const name = e.target.value
              setNameDraft(name)
              if (name.trim()) setState((s) => ({ ...s, people: s.people.map((p) => (p.id === ME ? { ...p, name: name.trim() } : p)) }))
            }}
            onBlur={() => setNameDraft(null)}
          />
        </label>
        <label className="field">
          How friends can pay you
          <input
            value={myPayInfo}
            maxLength={200}
            placeholder="e.g. Easypaisa 0300 1234567"
            onChange={(e) => setState((s) => ({ ...s, people: s.people.map((p) => (p.id === ME ? { ...p, payInfo: e.target.value || undefined } : p)) }))}
          />
        </label>
        <p className="muted hint">Shown to people you share a group or expenses with, when they settle up. Only you can change it. Never put a PIN or password here.</p>
        <label className="field">
          Currency
          <select
            value={state.currency}
            onChange={(e) => {
              const currency = e.target.value
              setState((s) => ({ ...s, currency, budget: undefined }))
              setBudgetText('')
              notify(state.budget ? `Now ${currency}. Set your budget again in ${currency}.` : `New groups will use ${currency}`)
            }}
          >
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <p className="muted hint">For new groups and your spending totals. Each group keeps its own currency.</p>
        <p className="field-label">Appearance</p>
        <div className="segments three" role="radiogroup" aria-label="Appearance">
          {(
            [
              ['system', 'Auto'],
              ['light', 'Light'],
              ['dark', 'Dark'],
            ] as [Theme, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={state.theme === id}
              className={state.theme === id ? 'active' : ''}
              onClick={(e) => {
                if (state.theme === id) return
                const box = e.currentTarget.getBoundingClientRect()
                revealTheme(e.clientX || box.left + box.width / 2, e.clientY || box.top + box.height / 2, () => {
                  setState((s) => ({ ...s, theme: id }))
                  document.documentElement.dataset.theme = id
                })
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <h2>Budget and lock</h2>
      <section className="card">
        <label className="field">
          Monthly budget ({state.currency})
          <input
            inputMode="decimal"
            placeholder="No budget"
            value={budgetText}
            aria-invalid={badBudget || undefined}
            onChange={(e) => {
              setBudgetText(e.target.value)
              const value = parseCents(e.target.value)
              // Something unreadable keeps the last good budget; only an empty box removes it.
              if (value || !e.target.value.trim()) setState((s) => ({ ...s, budget: value || undefined }))
            }}
          />
        </label>
        {badBudget ? (
          <p className="error" role="alert">
            Enter an amount such as 50,000{state.budget ? `. Your budget is still ${makeFormatter(state.currency)(state.budget)}.` : '.'}
          </p>
        ) : (
          <p className="muted hint">Your share of expenses each month is measured against this on the Activity tab.</p>
        )}
        <p className="field-label">App lock</p>
        {state.pin ? (
          <>
            <p className="muted hint with-icon">
              <LockIcon size={16} aria-hidden /> The app asks for your PIN when it opens.
            </p>
            <div className="actions">
              <button className="btn ghost" onClick={onSetPin}>
                Change PIN
              </button>
              <HoldButton
                onConfirm={() => {
                  setState((s) => ({ ...s, pin: undefined }))
                  notify('App lock turned off')
                }}
              >
                Hold to turn off
              </HoldButton>
            </div>
          </>
        ) : (
          <>
            <p className="muted hint">Ask for a 4-digit PIN whenever the app is opened.</p>
            <div className="actions">
              <button className="btn ghost" onClick={onSetPin}>
                Set a PIN
              </button>
            </div>
          </>
        )}
      </section>

      {trash.length + deletedGroups.length > 0 && (
        <>
          <h2>Recently deleted</h2>
          <section className="card">
            <p className="muted hint">Kept for 30 days. Restoring a group brings it back for everyone in it.</p>
            <ul className="list plain">
              {deletedGroups.map((g) => (
                <li key={g.id} className="row">
                  <span className="group-emoji">
                      <Glyph of={g.emoji} />
                    </span>
                  <span className="row-main">
                    {g.name}
                    <small>Group deleted on {shortDate(g.deletedAt!)}</small>
                  </span>
                  <button
                    className="btn small ghost"
                    onClick={() => {
                      transition('swap', () => setState((s) => ({ ...s, groups: s.groups.map((x) => (x.id === g.id ? { ...x, deletedAt: undefined } : x)) })))
                      notify('Group restored')
                    }}
                  >
                    Restore
                  </button>
                </li>
              ))}
              {trash.slice(0, 20).map(({ entry }) => {
                const group = state.groups.find((g) => g.id === entry.groupId)
                return (
                  <li key={entry.id} className="row">
                    <span className="group-emoji">
                      <EntryGlyph entry={entry} />
                    </span>
                    <span className="row-main">
                      {entry.kind === 'payment' ? 'Payment' : entry.description}
                      <small>
                        {moneyIn(entry.groupId)(entry.amount)} on {shortDate(entry.date)}
                        {group ? `, ${group.direct ? 'with' : 'in'} ${groupLabel(group)}` : ''}
                      </small>
                    </span>
                    <button className="btn small ghost" onClick={() => restoreFromTrash(entry)}>
                      Restore
                    </button>
                  </li>
                )
              })}
            </ul>
            {trash.length > 0 && (
              <HoldButton className="link danger-text" onConfirm={() => setState((s) => ({ ...s, trash: [] }))}>
                Hold to erase deleted expenses
              </HoldButton>
            )}
          </section>
        </>
      )}

      <h2>Sync with friends</h2>
      <SyncCard cloud={cloud} notify={notify} join={join} />

      <h2>App updates</h2>
      <section className="card">
        {updates.update ? (
          <>
            <p className="sync-line">
              <span className="row-main">
                Version {updates.update.version} is ready
                <small>You have version {APP_VERSION}</small>
              </span>
            </p>
            {updates.update.notes && <p className="muted hint">What's new: {updates.update.notes}</p>}
            <div className="actions">
              <a className="btn" href={updates.update.url} target="_blank" rel="noreferrer">
                Download update
              </a>
            </div>
            <p className="muted hint">
              The download opens in your browser. When it finishes, tap the file and choose Install. Your data is kept.
            </p>
          </>
        ) : (
          <>
            <p className="sync-line">
              <span className="row-main">
                Version {APP_VERSION}
                <small>
                  {updates.state === 'checking'
                    ? 'Checking…'
                    : updates.state === 'failed'
                      ? 'Could not check. Try again when you are online.'
                      : updates.state === 'current'
                        ? 'You have the latest version.'
                        : 'Updates are checked when the app opens.'}
                </small>
              </span>
              <button className="btn small ghost" onClick={() => void updates.check()} disabled={updates.state === 'checking'} aria-busy={updates.state === 'checking'}>
                Check
              </button>
            </p>
          </>
        )}
      </section>

      <h2>Your data</h2>
      <section className="card">
        <p className="muted">
          {cloud.guest
            ? 'Your data syncs as a guest and is tied to this phone. Add an email above, or keep a backup, so you cannot lose it.'
            : cloud.signedIn
            ? 'Your data is saved to your account. You can also download a copy.'
            : 'Everything is stored only on this device. Keep a backup so you can restore it or move to another phone.'}
        </p>
        <div className="actions">
          <button className="btn ghost" onClick={backup}>
            Back up
          </button>
          {!cloud.signedIn && (
            <button className="btn ghost" onClick={() => fileRef.current?.click()}>
              Restore
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json,text/plain,application/octet-stream"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void restore(file)
            e.target.value = ''
          }}
        />
        {!cloud.signedIn && (
          <HoldButton
            className="link danger-text"
            onConfirm={() => {
              setState((s) => ({ ...emptyState(s.currency, s.people.find((p) => p.id === ME)?.name), theme: s.theme, pin: s.pin, budget: s.budget }))
              notify('All data cleared', () => stored)
            }}
          >
            Hold to clear all data
          </HoldButton>
        )}
      </section>
    </>
  )
}

function SyncCard({ cloud, notify, join }: { cloud: Cloud; notify: (text: string) => void; join: JoinProps }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [reset, setReset] = useState<'off' | 'request' | 'finish'>('off')
  const [proof, setProof] = useState('')
  const [upgrade, setUpgrade] = useState<'off' | 'request' | 'finish'>('off')

  const joinWithCode = (e: FormEvent) => {
    e.preventDefault()
    setMessage(null)
    if (code.trim()) void join.start(code.trim())
  }
  const joinError = join.error && (
    <p className="error" role="alert">
      {join.error}
    </p>
  )

  const run = async (action: () => Promise<string | null>, done?: () => void) => {
    setBusy(true)
    setMessage(null)
    const result = await action()
    setBusy(false)
    if (result === 'confirm')
      setMessage({ text: 'Almost there: open the confirmation link we emailed you, then log in here.', error: false })
    else if (result) setMessage({ text: result, error: true })
    else done?.()
  }
  const credentials = () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Enter a valid email address.'
    if (password.length < 6) return 'Use a password of at least 6 characters.'
    return null
  }
  const note = message && (
    <p className={message.error ? 'error' : 'notice'} role={message.error ? 'alert' : 'status'}>
      {message.text}
    </p>
  )

  if (!cloud.signedIn && reset !== 'off')
    return (
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          const mail = email.trim()
          if (!/^\S+@\S+\.\S+$/.test(mail)) return setMessage({ text: 'Enter a valid email address.', error: true })
          if (reset === 'request')
            return void run(
              () => cloud.requestReset(mail),
              () => {
                setReset('finish')
                setMessage({ text: `If ${mail} has an account, a reset email is on its way.`, error: false })
              },
            )
          if (password.length < 6) return setMessage({ text: 'Use a password of at least 6 characters.', error: true })
          void run(
            () => cloud.resetPassword(mail, proof, password),
            () => {
              setReset('off')
              setProof('')
              setPassword('')
              notify('Password changed. You are logged in.')
            },
          )
        }}
      >
        <p className="muted">
          {reset === 'request'
            ? 'Enter the email you signed up with and we will send you a reset email.'
            : 'Open the email, then enter its 6-digit code here. If the email only has a link, do not open it: press and hold it, copy the link and paste it here.'}
        </p>
        <label className="field">
          Email
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </label>
        {reset === 'finish' && (
          <>
            <label className="field">
              Code or link from the email
              <input value={proof} onChange={(e) => setProof(e.target.value)} autoComplete="one-time-code" aria-label="Code or link from the email" />
            </label>
            <label className="field">
              New password
              <PasswordInput autoComplete="new-password" value={password} onChange={setPassword} />
            </label>
          </>
        )}
        {note}
        <div className="actions">
          <button className="btn" type="submit" disabled={busy} aria-busy={busy}>
            {reset === 'request' ? 'Send reset email' : 'Change password'}
          </button>
        </div>
        <button
          className="link"
          type="button"
          onClick={() => {
            setReset(reset === 'finish' ? 'request' : 'off')
            setMessage(null)
          }}
        >
          {reset === 'finish' ? 'Send the email again' : 'Back to log in'}
        </button>
      </form>
    )

  if (!cloud.signedIn)
    return (
      <>
      <form
        className="card"
        onSubmit={joinWithCode}
      >
        <p className="muted">No account needed: enter a friend's invite code to share expenses with them straight away.</p>
        <label className="field">
          Invite code
          <span className="add-person">
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. ABCD2345" aria-label="Invite code" />
            <button className="btn small" type="submit" disabled={join.busy} aria-busy={join.busy}>
              Join
            </button>
          </span>
        </label>
        {joinError}
        <p className="muted hint">To invite someone yourself, open a friend and tap Invite.</p>
      </form>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => credentials() ?? cloud.signIn(email.trim(), password))
        }}
      >
        <p className="muted">
          Log in to keep your data in your account and share groups with friends. Anything already on this device is added to your
          account.
        </p>
        <label className="field">
          Email
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </label>
        <label className="field">
          Password
          <PasswordInput autoComplete="current-password" value={password} onChange={setPassword} />
        </label>
        {note}
        <div className="actions">
          <button className="btn" type="submit" disabled={busy} aria-busy={busy}>
            Log in
          </button>
          <button
            className="btn ghost"
            type="button"
            disabled={busy}
            onClick={() => void run(async () => credentials() ?? cloud.signUp(email.trim(), password))}
          >
            Create account
          </button>
        </div>
        <button
          className="link"
          type="button"
          onClick={() => {
            setReset('request')
            setPassword('')
            setMessage(null)
          }}
        >
          Forgot password?
        </button>
      </form>
      </>
    )

  return (
    <section className="card">
      <p className="sync-line">
        <span className={`dot ${cloud.status}`} aria-hidden />
        <span className="row-main">
          {cloud.guest ? 'Guest on this phone' : cloud.email}
          <small>
            {cloud.status === 'synced' ? 'Synced' : cloud.status === 'syncing' ? 'Syncing…' : 'Offline. Changes will sync when you are back online.'}
          </small>
        </span>
      </p>
      <form
        onSubmit={joinWithCode}
      >
        <label className="field">
          Got an invite code from a friend?
          <span className="add-person">
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. ABCD2345" aria-label="Invite code" />
            <button className="btn small ghost" type="submit" disabled={join.busy} aria-busy={join.busy}>
              Join
            </button>
          </span>
        </label>
        {joinError}
      </form>
      {cloud.guest && upgrade === 'off' && (
        <>
          <p className="notice">
            You are syncing without an account. If this phone is lost or the app is removed, this data cannot be opened again. Add an email
            to keep it safe and use it on other phones.
          </p>
          <div className="actions">
            <button
              className="btn ghost"
              onClick={() => {
                setUpgrade('request')
                setMessage(null)
              }}
            >
              Add email and password
            </button>
          </div>
        </>
      )}
      {cloud.guest && upgrade !== 'off' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const mail = email.trim()
            if (!/^\S+@\S+\.\S+$/.test(mail)) return setMessage({ text: 'Enter a valid email address.', error: true })
            if (upgrade === 'request')
              return void run(
                () => cloud.addEmail(mail),
                () => {
                  setUpgrade('finish')
                  setMessage({ text: `We sent an email to ${mail}.`, error: false })
                },
              )
            if (password.length < 6) return setMessage({ text: 'Use a password of at least 6 characters.', error: true })
            void run(
              () => cloud.confirmEmail(mail, proof, password),
              () => {
                setUpgrade('off')
                setProof('')
                setPassword('')
                notify('Email added. You can now log in on any phone.')
              },
            )
          }}
        >
          <label className="field">
            Email
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </label>
          {upgrade === 'finish' && (
            <>
              <p className="muted hint">
                Open the email, then enter its 6-digit code here. If it only has a link, do not open it: press and hold it, copy the link and
                paste it here.
              </p>
              <label className="field">
                Code or link from the email
                <input value={proof} onChange={(e) => setProof(e.target.value)} autoComplete="one-time-code" />
              </label>
              <label className="field">
                Choose a password
                <PasswordInput autoComplete="new-password" value={password} onChange={setPassword} />
              </label>
            </>
          )}
          <div className="actions">
            <button className="btn" type="submit" disabled={busy} aria-busy={busy}>
              {upgrade === 'request' ? 'Send confirmation email' : 'Save email and password'}
            </button>
            <button className="btn ghost" type="button" onClick={() => setUpgrade(upgrade === 'finish' ? 'request' : 'off')}>
              Back
            </button>
          </div>
        </form>
      )}
      {note}
      <HoldButton className="link danger-text" onConfirm={() => void cloud.signOut()}>
        {cloud.guest ? 'Hold to stop syncing and erase this phone' : 'Hold to log out'}
      </HoldButton>
    </section>
  )
}

const PIN_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']

/** Four dots and a number pad. Calls `onDone` with each complete 4-digit entry and clears when told it was wrong. */
function PinPad({ onDone, wrong }: { onDone: (pin: string) => void; wrong: number }) {
  const [digits, setDigits] = useState('')
  const [bad, setBad] = useState(false)
  useEffect(() => {
    setDigits('')
    if (!wrong) return
    setBad(true)
    const t = setTimeout(() => setBad(false), 700)
    return () => clearTimeout(t)
  }, [wrong])
  const press = (key: string) => {
    buzz(6)
    if (key === '⌫') return setDigits((d) => d.slice(0, -1))
    if (digits.length >= 4) return
    const next = digits + key
    setDigits(next)
    if (next.length === 4) setTimeout(() => onDone(next), 140)
  }
  return (
    <div className="pin">
      <div className={bad ? 'pin-dots wrong' : 'pin-dots'} role="status" aria-label={`${digits.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((i) => (
          <i key={i} className={i < digits.length ? 'on' : ''} />
        ))}
      </div>
      <div className="pin-pad">
        {PIN_KEYS.map((k, i) =>
          k ? (
            <button key={k} type="button" onClick={() => press(k)} aria-label={k === '⌫' ? 'Delete' : k}>
              {k}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  )
}

function PinSetup({ onSave, onClose }: { onSave: (hash: string) => void; onClose: () => void }) {
  const [first, setFirst] = useState('')
  const [wrong, setWrong] = useState(0)
  return (
    <Sheet title={first ? 'Enter the PIN again' : 'Choose a 4-digit PIN'} onClose={onClose}>
      <PinPad
        key={first ? 'again' : 'first'}
        wrong={wrong}
        onDone={(pin) => {
          if (!first) return setFirst(pin)
          if (pin === first) return void hashPin(pin).then(onSave)
          buzz([30, 40, 30])
          setFirst('')
          setWrong((n) => n + 1)
        }}
      />
      <p className="muted hint center">{wrong && !first ? 'Those did not match. Start again.' : 'You will be asked for it each time the app opens.'}</p>
    </Sheet>
  )
}

function Lock({ hash, onOpen, onReset, signedIn }: { hash: string; onOpen: () => void; onReset: () => void; signedIn: boolean }) {
  const [wrong, setWrong] = useState(0)
  const [forgot, setForgot] = useState(false)
  return (
    <div className="app welcome lock">
      <img className="logo big" src={logoUrl} alt="" />
      <h1>Enter your PIN</h1>
      <PinPad
        wrong={wrong}
        onDone={(pin) =>
          void hashPin(pin).then((h) => {
            if (h === hash) return onOpen()
            buzz([30, 40, 30])
            setWrong((n) => n + 1)
          })
        }
      />
      {forgot ? (
        <div className="card">
          <p className="muted">
            {signedIn
              ? 'Resetting logs you out and removes the PIN. Your data stays in your account: log in again to get it back.'
              : 'Resetting removes the PIN and deletes everything stored in the app on this phone. This cannot be undone.'}
          </p>
          <HoldButton className="btn danger wide" onConfirm={onReset}>
            Hold to reset
          </HoldButton>
        </div>
      ) : (
        <button className="link" onClick={() => setForgot(true)}>
          Forgot PIN?
        </button>
      )}
    </div>
  )
}

interface HistoryProps {
  load: Cloud['history']
  onRestore: (entry: Entry) => void
}

/** Who added, edited or deleted what. Read when opened, so it costs nothing until someone looks. */
function History({
  load,
  onRestore,
  groupId,
  entryId,
  live,
  money,
  nameOf,
}: HistoryProps & Pick<Ctx, 'money' | 'nameOf'> & { groupId: string; entryId?: string; live: Entry[] }) {
  const [open, setOpen] = useState(false)
  const [changes, setChanges] = useState<Change[] | null | undefined>(undefined)
  const [all, setAll] = useState(false)
  const toggle = () => {
    setOpen(!open)
    if (open) return
    setChanges(undefined)
    void load(groupId, entryId).then(setChanges)
  }
  const show = { money, nameOf, date: shortDate, category: categoryLabel }
  const line = (c: Change) => {
    const e = c.after ?? c.before
    if (!e) return null
    const what = e.kind === 'payment' ? `${nameOf(e.paidBy)}'s payment to ${nameOf(Object.keys(e.splits)[0])}` : e.description
    const verb = c.action === 'add' ? 'added' : c.action === 'change' ? 'changed' : 'deleted'
    const details = c.action === 'change' && c.before && c.after ? whatChanged(c.before, c.after, show).join(', ') : money(e.amount)
    // Offer to bring back what is still gone, on the latest deletion only.
    const gone = c.action === 'delete' && !live.some((x) => x.id === c.entryId) && changes?.find((x) => x.entryId === c.entryId) === c
    return (
      <li key={c.id} className="row">
        <span className={`change-mark ${c.action}`} aria-hidden>
          {c.action === 'add' ? <Plus size={16} /> : c.action === 'change' ? <Pencil size={15} /> : <Trash2 size={15} />}
        </span>
        <span className="row-main">
          <span>
            {nameOf(c.by)} {verb} {entryId ? 'this' : what}
          </span>
          <small>
            {details}, {new Date(c.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          </small>
        </span>
        {gone && (
          <button className="btn small ghost" onClick={() => onRestore(c.before!)}>
            Restore
          </button>
        )}
      </li>
    )
  }
  return (
    <section className={entryId ? 'history' : 'card history'}>
      <div className="section-head">
        {entryId ? <h3 className="list-head">History</h3> : <h2>History</h2>}
        <button className="btn small ghost" aria-expanded={open} onClick={toggle}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {!open && !entryId && <p className="muted hint">See who added, edited or deleted expenses, and bring back deleted ones.</p>}
      {open && changes === undefined && <p className="muted">Loading…</p>}
      {open && changes === null && <p className="muted">The history could not be loaded. Try again when you are online.</p>}
      {open && changes?.length === 0 && <p className="muted">Nothing recorded yet. Changes made from now on show up here for 90 days.</p>}
      {open && !!changes?.length && (
        <>
          <ul className="list plain">{(all ? changes : changes.slice(0, 10)).map(line)}</ul>
          {changes.length > 10 && !all && (
            <button className="link small-link" onClick={() => setAll(true)}>
              Show all {changes.length}
            </button>
          )}
        </>
      )}
    </section>
  )
}

/** Folds a friend who is in the list twice into their other entry. It cannot be undone, so it asks for a hold. */
function MergeForm({ person, people, onMerge, onClose }: { person: Person; people: Person[]; onMerge: (into: string) => void; onClose: () => void }) {
  const [into, setInto] = useState<Person | null>(null)
  if (!person) return null
  return (
    <Sheet title={into ? 'Combine these two?' : `Who else is ${person.name}?`} onClose={onClose}>
      {into ? (
        <>
          <p>
            Every expense and payment of <b>{person.name}</b> moves to <b>{into.name}</b>, in all your groups and for everyone in them. {person.name} then
            leaves your list. This cannot be undone.
          </p>
          <div className="actions">
            <button className="btn ghost" onClick={() => setInto(null)}>
              Back
            </button>
            <HoldButton onConfirm={() => onMerge(into.id)}>Hold to combine</HoldButton>
          </div>
        </>
      ) : (
        <>
          <p className="muted hint">Pick the other entry for the same person.</p>
          <ul className="list plain">
            {mergeTargets(people, person).map((p) => (
              <li key={p.id}>
                <button className="row row-btn" onClick={() => setInto(p)}>
                  <Avatar name={p.name} />
                  <span className="row-main">
                    {p.name}
                    <small>{p.linked ? 'On Splitfriend' : 'Added by name'}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  )
}

/** Find a friend, a group or an expense from anywhere in the app. */
function Search({
  state,
  moneyIn,
  nameOf,
  groupLabel,
  onClose,
  onFriend,
  onGroup,
  onEntry,
}: ViewCtx & { onClose: () => void; onFriend: (id: string) => void; onGroup: (id: string) => void; onEntry: (e: Entry) => void }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const friends = q ? state.people.filter((p) => p.id !== ME && p.name.toLowerCase().includes(q)) : []
  const groups = q ? state.groups.filter((g) => !g.direct && g.name.toLowerCase().includes(q)) : []
  const entries = q
    ? [...state.entries]
        .filter((e) => [e.description, e.note ?? '', categoryLabel(e.category), ...(e.items ?? []).map((i) => i.name)].join(' ').toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 25)
    : []
  const nothing = q && friends.length + groups.length + entries.length === 0
  return (
    <Sheet title="Search" onClose={onClose}>
      <input className="search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Friends, groups, expenses" aria-label="Search everything" autoFocus />
      {!q && <p className="muted hint center">Type a name, a place or what you bought.</p>}
      {nothing && <Empty text={`Nothing matches “${query}”.`} />}
      {friends.length > 0 && (
        <>
          <h3 className="list-head">Friends</h3>
          <ul className="list plain">
            {friends.map((p) => (
              <li key={p.id}>
                <button className="row row-btn" onClick={() => onFriend(p.id)}>
                  <Avatar name={p.name} />
                  <span className="row-main">{p.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {groups.length > 0 && (
        <>
          <h3 className="list-head">Groups</h3>
          <ul className="list plain">
            {groups.map((g) => (
              <li key={g.id}>
                <button className="row row-btn" onClick={() => onGroup(g.id)}>
                  <span className="group-emoji">
                      <Glyph of={g.emoji} />
                    </span>
                  <span className="row-main">
                    {g.name}
                    <small>{g.memberIds.length} members</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {entries.length > 0 && (
        <>
          <h3 className="list-head">Expenses and payments</h3>
          <ul className="list plain">
            {entries.map((e) => {
              const group = state.groups.find((g) => g.id === e.groupId)
              return (
                <li key={e.id}>
                  <button className="row row-btn" onClick={() => onEntry(e)}>
                    <span className="group-emoji">
                      <EntryGlyph entry={e} />
                    </span>
                    <span className="row-main">
                      {e.kind === 'payment' ? `${nameOf(e.paidBy)} paid ${nameOf(Object.keys(e.splits)[0])}` : e.description}
                      <small>
                        {shortDate(e.date)}
                        {group ? `, ${group.direct ? 'with' : 'in'} ${groupLabel(group)}` : ''}
                      </small>
                    </span>
                    <b>{moneyIn(e.groupId)(e.amount)}</b>
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Sheet>
  )
}

type Range = 'month' | 'last' | 'year' | 'all'

/** My spending over a chosen period: totals, where it went and with whom, plus a spreadsheet export. */
function Report({ state, money, nameOf, groupLabel, currencyIn, onClose, onExport }: ViewCtx & { onClose: () => void; onExport: (name: string, csv: string) => void }) {
  const [range, setRange] = useState<Range>('month')
  const now = today()
  const lastMonth = (() => {
    const d = dateOf(`${now.slice(0, 7)}-01`)
    d.setMonth(d.getMonth() - 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })()
  const inRange = (date: string) =>
    range === 'all' ? true : range === 'year' ? date.slice(0, 4) === now.slice(0, 4) : date.slice(0, 7) === (range === 'month' ? now.slice(0, 7) : lastMonth)
  const mine = state.entries
    .filter((e) => currencyIn(e.groupId) === state.currency)
    .filter((e) => e.kind === 'expense' && inRange(e.date) && ((e.splits[ME] ?? 0) > 0 || (paidShares(e)[ME] ?? 0) > 0))
    .sort((a, b) => b.date.localeCompare(a.date))
  const mixed = state.groups.some((g) => currencyIn(g.id) !== state.currency)
  const share = mine.reduce((s, e) => s + (e.splits[ME] ?? 0), 0)
  const paid = mine.reduce((s, e) => s + (paidShares(e)[ME] ?? 0), 0)
  const tally = (key: (e: Entry) => string) => {
    const map = new Map<string, number>()
    for (const e of mine) if (e.splits[ME]) map.set(key(e), (map.get(key(e)) ?? 0) + e.splits[ME])
    return [...map].sort((a, b) => b[1] - a[1])
  }
  const byCategory = tally((e) => e.category ?? '🧾')
  const byGroup = tally((e) => e.groupId)
  const labelOfGroup = (id: string) => {
    const g = state.groups.find((x) => x.id === id)
    return g ? groupLabel(g) : 'Deleted group'
  }
  const csv = () =>
    [
      ['Date', 'Description', 'Group', 'Category', 'Total', 'Paid by', 'I paid', 'My share'],
      ...mine.map((e) => [
        e.date,
        e.description,
        labelOfGroup(e.groupId),
        categoryLabel(e.category),
        (e.amount / 100).toFixed(2),
        Object.keys(paidShares(e)).map(nameOf).join(' + '),
        ((paidShares(e)[ME] ?? 0) / 100).toFixed(2),
        ((e.splits[ME] ?? 0) / 100).toFixed(2),
      ]),
    ]
      .map((r) => r.map(csvCell).join(','))
      .join('\n')

  return (
    <Sheet title="Spending report" onClose={onClose}>
      <Filters
        value={range}
        onChange={setRange}
        options={[
          ['month', 'This month'],
          ['last', 'Last month'],
          ['year', 'This year'],
          ['all', 'All time'],
        ]}
      />
      {mixed && <p className="muted hint">Expenses in {state.currency} only. Change your currency in Account to see another.</p>}
      {mine.length === 0 ? (
        <Empty text="No expenses in this period." />
      ) : (
        <>
          <section className="stats report-stats">
            <div>
              <span>Your share</span>
              <b>{money(share)}</b>
            </div>
            <div>
              <span>You paid</span>
              <b>{money(paid)}</b>
            </div>
            <div>
              <span>Expenses</span>
              <b>{mine.length}</b>
            </div>
          </section>
          <h3 className="list-head">By category</h3>
          {byCategory.map(([emoji, cents]) => (
            <div key={emoji} className="bar-row">
              <span>
                <Glyph of={emoji} size={16} /> {categoryLabel(emoji)}
              </span>
              <b>{money(cents)}</b>
              <div className="bar">
                <i style={{ width: `${(cents / byCategory[0][1]) * 100}%` }} />
              </div>
            </div>
          ))}
          <h3 className="list-head">By group or friend</h3>
          {byGroup.map(([id, cents]) => (
            <div key={id} className="bar-row">
              <span>
                <Glyph of={state.groups.find((g) => g.id === id)?.emoji} size={16} /> {labelOfGroup(id)}
              </span>
              <b>{money(cents)}</b>
              <div className="bar">
                <i style={{ width: `${(cents / byGroup[0][1]) * 100}%` }} />
              </div>
            </div>
          ))}
          <div className="actions">
            <button className="btn ghost" onClick={() => onExport(`splitfriend-report-${range}-${now}.csv`, csv())}>
              Export as spreadsheet (CSV)
            </button>
          </div>
        </>
      )}
    </Sheet>
  )
}

import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import {
  balancesWith,
  computeSplit,
  groupTransfers,
  netBalances,
  parseCents,
  type Entry,
  type SplitType,
  type Transfer,
} from './lib/money'
import { CURRENCIES, ME, emptyState, makeFormatter, today, uid, useAppState, type AppState, type Group } from './store'

type Tab = 'home' | 'groups' | 'activity' | 'settings'
type Modal =
  | { type: 'expense'; groupId: string; entry?: Entry }
  | { type: 'settle'; groupId: string; transfer?: Transfer }
  | { type: 'group'; group?: Group }
  | null

const CATEGORIES = ['🧾', '🛒', '🍽️', '🚗', '🏠', '💡', '🛏️', '🎬', '✈️', '🎁']
const GROUP_EMOJIS = ['👥', '🏠', '🏕️', '✈️', '🍽️', '🎉', '💼', '❤️']

export default function App() {
  const [state, setState] = useAppState()
  const [tab, setTab] = useState<Tab>('home')
  const [openGroupId, setOpenGroupId] = useState<string | null>(null)
  const [modal, setModal] = useState<Modal>(null)

  const money = useMemo(() => makeFormatter(state.currency), [state.currency])
  const nameOf = (id: string) => state.people.find((p) => p.id === id)?.name ?? 'Someone'
  const openGroup = state.groups.find((g) => g.id === openGroupId) ?? null

  const saveEntry = (entry: Entry) =>
    setState((s) => ({
      ...s,
      entries: s.entries.some((e) => e.id === entry.id)
        ? s.entries.map((e) => (e.id === entry.id ? entry : e))
        : [...s.entries, entry],
    }))
  const deleteEntry = (id: string) => setState((s) => ({ ...s, entries: s.entries.filter((e) => e.id !== id) }))

  const go = (t: Tab) => {
    setTab(t)
    setOpenGroupId(null)
  }

  const ctx = { state, money, nameOf }

  return (
    <div className="app">
      <header className="topbar">
        {openGroup ? (
          <button className="icon-btn" onClick={() => setOpenGroupId(null)} aria-label="Back">
            ←
          </button>
        ) : (
          <span className="logo" aria-hidden>
            ½
          </span>
        )}
        <h1>{openGroup ? `${openGroup.emoji} ${openGroup.name}` : 'Splitfriend'}</h1>
        {openGroup && (
          <button className="icon-btn" onClick={() => setModal({ type: 'group', group: openGroup })} aria-label="Edit group">
            ✎
          </button>
        )}
      </header>

      <main>
        {openGroup ? (
          <GroupView
            {...ctx}
            group={openGroup}
            onAddExpense={() => setModal({ type: 'expense', groupId: openGroup.id })}
            onEdit={(entry) => {
              if (entry.kind === 'expense') setModal({ type: 'expense', groupId: openGroup.id, entry })
              else if (confirm('Delete this payment?')) deleteEntry(entry.id)
            }}
            onSettle={(transfer) => setModal({ type: 'settle', groupId: openGroup.id, transfer })}
          />
        ) : tab === 'home' ? (
          <Home {...ctx} onOpenGroups={() => go('groups')} />
        ) : tab === 'groups' ? (
          <Groups {...ctx} onOpen={setOpenGroupId} onNew={() => setModal({ type: 'group' })} />
        ) : tab === 'activity' ? (
          <Activity {...ctx} onOpen={setOpenGroupId} />
        ) : (
          <Settings state={state} setState={setState} />
        )}
      </main>

      {!openGroup && (
        <nav className="tabs">
          {(
            [
              ['home', '◐', 'Balances'],
              ['groups', '▦', 'Groups'],
              ['activity', '≡', 'Activity'],
              ['settings', '⚙', 'Settings'],
            ] as const
          ).map(([id, icon, label]) => (
            <button key={id} className={tab === id ? 'active' : ''} onClick={() => go(id)}>
              <span aria-hidden>{icon}</span>
              {label}
            </button>
          ))}
        </nav>
      )}

      {modal?.type === 'expense' && (
        <ExpenseForm
          {...ctx}
          group={state.groups.find((g) => g.id === modal.groupId)!}
          entry={modal.entry}
          onSave={(e) => {
            saveEntry(e)
            setModal(null)
          }}
          onDelete={(id) => {
            deleteEntry(id)
            setModal(null)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'settle' && (
        <SettleForm
          {...ctx}
          group={state.groups.find((g) => g.id === modal.groupId)!}
          transfer={modal.transfer}
          onSave={(e) => {
            saveEntry(e)
            setModal(null)
          }}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'group' && (
        <GroupForm
          state={state}
          group={modal.group}
          onSave={(group, people) => {
            setState((s) => ({
              ...s,
              people,
              groups: s.groups.some((g) => g.id === group.id)
                ? s.groups.map((g) => (g.id === group.id ? group : g))
                : [...s.groups, group],
            }))
            setModal(null)
            setOpenGroupId(group.id)
          }}
          onDelete={(id) => {
            setState((s) => ({
              ...s,
              groups: s.groups.filter((g) => g.id !== id),
              entries: s.entries.filter((e) => e.groupId !== id),
            }))
            setModal(null)
            setOpenGroupId(null)
          }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  )
}

interface Ctx {
  state: AppState
  money: (cents: number) => string
  nameOf: (id: string) => string
}

function Amount({ cents, money }: { cents: number; money: Ctx['money'] }) {
  if (cents === 0) return <span className="muted">settled up</span>
  return (
    <span className={cents > 0 ? 'pos' : 'neg'}>
      {cents > 0 ? 'owes you ' : 'you owe '}
      <b>{money(Math.abs(cents))}</b>
    </span>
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

function Home({ state, money, nameOf, onOpenGroups }: Ctx & { onOpenGroups: () => void }) {
  const balances = balancesWith(
    state.entries,
    state.groups.map((g) => g.id),
    ME,
  )
  const rows = Object.entries(balances).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  const owed = rows.reduce((s, [, v]) => s + Math.max(v, 0), 0)
  const owe = rows.reduce((s, [, v]) => s + Math.max(-v, 0), 0)
  const total = owed - owe

  return (
    <>
      <section className="hero">
        <p className="hero-label">Overall</p>
        <p className="hero-total">
          {total === 0 ? 'You are all settled up' : total > 0 ? `You are owed ${money(total)}` : `You owe ${money(-total)}`}
        </p>
        <div className="hero-split">
          <div>
            <span>You are owed</span>
            <b>{money(owed)}</b>
          </div>
          <div>
            <span>You owe</span>
            <b>{money(owe)}</b>
          </div>
        </div>
      </section>

      <h2>Friends</h2>
      {rows.length === 0 ? (
        <Empty text="No open balances. Add an expense in a group to get started.">
          <button className="btn" onClick={onOpenGroups}>
            Go to groups
          </button>
        </Empty>
      ) : (
        <ul className="list">
          {rows.map(([id, cents]) => (
            <li key={id} className="row">
              <Avatar name={nameOf(id)} />
              <span className="row-main">{nameOf(id)}</span>
              <Amount cents={cents} money={money} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function Groups({ state, money, onOpen, onNew }: Ctx & { onOpen: (id: string) => void; onNew: () => void }) {
  return (
    <>
      <div className="section-head">
        <h2>Your groups</h2>
        <button className="btn small" onClick={onNew}>
          + New group
        </button>
      </div>
      {state.groups.length === 0 ? (
        <Empty text="Create a group for a trip, a flat or a night out." />
      ) : (
        <ul className="list">
          {state.groups.map((g) => {
            const mine = balancesWith(state.entries, [g.id], ME)
            const net = Object.values(mine).reduce((a, b) => a + b, 0)
            return (
              <li key={g.id}>
                <button className="row row-btn" onClick={() => onOpen(g.id)}>
                  <span className="group-emoji">{g.emoji}</span>
                  <span className="row-main">
                    {g.name}
                    <small>{g.memberIds.length} members</small>
                  </span>
                  {net === 0 ? (
                    <span className="muted">settled up</span>
                  ) : (
                    <span className={net > 0 ? 'pos' : 'neg'}>
                      {net > 0 ? 'you are owed ' : 'you owe '}
                      <b>{money(Math.abs(net))}</b>
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

function EntryRow({ entry, money, nameOf, onClick, groupName }: Ctx & { entry: Entry; onClick?: () => void; groupName?: string }) {
  const isPayment = entry.kind === 'payment'
  const receiver = Object.keys(entry.splits)[0]
  const myShare = entry.splits[ME] ?? 0
  const effect = isPayment ? 0 : entry.paidBy === ME ? entry.amount - myShare : -myShare
  const body = (
    <>
      <span className="group-emoji">{isPayment ? '💸' : (entry.category ?? '🧾')}</span>
      <span className="row-main">
        {isPayment ? `${nameOf(entry.paidBy)} paid ${nameOf(receiver)}` : entry.description}
        <small>
          {isPayment ? 'Payment' : `${nameOf(entry.paidBy)} paid ${money(entry.amount)}`} · {entry.date}
          {groupName ? ` · ${groupName}` : ''}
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
    </>
  )
  return <li>{onClick ? <button className="row row-btn" onClick={onClick}>{body}</button> : <div className="row">{body}</div>}</li>
}

function GroupView({
  state,
  money,
  nameOf,
  group,
  onAddExpense,
  onEdit,
  onSettle,
}: Ctx & { group: Group; onAddExpense: () => void; onEdit: (e: Entry) => void; onSettle: (t?: Transfer) => void }) {
  const entries = state.entries.filter((e) => e.groupId === group.id)
  const transfers = groupTransfers(state.entries, group.id)
  const net = netBalances(entries)
  const spent = entries.filter((e) => e.kind === 'expense').reduce((s, e) => s + e.amount, 0)
  const sorted = [...entries].reverse().sort((a, b) => b.date.localeCompare(a.date))

  return (
    <>
      <section className="card">
        <div className="section-head">
          <h2>Who owes whom</h2>
          <span className="muted">Total spent {money(spent)}</span>
        </div>
        {transfers.length === 0 ? (
          <p className="muted">Everyone is settled up 🎉</p>
        ) : (
          <ul className="list plain">
            {transfers.map((t) => (
              <li key={t.from + t.to} className="row">
                <Avatar name={nameOf(t.from)} />
                <span className="row-main">
                  <span>
                    <b>{nameOf(t.from)}</b> {t.from === ME ? 'owe' : 'owes'} <b>{nameOf(t.to)}</b>
                  </span>
                  <small className={t.to === ME ? 'pos' : t.from === ME ? 'neg' : ''}>{money(t.amount)}</small>
                </span>
                <button className="btn small ghost" onClick={() => onSettle(t)}>
                  Settle
                </button>
              </li>
            ))}
          </ul>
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

      <div className="actions">
        <button className="btn" onClick={onAddExpense}>
          + Add expense
        </button>
        <button className="btn ghost" onClick={() => onSettle()} disabled={group.memberIds.length < 2}>
          Settle up
        </button>
      </div>

      <h2>Expenses</h2>
      {sorted.length === 0 ? (
        <Empty text="No expenses yet. Add the first one." />
      ) : (
        <ul className="list">
          {sorted.map((e) => (
            <EntryRow key={e.id} entry={e} state={state} money={money} nameOf={nameOf} onClick={() => onEdit(e)} />
          ))}
        </ul>
      )}
    </>
  )
}

function Activity({ state, money, nameOf, onOpen }: Ctx & { onOpen: (id: string) => void }) {
  const sorted = [...state.entries].reverse().sort((a, b) => b.date.localeCompare(a.date))
  return (
    <>
      <h2>Recent activity</h2>
      {sorted.length === 0 ? (
        <Empty text="Nothing here yet." />
      ) : (
        <ul className="list">
          {sorted.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              state={state}
              money={money}
              nameOf={nameOf}
              groupName={state.groups.find((g) => g.id === e.groupId)?.name}
              onClick={() => onOpen(e.groupId)}
            />
          ))}
        </ul>
      )}
    </>
  )
}

function Settings({ state, setState }: { state: AppState; setState: (f: (s: AppState) => AppState) => void }) {
  return (
    <>
      <h2>Settings</h2>
      <section className="card">
        <label className="field">
          Your name
          <input
            value={state.people.find((p) => p.id === ME)?.name ?? ''}
            onChange={(e) =>
              setState((s) => ({
                ...s,
                people: s.people.map((p) => (p.id === ME ? { ...p, name: e.target.value || 'You' } : p)),
              }))
            }
          />
        </label>
        <label className="field">
          Currency
          <select value={state.currency} onChange={(e) => setState((s) => ({ ...s, currency: e.target.value }))}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </section>
      <section className="card">
        <p className="muted">Everything is stored only in this browser. Clearing removes all groups and expenses.</p>
        <button
          className="btn danger"
          onClick={() => confirm('Delete all groups, people and expenses?') && setState((s) => emptyState(s.currency))}
        >
          Clear all data
        </button>
      </section>
    </>
  )
}

function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p>{text}</p>
      {children}
    </div>
  )
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="section-head">
          <h2>{title}</h2>
          <button className="icon-btn dark" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

const SPLIT_LABELS: Record<SplitType, string> = { equal: 'Equally', exact: 'Exact amounts', percent: 'Percentages', shares: 'Shares' }

function ExpenseForm({
  money,
  nameOf,
  group,
  entry,
  onSave,
  onDelete,
  onClose,
}: Ctx & { group: Group; entry?: Entry; onSave: (e: Entry) => void; onDelete: (id: string) => void; onClose: () => void }) {
  const [description, setDescription] = useState(entry?.description ?? '')
  const [amount, setAmount] = useState(entry ? (entry.amount / 100).toFixed(2) : '')
  const [category, setCategory] = useState(entry?.category ?? CATEGORIES[0])
  const [date, setDate] = useState(entry?.date ?? today())
  const [paidBy, setPaidBy] = useState(entry?.paidBy ?? ME)
  const [splitType, setSplitType] = useState<SplitType>(entry?.splitType ?? 'equal')
  const [included, setIncluded] = useState<string[]>(entry ? Object.keys(entry.splits) : group.memberIds)
  const [inputs, setInputs] = useState<Record<string, string>>(entry?.inputs ?? {})
  const [error, setError] = useState('')

  const total = parseCents(amount)
  const participants = group.memberIds.filter((id) => included.includes(id))
  const preview = total && total > 0 ? computeSplit(splitType, total, participants, inputs) : null

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    if (!description.trim()) return setError('Add a description.')
    if (!total || total <= 0) return setError('Enter an amount greater than zero.')
    const result = computeSplit(splitType, total, participants, inputs)
    if (!result.ok) return setError(result.error)
    onSave({
      id: entry?.id ?? uid(),
      groupId: group.id,
      kind: 'expense',
      description: description.trim(),
      amount: total,
      paidBy,
      splits: result.splits,
      date,
      category,
      splitType,
      inputs,
    })
  }

  return (
    <Sheet title={entry ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="emoji-row">
          {CATEGORIES.map((c) => (
            <button type="button" key={c} className={c === category ? 'active' : ''} onClick={() => setCategory(c)}>
              {c}
            </button>
          ))}
        </div>
        <label className="field">
          Description
          <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Dinner, taxi, rent…" autoFocus />
        </label>
        <div className="grid2">
          <label className="field">
            Amount
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" />
          </label>
          <label className="field">
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <div className="grid2">
          <label className="field">
            Paid by
            <select value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
              {group.memberIds.map((id) => (
                <option key={id} value={id}>
                  {nameOf(id)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Split
            <select value={splitType} onChange={(e) => setSplitType(e.target.value as SplitType)}>
              {(Object.keys(SPLIT_LABELS) as SplitType[]).map((t) => (
                <option key={t} value={t}>
                  {SPLIT_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <ul className="list plain split-list">
          {group.memberIds.map((id) => {
            const on = included.includes(id)
            return (
              <li key={id} className="row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => setIncluded((cur) => (on ? cur.filter((x) => x !== id) : [...cur, id]))}
                  />
                  {nameOf(id)}
                </label>
                {on && splitType !== 'equal' && (
                  <input
                    className="split-input"
                    inputMode="decimal"
                    aria-label={`${SPLIT_LABELS[splitType]} for ${nameOf(id)}`}
                    placeholder={splitType === 'exact' ? '0.00' : splitType === 'percent' ? '%' : 'shares'}
                    value={inputs[id] ?? ''}
                    onChange={(e) => setInputs((cur) => ({ ...cur, [id]: e.target.value }))}
                  />
                )}
                <span className="muted share">{on && preview?.ok ? money(preview.splits[id]) : on ? '—' : ''}</span>
              </li>
            )
          })}
        </ul>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="btn" type="submit">
            Save
          </button>
          {entry && (
            <button className="btn danger" type="button" onClick={() => confirm('Delete this expense?') && onDelete(entry.id)}>
              Delete
            </button>
          )}
        </div>
      </form>
    </Sheet>
  )
}

function SettleForm({
  nameOf,
  group,
  transfer,
  onSave,
  onClose,
}: Ctx & { group: Group; transfer?: Transfer; onSave: (e: Entry) => void; onClose: () => void }) {
  const [from, setFrom] = useState(transfer?.from ?? ME)
  const [to, setTo] = useState(transfer?.to ?? group.memberIds.find((id) => id !== ME) ?? ME)
  const [amount, setAmount] = useState(transfer ? (transfer.amount / 100).toFixed(2) : '')
  const [error, setError] = useState('')

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    const cents = parseCents(amount)
    if (from === to) return setError('Pick two different people.')
    if (!cents || cents <= 0) return setError('Enter an amount greater than zero.')
    onSave({
      id: uid(),
      groupId: group.id,
      kind: 'payment',
      description: 'Payment',
      amount: cents,
      paidBy: from,
      splits: { [to]: cents },
      date: today(),
    })
  }
  const options = group.memberIds.map((id) => (
    <option key={id} value={id}>
      {nameOf(id)}
    </option>
  ))

  return (
    <Sheet title="Settle up" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="grid2">
          <label className="field">
            Who paid
            <select value={from} onChange={(e) => setFrom(e.target.value)}>
              {options}
            </select>
          </label>
          <label className="field">
            Who received
            <select value={to} onChange={(e) => setTo(e.target.value)}>
              {options}
            </select>
          </label>
        </div>
        <label className="field">
          Amount
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" autoFocus />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="btn" type="submit">
            Record payment
          </button>
        </div>
      </form>
    </Sheet>
  )
}

function GroupForm({
  state,
  group,
  onSave,
  onDelete,
  onClose,
}: {
  state: AppState
  group?: Group
  onSave: (g: Group, people: AppState['people']) => void
  onDelete: (id: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState(group?.name ?? '')
  const [emoji, setEmoji] = useState(group?.emoji ?? GROUP_EMOJIS[0])
  const [people, setPeople] = useState(state.people)
  const [memberIds, setMemberIds] = useState<string[]>(group?.memberIds ?? [ME])
  const [newName, setNewName] = useState('')
  const [error, setError] = useState('')

  // People who already appear in this group's expenses cannot be removed from it.
  const locked = new Set<string>([ME])
  if (group)
    for (const e of state.entries.filter((e) => e.groupId === group.id)) {
      locked.add(e.paidBy)
      Object.keys(e.splits).forEach((id) => locked.add(id))
    }

  const addPerson = () => {
    const n = newName.trim()
    if (!n) return
    const existing = people.find((p) => p.name.toLowerCase() === n.toLowerCase())
    const person = existing ?? { id: uid(), name: n }
    if (!existing) setPeople((cur) => [...cur, person])
    setMemberIds((cur) => (cur.includes(person.id) ? cur : [...cur, person.id]))
    setNewName('')
  }

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    if (!name.trim()) return setError('Give the group a name.')
    if (memberIds.length < 2) return setError('Add at least one other person.')
    onSave({ id: group?.id ?? uid(), name: name.trim(), emoji, memberIds }, people)
  }

  return (
    <Sheet title={group ? 'Edit group' : 'New group'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="emoji-row">
          {GROUP_EMOJIS.map((c) => (
            <button type="button" key={c} className={c === emoji ? 'active' : ''} onClick={() => setEmoji(c)}>
              {c}
            </button>
          ))}
        </div>
        <label className="field">
          Group name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Trip to Lisbon" autoFocus />
        </label>

        <p className="field-label">Members</p>
        <ul className="list plain split-list">
          {people.map((p) => {
            const on = memberIds.includes(p.id)
            return (
              <li key={p.id} className="row">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={locked.has(p.id)}
                    onChange={() => setMemberIds((cur) => (on ? cur.filter((x) => x !== p.id) : [...cur, p.id]))}
                  />
                  {p.name}
                </label>
              </li>
            )
          })}
        </ul>
        <div className="add-person">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addPerson()
              }
            }}
            placeholder="Add a person by name"
            aria-label="New person name"
          />
          <button type="button" className="btn small ghost" onClick={addPerson}>
            Add
          </button>
        </div>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <button className="btn" type="submit">
            Save group
          </button>
          {group && (
            <button
              className="btn danger"
              type="button"
              onClick={() => confirm(`Delete "${group.name}" and all its expenses?`) && onDelete(group.id)}
            >
              Delete
            </button>
          )}
        </div>
      </form>
    </Sheet>
  )
}

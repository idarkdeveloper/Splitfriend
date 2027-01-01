import { useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react'
import { computeSplit, evalAmount, itemSplit, netBalances, parseCents, scaleSplit, type Entry, type Repeat, type SplitType, type Transfer } from './lib/money'
import { IconClose, IconEmpty } from './icons'
import { findDuplicate } from './lib/history'
import { guessCategory, suggestions } from './lib/suggest'
import type { DefaultSplit } from './lib/sync'
import { HoldButton, reducedMotion } from './motion'
import { copyText } from './platform'
import { Glyph, glyphName } from './glyphs'
import { CATEGORIES, categoryLabel, CURRENCIES, GROUP_EMOJIS, ME, makeFormatter, today, uid, type AppState, type Group } from './store'

export interface Ctx {
  state: AppState
  money: (cents: number) => string
  nameOf: (id: string) => string
}

export function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <IconEmpty />
      </span>
      <p>{text}</p>
      {children}
    </div>
  )
}

/** What had focus before the first panel opened, so it can be given back when the last one closes. */
let opener: HTMLElement | null = null

export function Sheet({
  title,
  onClose,
  guard,
  children,
}: {
  title: string
  onClose: () => void
  /** Ask before closing once something has been typed or changed. */
  guard?: boolean
  children: ReactNode
}) {
  const [closing, setClosing] = useState(false)
  useState(() => {
    const el = document.activeElement
    // One panel replacing another (details, then edit) keeps the original opener.
    if (el instanceof HTMLElement && !el.closest('.sheet')) opener = el
  })
  const sheet = useRef<HTMLDivElement>(null)
  const dragFrom = useRef<number | null>(null)

  // Let the sheet slide away before it is removed.
  const changed = useRef(false)
  const [asking, setAsking] = useState(false)
  const close = (sure = false) => {
    if (closing) return
    if (guard && changed.current && !sure) {
      if (sheet.current) sheet.current.style.transform = ''
      return setAsking(true)
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return onClose()
    setClosing(true)
    setTimeout(onClose, 190)
  }

  // Keyboard and screen reader users stay inside the panel, can leave it with Escape, and land back where they were.
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const panel = sheet.current
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (!panel) return
      const question = panel.querySelector<HTMLElement>('.discard')
      if (e.key === 'Escape') return question ? setAsking(false) : closeRef.current()
      if (e.key !== 'Tab') return
      const stops = [...(question ?? panel).querySelectorAll<HTMLElement>('button, a[href], input, select, textarea')].filter(
        (el) => !el.hasAttribute('disabled') && el.offsetParent !== null,
      )
      if (!stops.length) return
      const at = document.activeElement
      const inside = panel.contains(at) && at !== panel
      if (e.shiftKey ? !inside || at === stops[0] : !inside || at === stops[stops.length - 1]) {
        e.preventDefault()
        stops[e.shiftKey ? stops.length - 1 : 0].focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (document.querySelector('.sheet')) return
      const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>('main')
      opener = null
      back?.focus({ preventScroll: true })
    }
  }, [])

  // Pull the grabber down to dismiss, like a native bottom sheet.
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    dragFrom.current = e.clientY
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragFrom.current === null || !sheet.current) return
    sheet.current.style.transition = 'none'
    sheet.current.style.transform = `translateY(${Math.max(0, e.clientY - dragFrom.current)}px)`
  }
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (dragFrom.current === null || !sheet.current) return
    const pulled = e.clientY - dragFrom.current
    dragFrom.current = null
    sheet.current.style.transition = ''
    if (pulled > 110) close()
    else sheet.current.style.transform = ''
  }

  return (
    <div className={closing ? 'overlay closing' : 'overlay'} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={sheet} className="sheet" tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
        <div className="grabber-zone" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} aria-hidden>
          <div className="grabber" />
        </div>
        <div className="section-head">
          <h2>{title}</h2>
          <button className="icon-btn dark" onClick={() => close()} aria-label="Close">
            <IconClose />
          </button>
        </div>
        <div onChange={() => (changed.current = true)}>{children}</div>
        {asking && (
          <div className="discard" role="alertdialog" aria-label="Discard changes?">
            <p>
              <b>Discard what you entered?</b>
              <small>It has not been saved.</small>
            </p>
            <div className="actions">
              <button type="button" className="btn" autoFocus onClick={() => setAsking(false)}>
                Keep editing
              </button>
              <button type="button" className="btn danger" onClick={() => close(true)}>
                Discard
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Form errors that point at the field to fix: it is scrolled into view, focused and marked,
 * and the message clears as soon as anything in the form is changed.
 */
function useFormError() {
  const form = useRef<HTMLFormElement>(null)
  const [error, setError] = useState('')
  const [bad, setBad] = useState('')
  const fail = (field: string, message: string) => {
    setBad(field)
    setError(message)
    const el = form.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  const clear = () => {
    setBad('')
    setError('')
  }
  /** Props for the input a `fail(name, …)` refers to. */
  const field = (name: string) => ({ 'data-field': name, 'aria-invalid': bad === name || undefined, 'aria-describedby': bad === name ? 'form-error' : undefined })
  return { form, error, fail, clear, field }
}

/** The save button and any error, kept in reach at the bottom of a long form. */
function FormFoot({ error, children }: { error: string; children: ReactNode }) {
  return (
    <div className="form-foot">
      {error && (
        <p className="error" role="alert" id="form-error">
          {error}
        </p>
      )}
      <div className="actions">{children}</div>
    </div>
  )
}

const MULTI = '__multiple__'

/** Shrink a chosen photo to a phone-friendly JPEG so receipts upload quickly and stay small. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', 0.72))
}

const SPLIT_LABELS: Record<SplitType, string> = { equal: 'Equally', exact: 'Exact amounts', percent: 'Percentages', shares: 'Shares', adjust: 'Equally + extras', items: 'By items' }

export function ExpenseForm({
  state,
  money,
  nameOf,
  group,
  entry,
  copy,
  upload,
  onSave,
  onDelete,
  onClose,
}: Ctx & {
  group: Group
  entry?: Entry
  /** Start a new expense pre-filled from `entry`. */
  copy?: boolean
  /** Stores a receipt photo online; absent when not signed in. */
  upload?: (photo: Blob) => Promise<string>
  /** `usual` is set when this split should become the group's usual one. */
  onSave: (e: Entry, usual?: DefaultSplit) => void; onDelete: (id: string) => void; onClose: () => void }) {
  const [description, setDescription] = useState(entry?.description ?? '')
  const [amount, setAmount] = useState(entry ? ((entry.fx?.amount ?? entry.amount) / 100).toFixed(2) : '')
  const [category, setCategory] = useState(entry?.category ?? CATEGORIES[0].emoji)
  // Until a category is picked by hand, it follows what is typed.
  const [categoryPicked, setCategoryPicked] = useState(!!entry)
  const describe = (text: string, known?: string) => {
    setDescription(text)
    if (!categoryPicked) setCategory(known ?? guessCategory(text, state.entries) ?? CATEGORIES[0].emoji)
  }
  // The group's usual split starts off a new expense, as long as everyone in it is still a member.
  const usual = !entry && group.defaultSplit?.who.every((id) => group.memberIds.includes(id)) ? group.defaultSplit : undefined
  const [keepSplit, setKeepSplit] = useState(false)
  const editing = entry && !copy
  const [allCats, setAllCats] = useState(false)
  const [date, setDate] = useState(editing ? entry.date : today())
  const [paidBy, setPaidBy] = useState(entry?.paidBy ?? ME)
  const [splitType, setSplitType] = useState<SplitType>(entry?.splitType ?? usual?.type ?? 'equal')
  const [included, setIncluded] = useState<string[]>(entry ? Object.keys(entry.splits) : (usual?.who ?? group.memberIds))
  const [inputs, setInputs] = useState<Record<string, string>>(entry?.inputs ?? usual?.inputs ?? {})
  const [note, setNote] = useState(entry?.note ?? '')
  const [repeat, setRepeat] = useState<Repeat | ''>(entry?.repeat ?? '')
  const [multi, setMulti] = useState(!!entry?.payers)
  const [paid, setPaid] = useState<Record<string, string>>(() => {
    // Shown in the currency the expense was entered in.
    const payers = entry?.payers && entry.fx ? scaleSplit(entry.payers, entry.fx.amount) : (entry?.payers ?? {})
    return Object.fromEntries(Object.entries(payers).map(([id, cents]) => [id, (cents / 100).toFixed(2)]))
  })
  const [items, setItems] = useState<{ name: string; amount: string; who: string[] }[]>(
    () => entry?.items?.map((i) => ({ name: i.name, amount: (i.cents / 100).toFixed(2), who: i.who })) ?? [],
  )
  const home = state.currency
  const [fxOn, setFxOn] = useState(!!entry?.fx)
  const [fxCur, setFxCur] = useState(entry?.fx?.currency ?? CURRENCIES.find((c) => c !== home) ?? 'USD')
  const [rate, setRate] = useState(entry?.fx ? String(entry.fx.rate) : '')
  const [rateTyped, setRateTyped] = useState(!!entry?.fx)
  // Look up today's rate unless the user has typed their own.
  useEffect(() => {
    if (!fxOn || rateTyped) return
    let live = true
    setRate('')
    fetch(`https://open.er-api.com/v6/latest/${fxCur}`)
      .then((r) => r.json())
      .then((d: { rates?: Record<string, number> }) => {
        const found = d.rates?.[home]
        if (live && found) setRate(String(+found.toPrecision(6)))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [fxOn, fxCur, home, rateTyped])
  const [receipt, setReceipt] = useState(editing ? entry.receipt : undefined)
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const { form, error, fail, clear, field } = useFormError()

  const pickPhoto = async (file?: File) => {
    if (!file) return
    try {
      const blob = await shrinkPhoto(file)
      setPhoto({ blob, url: URL.createObjectURL(blob) })
      clear()
    } catch {
      fail('photo', 'That photo could not be read. Try another one.')
    }
  }

  const byItems = splitType === 'items'
  const pricedItems = items.map((i) => ({ name: i.name.trim(), cents: parseCents(i.amount) ?? 0, who: i.who })).filter((i) => i.cents > 0)
  const itemsSum = pricedItems.reduce((a, i) => a + i.cents, 0)
  // With items and no total typed, the total is simply what the items add up to.
  const total = byItems && !amount.trim() ? itemsSum || null : evalAmount(amount)
  const show = fxOn ? makeFormatter(fxCur) : money
  const rateNum = Number(rate)
  const homeTotal = fxOn && total && rateNum > 0 ? Math.round(total * rateNum) : null
  const isSum = /[+\-−×÷*/]/.test(amount)
  const participants = group.memberIds.filter((id) => included.includes(id))
  const split = (sum: number) => (byItems ? itemSplit(sum, pricedItems) : computeSplit(splitType, sum, participants, inputs))
  const preview = total && total > 0 ? split(total) : null

  // Only splits that work for any amount can be a group's usual one.
  const canKeep = splitType === 'equal' || splitType === 'percent' || splitType === 'shares'
  const current: DefaultSplit = {
    type: canKeep ? splitType : 'equal',
    who: participants,
    inputs: splitType === 'equal' ? {} : Object.fromEntries(participants.map((id) => [id, inputs[id] ?? ''])),
  }
  const plain: DefaultSplit = { type: 'equal', who: group.memberIds, inputs: {} }
  const isUsual = JSON.stringify(current) === JSON.stringify(group.defaultSplit ?? plain)
  const ideas = entry ? [] : suggestions(description, state.entries, group.id)

  /** The amount and day a possible duplicate was already pointed out for. */
  const confirmed = useRef('')
  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    if (saving) return
    if (!description.trim()) return fail('description', 'Add a description.')
    if (!total || total <= 0) return fail('amount', 'Enter an amount greater than zero.')
    const result = split(total)
    if (!result.ok) return fail('split', result.error)
    if (fxOn && !homeTotal) return fail('rate', 'Enter the exchange rate.')

    // Several payers: every amount must be valid and together they must cover the bill exactly.
    let payers: Record<string, number> | undefined
    let mainPayer = paidBy
    if (multi) {
      const amounts: [string, number][] = []
      for (const id of group.memberIds) {
        const text = (paid[id] ?? '').trim()
        if (!text) continue
        const cents = parseCents(text)
        if (cents === null) return fail(`paid-${id}`, `Check the amount ${nameOf(id)} paid.`)
        if (cents > 0) amounts.push([id, cents])
      }
      const sum = amounts.reduce((a, [, c]) => a + c, 0)
      if (sum !== total) return fail(`paid-${group.memberIds[0]}`, `The amounts paid add up to ${show(sum)}, but the expense is ${show(total)}.`)
      mainPayer = [...amounts].sort((a, b) => b[1] - a[1])[0][0]
      if (amounts.length > 1) payers = Object.fromEntries(amounts)
    }

    // Two people often add the same bill. Say so once; saving again goes ahead.
    const amountHome = homeTotal ?? total
    const twin = editing ? undefined : findDuplicate(state.entries, { groupId: group.id, amount: amountHome, date })
    if (twin && confirmed.current !== `${amountHome}/${date}`) {
      confirmed.current = `${amountHome}/${date}`
      return fail('amount', `This may already be here: “${twin.description}”, ${money(twin.amount)} on the same day. Tap Save again to add it anyway.`)
    }

    let receiptPath = receipt
    if (photo) {
      if (!upload) return fail('photo', 'Log in under Account to attach receipt photos.')
      setSaving(true)
      try {
        receiptPath = await upload(photo.blob)
      } catch {
        setSaving(false)
        return fail('photo', 'The photo could not be uploaded. Check your connection and try again.')
      }
    }
    onSave({
      id: editing ? entry.id : uid(),
      groupId: group.id,
      kind: 'expense',
      description: description.trim(),
      amount: homeTotal ?? total,
      paidBy: mainPayer,
      splits: homeTotal ? scaleSplit(result.splits, homeTotal) : result.splits,
      date,
      category,
      splitType,
      inputs: byItems ? {} : inputs,
      note: note.trim() || undefined,
      ...(payers ? { payers: homeTotal ? scaleSplit(payers, homeTotal) : payers } : {}),
      ...(byItems ? { items: pricedItems } : {}),
      ...(homeTotal ? { fx: { currency: fxCur, amount: total, rate: rateNum } } : {}),
      ...(repeat ? { repeat } : {}),
      ...(receiptPath ? { receipt: receiptPath } : {}),
      ...(editing && entry.comments ? { comments: entry.comments } : {}),
    }, keepSplit && canKeep ? current : undefined)
  }

  return (
    <Sheet title={editing ? 'Edit expense' : 'Add expense'} onClose={onClose} guard>
      <form ref={form} onSubmit={submit} onInput={clear} noValidate>
        <div className="cats-head">
          <span className="field-label" id="cats-label">
            Category: <b>{categoryLabel(category)}</b>
          </span>
          <button type="button" className="link small-link" aria-expanded={allCats} onClick={() => setAllCats((v) => !v)}>
            {allCats ? 'Show fewer' : 'Show all'}
          </button>
        </div>
        <div className={allCats ? 'cats open' : 'cats'} role="group" aria-labelledby="cats-label">
          {CATEGORIES.map((c) => (
            <button
              type="button"
              key={c.emoji}
              aria-pressed={c.emoji === category}
              className={c.emoji === category ? 'active' : ''}
              onClick={() => {
                setCategory(c.emoji)
                setCategoryPicked(true)
              }}
            >
              <Glyph of={c.emoji} />
              {c.label}
            </button>
          ))}
        </div>
        <label className="field">
          Description
          <input value={description} onChange={(e) => describe(e.target.value)} placeholder="Dinner, taxi, rent…" autoFocus {...field('description')} />
        </label>
        {ideas.length > 0 && (
          <div className="quick" role="group" aria-label="Used before">
            {ideas.map((i) => (
              <button type="button" key={i.description} className="chip" onClick={() => describe(i.description, i.category)}>
                <Glyph of={i.category} size={16} />
                {i.description}
              </button>
            ))}
          </div>
        )}
        <label className={`field amount-field${total && total > 0 ? ' ok' : amount.trim() && !/[+−×÷]\s*$/.test(amount) ? ' bad' : ''}`}>
          Amount{fxOn ? ` in ${fxCur}` : ''}
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder={byItems && itemsSum ? (itemsSum / 100).toFixed(2) : '0.00'}
            {...field('amount')}
          />
        </label>
        <div className="calc" aria-label="Calculator">
          {['+', '−', '×', '÷'].map((op) => (
            <button type="button" key={op} onClick={() => setAmount((a) => (a && !/[+−×÷]$/.test(a) ? a + op : a))} aria-label={op}>
              {op}
            </button>
          ))}
          {isSum && <span className={total === null ? 'calc-total neg' : 'calc-total'}>{total === null ? 'Finish the sum' : `= ${show(total)}`}</span>}
        </div>
        <button type="button" className="link small-link" onClick={() => setFxOn((v) => !v)}>
          {fxOn ? `Paid in ${home} after all` : 'Paid in another currency?'}
        </button>
        {fxOn && (
          <>
            <div className="grid2">
              <label className="field">
                Currency
                <select
                  value={fxCur}
                  onChange={(e) => {
                    setFxCur(e.target.value)
                    setRateTyped(false)
                  }}
                >
                  {CURRENCIES.filter((c) => c !== home).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                1 {fxCur} in {home}
                <input
                  value={rate}
                  inputMode="decimal"
                  placeholder="Exchange rate"
                  {...field('rate')}
                  onChange={(e) => {
                    setRate(e.target.value)
                    setRateTyped(true)
                  }}
                />
              </label>
            </div>
            <p className="muted hint">
              {homeTotal ? `Saved as ${money(homeTotal)}. Amounts below are in ${fxCur}.` : `Enter the amount and rate to see it in ${home}.`}
            </p>
          </>
        )}
        {group.memberIds.length === 2 && !byItems && (
          <div className="quick" role="group" aria-label="Quick split">
            {(() => {
              const other = group.memberIds.find((id) => id !== ME) ?? ME
              const options: [string, string, string[]][] = [
                ['You paid, split equally', ME, [ME, other]],
                [`${nameOf(other)} owes you all of it`, ME, [other]],
                [`${nameOf(other)} paid, split equally`, other, [ME, other]],
                [`You owe ${nameOf(other)} all of it`, other, [ME]],
              ]
              return options.map(([label, payer, who]) => {
                const on = !multi && splitType === 'equal' && paidBy === payer && included.length === who.length && who.every((id) => included.includes(id))
                return (
                  <button
                    type="button"
                    key={label}
                    className={on ? 'chip on' : 'chip'}
                    aria-pressed={on}
                    onClick={() => {
                      setMulti(false)
                      setPaidBy(payer)
                      setSplitType('equal')
                      setIncluded(who)
                    }}
                  >
                    {label}
                  </button>
                )
              })
            })()}
          </div>
        )}
        <div className="grid2">
          <label className="field">
            Paid by
            <select
              value={multi ? MULTI : paidBy}
              onChange={(e) => {
                setMulti(e.target.value === MULTI)
                if (e.target.value !== MULTI) setPaidBy(e.target.value)
              }}
            >
              {group.memberIds.map((id) => (
                <option key={id} value={id}>
                  {nameOf(id)}
                </option>
              ))}
              {group.memberIds.length > 1 && <option value={MULTI}>Multiple people</option>}
            </select>
          </label>
          <label className="field">
            Split
            <select
              {...field('split')}
              value={splitType}
              onChange={(e) => {
                setSplitType(e.target.value as SplitType)
                if (e.target.value === 'items' && items.length === 0) setItems([{ name: '', amount: '', who: group.memberIds }])
              }}
            >
              {(Object.keys(SPLIT_LABELS) as SplitType[]).map((t) => (
                <option key={t} value={t}>
                  {SPLIT_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {multi && (
          <>
            <p className="field-label">Who paid how much</p>
            <ul className="list plain split-list">
              {group.memberIds.map((id) => (
                <li key={id} className="row">
                  <span className="check">{nameOf(id)}</span>
                  <input
                    className="split-input"
                    inputMode="decimal"
                    aria-label={`Amount ${nameOf(id)} paid`}
                    {...field(`paid-${id}`)}
                    placeholder="0.00"
                    value={paid[id] ?? ''}
                    onChange={(e) => setPaid((cur) => ({ ...cur, [id]: e.target.value }))}
                  />
                </li>
              ))}
            </ul>
            <p className="field-label">Split between</p>
          </>
        )}

        {byItems && (
          <>
            <p className="field-label">Items</p>
            <ul className="items">
              {items.map((item, i) => {
                const change = (patch: Partial<typeof item>) => setItems((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)))
                return (
                  <li key={i}>
                    <span className="add-person">
                      <input value={item.name} onChange={(e) => change({ name: e.target.value })} placeholder="Item" aria-label={`Item ${i + 1} name`} />
                      <input
                        className="split-input"
                        value={item.amount}
                        onChange={(e) => change({ amount: e.target.value })}
                        inputMode="decimal"
                        placeholder="0.00"
                        aria-label={`Item ${i + 1} price`}
                      />
                      <button type="button" className="icon-btn dark" aria-label={`Remove item ${i + 1}`} onClick={() => setItems((all) => all.filter((_, j) => j !== i))}>
                        <IconClose />
                      </button>
                    </span>
                    <span className="who">
                      {group.memberIds.map((id) => {
                        const on = item.who.includes(id)
                        return (
                          <button
                            type="button"
                            key={id}
                            className={on ? 'chip on' : 'chip'}
                            aria-pressed={on}
                            onClick={() => change({ who: on ? item.who.filter((x) => x !== id) : [...item.who, id] })}
                          >
                            {nameOf(id)}
                          </button>
                        )
                      })}
                    </span>
                  </li>
                )
              })}
            </ul>
            <button type="button" className="btn small ghost" onClick={() => setItems((all) => [...all, { name: '', amount: '', who: group.memberIds }])}>
              + Add item
            </button>
            {!!total && total > itemsSum && itemsSum > 0 && (
              <p className="muted hint">{show(total - itemsSum)} of tax, tip or other costs is shared in proportion to what each person had.</p>
            )}
            <ul className="list plain split-list">
              {group.memberIds.map((id) => (
                <li key={id} className="row">
                  <span className="check">{nameOf(id)}</span>
                  <span className="muted share">{preview?.ok ? show(preview.splits[id] ?? 0) : '—'}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        <ul className="list plain split-list" hidden={byItems}>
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
                    placeholder={splitType === 'exact' ? '0.00' : splitType === 'adjust' ? '+ extra' : splitType === 'percent' ? '%' : 'shares'}
                    value={inputs[id] ?? ''}
                    onChange={(e) => setInputs((cur) => ({ ...cur, [id]: e.target.value }))}
                  />
                )}
                <span className="muted share">{on && preview?.ok ? show(preview.splits[id] ?? 0) : on ? '—' : ''}</span>
              </li>
            )
          })}
        </ul>
        {usual && isUsual && <p className="muted hint">This is the group's usual split.</p>}
        {canKeep && !isUsual && preview?.ok && (
          <label className="switch plain">
            <input type="checkbox" checked={keepSplit} onChange={(e) => setKeepSplit(e.target.checked)} />
            <span className="row-main">
              Make this the usual split
              <small>New expenses here will start with it, for everyone in the group</small>
            </span>
          </label>
        )}

        <div className="grid2">
          <label className="field">
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            Repeat
            <select value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat | '')}>
              <option value="">Never</option>
              <option value="weekly">Every week</option>
              <option value="monthly">Every month</option>
            </select>
          </label>
        </div>
        <label className="field">
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" />
        </label>

        <div className="receipt-row">
          {photo ? <img src={photo.url} alt="Receipt to attach" /> : null}
          <span className="row-main">
            {photo ? 'Receipt photo ready' : receipt ? 'Receipt attached' : 'Receipt photo'}
            <small>{upload ? (photo || receipt ? 'Saved with the expense' : 'Optional') : 'Log in under Account to attach photos'}</small>
          </span>
          {(photo || receipt) && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                setPhoto(null)
                setReceipt(undefined)
              }}
            >
              Remove
            </button>
          )}
          {upload && (
            <label className="btn small ghost file-btn">
              {photo || receipt ? 'Replace' : 'Add photo'}
              <input type="file" accept="image/*" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
            </label>
          )}
        </div>

        <FormFoot error={error}>
          <button className="btn" type="submit" disabled={saving} aria-busy={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          {editing && (
            <HoldButton onConfirm={() => onDelete(entry.id)}>Hold to delete</HoldButton>
          )}
        </FormFoot>
      </form>
    </Sheet>
  )
}

/** A password box whose contents can be shown while typing. */
export function PasswordInput({ value, onChange, autoComplete }: { value: string; onChange: (v: string) => void; autoComplete: 'new-password' | 'current-password' }) {
  const [shown, setShown] = useState(false)
  return (
    <span className="password">
      <input type={shown ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="link" aria-pressed={shown} aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </span>
  )
}

/** Someone's own payment details, with a button to copy them into a banking app. */
export function PayInfo({ name, info }: { name: string; info: string }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <div className="pay-info">
      <p>
        <small>How to pay {name}</small>
        {info}
      </p>
      <button type="button" className="btn small ghost" onClick={() => void copyText(info).then(setCopied)}>
        {copied === null ? 'Copy' : copied ? 'Copied' : 'Not allowed'}
      </button>
    </div>
  )
}

const PAY_METHODS = ['Cash', 'Bank transfer', 'Easypaisa', 'JazzCash', 'Card', 'Other']

export function SettleForm({
  state,
  nameOf,
  group,
  transfer,
  entry,
  onSave,
  onClose,
}: Ctx & {
  group: Group
  transfer?: Transfer
  /** An existing payment to change. */
  entry?: Entry
  onSave: (e: Entry) => void
  onClose: () => void
}) {
  const [from, setFrom] = useState(entry?.paidBy ?? transfer?.from ?? ME)
  const [to, setTo] = useState((entry && Object.keys(entry.splits)[0]) ?? transfer?.to ?? group.memberIds.find((id) => id !== ME) ?? ME)
  const [amount, setAmount] = useState(entry ? (entry.amount / 100).toFixed(2) : transfer ? (transfer.amount / 100).toFixed(2) : '')
  // The method and any free text share the note, written as "Method · text".
  const [first, ...rest] = (entry?.note ?? '').split(' · ')
  const known = PAY_METHODS.includes(first)
  const [method, setMethod] = useState(known ? first : '')
  const [note, setNote] = useState(known ? rest.join(' · ') : (entry?.note ?? ''))
  const [date, setDate] = useState(entry?.date ?? today())
  const { form, error, fail, clear, field } = useFormError()

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    const cents = parseCents(amount)
    if (from === to) return fail('to', 'Pick two different people.')
    if (!cents || cents <= 0) return fail('amount', 'Enter an amount greater than zero.')
    const text = [method, note.trim()].filter(Boolean).join(' · ')
    onSave({
      id: entry?.id ?? uid(),
      groupId: group.id,
      kind: 'payment',
      description: 'Payment',
      amount: cents,
      paidBy: from,
      splits: { [to]: cents },
      date,
      ...(text ? { note: text } : {}),
    })
  }
  const receiver = state.people.find((p) => p.id === to)
  const options = group.memberIds.map((id) => (
    <option key={id} value={id}>
      {nameOf(id)}
    </option>
  ))

  return (
    <Sheet title={entry ? 'Edit payment' : 'Settle up'} onClose={onClose} guard>
      <form ref={form} onSubmit={submit} onInput={clear} noValidate>
        <div className="grid2">
          <label className="field">
            Who paid
            <select value={from} onChange={(e) => setFrom(e.target.value)}>
              {options}
            </select>
          </label>
          <label className="field">
            Who received
            <select {...field('to')} value={to} onChange={(e) => setTo(e.target.value)}>
              {options}
            </select>
          </label>
        </div>
        <label className="field">
          Amount
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" autoFocus {...field('amount')} />
        </label>
        {receiver?.payInfo && to !== ME && <PayInfo name={receiver.name} info={receiver.payInfo} />}
        <div className="grid2">
          <label className="field">
            Paid with
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              <option value="">Not specified</option>
              {PAY_METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value || today())} />
          </label>
        </div>
        <label className="field">
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reference number, what it was for…" maxLength={200} />
        </label>
        <FormFoot error={error}>
          <button className="btn" type="submit">
            {entry ? 'Save payment' : 'Record payment'}
          </button>
        </FormFoot>
      </form>
    </Sheet>
  )
}

export function GroupForm({
  state,
  group,
  onSave,
  onDelete,
  onLeave,
  onClose,
}: {
  state: AppState
  group?: Group
  /** Set when this group was created by someone else, so it can be left. */
  onLeave?: () => void
  onSave: (g: Group, people: AppState['people']) => void
  onDelete: (id: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState(group?.name ?? '')
  const [emoji, setEmoji] = useState(group?.emoji ?? GROUP_EMOJIS[0])
  const [people, setPeople] = useState(state.people)
  const [memberIds, setMemberIds] = useState<string[]>(group?.memberIds ?? [ME])
  const [newName, setNewName] = useState('')
  const [currency, setCurrency] = useState(group?.currency ?? state.currency)
  const settled = !!group && !netBalances(state.entries.filter((e) => e.groupId === group.id))[ME]
  const hasEntries = !!group && state.entries.some((e) => e.groupId === group.id)
  const { form, error, fail, clear, field } = useFormError()

  // People who already appear in this group's expenses cannot be removed from it.
  const locked = new Set<string>([ME])
  if (group)
    for (const e of state.entries.filter((e) => e.groupId === group.id)) {
      locked.add(e.paidBy)
      Object.keys(e.payers ?? {}).forEach((id) => locked.add(id))
      Object.keys(e.splits).forEach((id) => locked.add(id))
    }

  const addPerson = () => {
    const n = newName.trim()
    if (!n) return
    const existing = people.find((p) => p.name.toLowerCase() === n.toLowerCase())
    const person = existing ?? { id: uid(), name: n, mine: true }
    if (!existing) setPeople((cur) => [...cur, person])
    setMemberIds((cur) => (cur.includes(person.id) ? cur : [...cur, person.id]))
    setNewName('')
  }

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    if (!name.trim()) return fail('name', 'Give the group a name.')
    if (memberIds.length < 2) return fail('member', 'Add at least one other person.')
    onSave({ ...group, id: group?.id ?? uid(), name: name.trim(), emoji, memberIds, currency }, people)
  }

  return (
    <Sheet title={group ? 'Edit group' : 'New group'} onClose={onClose} guard>
      <form ref={form} onSubmit={submit} onInput={clear} noValidate>
        <div className="emoji-row">
          {GROUP_EMOJIS.map((c) => (
            <button type="button" key={c} className={c === emoji ? 'active' : ''} aria-label={glyphName(c)} aria-pressed={c === emoji} onClick={() => setEmoji(c)}>
              <Glyph of={c} />
            </button>
          ))}
        </div>
        <label className="field">
          Group name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Trip to Lisbon" autoFocus {...field('name')} />
        </label>

        <label className="field">
          Currency
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <p className="muted hint">
          {hasEntries && currency !== (group?.currency ?? state.currency)
            ? `Amounts are not converted: 100 ${group?.currency ?? state.currency} becomes 100 ${currency} for everyone in the group.`
            : 'Everyone in the group sees amounts in this currency.'}
        </p>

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
                  <span className="row-main">
                    {p.name}
                    {group && locked.has(p.id) && <small>{p.id === ME ? 'You' : 'Has expenses here, so cannot be removed'}</small>}
                  </span>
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

        {group && onLeave && (
          <div className="danger-zone">
            <p className="muted hint">
              {settled ? 'Leaving removes the group from your phone. The others keep it, with your name on past expenses.' : 'You can leave once you are settled up in this group.'}
            </p>
            <HoldButton className="btn danger wide" disabled={!settled} onConfirm={onLeave}>
              Hold to leave group
            </HoldButton>
          </div>
        )}
        {group && (
          <div className="danger-zone">
            <p className="muted hint">
              Deleting removes the group and its expenses for everyone in it. Anyone in the group can restore it from Account for 30 days.
            </p>
            <HoldButton className="btn danger wide" onConfirm={() => onDelete(group.id)}>
              Hold to delete group
            </HoldButton>
          </div>
        )}
        <FormFoot error={error}>
          <button className="btn" type="submit">
            Save group
          </button>
        </FormFoot>
      </form>
    </Sheet>
  )
}

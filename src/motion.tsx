import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** A short vibration where the phone supports it. */
export const buzz = (pattern: number | number[] = 10) => {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    // no vibration here: the visual feedback stands on its own
  }
}

export type Nav = 'forward' | 'back' | 'tab' | 'swap' | 'theme'

/** How far down a tab was scrolled when a screen was opened from it, so Back returns to the same place. */
let leftAt: number | null = null
/** Where the app itself last moved the page to; the scroll this causes is not the person scrolling. */
let jumpedTo: number | null = null

/** Runs a change inside a view transition so the old and new screens animate between each other. */
export function transition(kind: Nav, change: () => void) {
  if (kind === 'forward') leftAt ??= window.scrollY
  const apply = () => {
    flushSync(change)
    if (kind === 'forward') window.scrollTo(0, 0)
    else if (kind === 'tab' || kind === 'back') {
      window.scrollTo(0, kind === 'back' ? (leftAt ?? 0) : 0)
      leftAt = null
    }
    if (kind !== 'swap' && kind !== 'theme') jumpedTo = window.scrollY
  }
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }
  if (!doc.startViewTransition || reducedMotion()) return apply()
  const root = document.documentElement
  root.dataset.nav = kind
  root.classList.remove('bar-away')
  const done = () => {
    if (root.dataset.nav === kind) delete root.dataset.nav
  }
  doc
    .startViewTransition(apply)
    .finished.then(done, done)
}

/** Switches the theme with a circle that grows from where the finger tapped. */
export function revealTheme(x: number, y: number, change: () => void) {
  const root = document.documentElement
  root.style.setProperty('--tx', `${x}px`)
  root.style.setProperty('--ty', `${y}px`)
  transition('theme', change)
}

const CONFETTI = ['#2456e6', '#f0457a', '#ffc53d', '#0a7a58', '#9ad3ff']

/** A burst of small particles from a point on screen. `up` throws them upward like confetti. */
export function burst(x: number, y: number, { count = 14, reach = 70, up = false, colors = CONFETTI } = {}) {
  if (reducedMotion()) return
  const layer = document.createElement('div')
  layer.className = 'particles'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)
  for (let i = 0; i < count; i++) {
    const dot = document.createElement('i')
    const angle = up ? -Math.PI / 2 + (Math.random() - 0.5) * 1.9 : Math.random() * Math.PI * 2
    const far = reach * (0.45 + Math.random() * 0.75)
    const dx = Math.cos(angle) * far
    const dy = Math.sin(angle) * far
    const size = 5 + Math.random() * 6
    dot.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size * (i % 3 ? 1 : 0.45)}px;background:${colors[i % colors.length]};border-radius:${i % 2 ? '50%' : '2px'}`
    const fall = up ? reach * 0.9 : 14
    layer.append(dot)
    dot.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${Math.random() * 300}deg) scale(1)`, opacity: 1, offset: 0.45 },
        { transform: `translate(calc(-50% + ${dx * 1.25}px), calc(-50% + ${dy + fall}px)) rotate(${Math.random() * 720}deg) scale(0.5)`, opacity: 0 },
      ],
      { duration: (up ? 1100 : 650) + Math.random() * 350, easing: 'cubic-bezier(0.15, 0.7, 0.3, 1)', fill: 'forwards' },
    )
  }
  setTimeout(() => layer.remove(), 1700)
}

/**
 * A button that only acts after being held down, for things that are hard to take back.
 * The fill shows how much longer to hold; a quick tap wobbles and explains.
 */
export function HoldButton({
  className = 'btn danger',
  children,
  onConfirm,
  ms = 900,
  disabled,
}: {
  className?: string
  children: ReactNode
  onConfirm: () => void
  ms?: number
  disabled?: boolean
}) {
  const [holding, setHolding] = useState(false)
  const [hint, setHint] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const el = useRef<HTMLButtonElement>(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const start = () => {
    if (holding || disabled) return
    setHint(false)
    setHolding(true)
    buzz(8)
    timer.current = setTimeout(() => {
      setHolding(false)
      buzz([20, 40, 30])
      const box = el.current?.getBoundingClientRect()
      if (box) burst(box.left + box.width / 2, box.top + box.height / 2, { count: 12, reach: 60, colors: ['#c2412c', '#f0457a', '#ffb4a6'] })
      onConfirm()
    }, ms)
  }
  const stop = () => {
    if (!holding) return
    clearTimeout(timer.current)
    setHolding(false)
    setHint(true)
    timer.current = setTimeout(() => setHint(false), 1600)
  }
  const key = (down: boolean) => (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    if (!down) stop()
    else if (!e.repeat) start()
  }

  return (
    <button
      ref={el}
      type="button"
      disabled={disabled}
      className={`${className} hold${holding ? ' holding' : ''}${hint ? ' nudge' : ''}`}
      style={{ ['--hold-ms' as string]: `${ms}ms` }}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={key(true)}
      onKeyUp={key(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span>{holding ? 'Keep holding…' : hint ? 'Press and hold' : children}</span>
    </button>
  )
}

export interface SwipeAction {
  label: string
  tone: 'danger' | 'primary'
  run: () => void
}

/**
 * A list row that can be tapped, pressed and held, or dragged sideways.
 * Dragging left uncovers `left`, dragging right uncovers `right`; letting go past the mark runs it.
 */
export function SwipeRow({
  children,
  className = '',
  onTap,
  onHold,
  left,
  right,
  locked,
}: {
  children: ReactNode
  className?: string
  onTap: () => void
  onHold?: () => void
  left?: SwipeAction
  right?: SwipeAction
  /** Turns swiping off (while picking several rows). */
  locked?: boolean
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const front = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ x: number; y: number; mode: 'idle' | 'swipe' | 'dead'; dx: number; armed: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const skipClick = useRef(false)
  useEffect(() => () => clearTimeout(timer.current), [])

  const MARK = 92
  const reset = () => {
    clearTimeout(timer.current)
    drag.current = null
    if (front.current) {
      front.current.style.transition = ''
      front.current.style.transform = ''
    }
    wrap.current?.removeAttribute('data-side')
    wrap.current?.classList.remove('armed')
  }

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, mode: 'idle', dx: 0, armed: false }
    skipClick.current = false
    clearTimeout(timer.current)
    if (onHold)
      timer.current = setTimeout(() => {
        if (drag.current?.mode !== 'idle') return
        drag.current.mode = 'dead'
        skipClick.current = true
        buzz(15)
        onHold()
      }, 420)
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.mode === 'dead' || !front.current || !wrap.current) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (d.mode === 'idle') {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        d.mode = 'dead'
        return clearTimeout(timer.current)
      }
      if (Math.abs(dx) < 8) return
      clearTimeout(timer.current)
      if (locked || !(dx < 0 ? left : right)) {
        d.mode = 'dead'
        return
      }
      d.mode = 'swipe'
      skipClick.current = true
      front.current.setPointerCapture(e.pointerId)
      front.current.style.transition = 'none'
    }
    const action = dx < 0 ? left : right
    // Past the mark the row drags with more and more resistance; without an action that way it barely moves.
    const pull = Math.abs(dx)
    const shown = action ? (pull < MARK ? pull : MARK + (pull - MARK) * 0.35) : Math.sqrt(pull) * 2
    d.dx = Math.sign(dx) * shown
    front.current.style.transform = `translateX(${d.dx}px)`
    wrap.current.dataset.side = dx < 0 ? 'left' : 'right'
    const armed = !!action && pull >= MARK
    if (armed !== d.armed) {
      d.armed = armed
      wrap.current.classList.toggle('armed', armed)
      if (armed) buzz(12)
    }
  }
  const up = () => {
    const d = drag.current
    clearTimeout(timer.current)
    if (!d || d.mode !== 'swipe' || !front.current) {
      drag.current = null
      return
    }
    const action = d.dx < 0 ? left : right
    drag.current = null
    front.current.style.transition = ''
    if (d.armed && action) {
      if (action.tone === 'danger') {
        // Send the row off the side before it is removed.
        front.current.style.transform = `translateX(${d.dx < 0 ? -110 : 110}%)`
        wrap.current?.classList.add('leaving')
        setTimeout(action.run, reducedMotion() ? 0 : 200)
      } else {
        reset()
        action.run()
      }
    } else reset()
  }

  return (
    <div ref={wrap} className="swipe">
      {right && (
        <span className={`swipe-under at-left ${right.tone}`} aria-hidden>
          {right.label}
        </span>
      )}
      {left && (
        <span className={`swipe-under at-right ${left.tone}`} aria-hidden>
          {left.label}
        </span>
      )}
      <button
        ref={front}
        className={`row row-btn swipe-front ${className}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={reset}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => {
          if (skipClick.current) skipClick.current = false
          else onTap()
        }}
      >
        {children}
      </button>
    </div>
  )
}

/** Hides the floating bar while scrolling down a long list and brings it back on the way up. */
export function useHidingBar() {
  useEffect(() => {
    let last = window.scrollY
    const root = document.documentElement
    const onScroll = () => {
      const y = window.scrollY
      if (jumpedTo !== null) {
        const ours = Math.abs(y - jumpedTo) < 2
        jumpedTo = null
        if (ours) {
          last = y
          return root.classList.remove('bar-away')
        }
      }
      const end = y + window.innerHeight >= document.documentElement.scrollHeight - 24
      if (y < 60 || y < last - 6 || end) root.classList.remove('bar-away')
      else if (y > last + 6) root.classList.add('bar-away')
      last = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      root.classList.remove('bar-away')
    }
  }, [])
}

/**
 * Rubber-band scrolling: dragging past the top or bottom of the page stretches it, and it springs back.
 * Pulling far enough from the top runs `refresh` (when there is one) and shows the spinner until it is done.
 */
export function useElastic(page: RefObject<HTMLElement | null>, spinner: RefObject<HTMLElement | null>, refresh?: () => Promise<unknown>) {
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => {
    if (reducedMotion()) return
    let start: { x: number; y: number; top: boolean; bottom: boolean } | null = null
    let mode: 'none' | 'top' | 'bottom' | null = null
    let offset = 0
    let busy = false
    const TRIGGER = 62

    const setPull = (px: number, animate: boolean) => {
      const el = page.current
      if (!el) return
      el.style.transition = animate ? 'transform 0.55s var(--spring)' : 'none'
      el.style.transform = px ? `translateY(${px}px)` : ''
      const dot = spinner.current
      if (dot && (refreshRef.current || !px)) {
        dot.style.transition = animate ? 'transform 0.4s var(--spring), opacity 0.25s' : 'none'
        dot.style.setProperty('--pull', String(Math.max(0, Math.min(1, px / TRIGGER))))
        dot.classList.toggle('ready', px >= TRIGGER)
      }
    }

    const onStart = (e: TouchEvent) => {
      start = null
      mode = null
      if (busy || e.touches.length !== 1) return
      if (document.querySelector('.overlay') || document.documentElement.classList.contains('selecting')) return
      const scroll = document.documentElement
      start = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        top: window.scrollY <= 0,
        bottom: window.scrollY + window.innerHeight >= scroll.scrollHeight - 1,
      }
    }
    const onMove = (e: TouchEvent) => {
      if (!start) return
      const dx = e.touches[0].clientX - start.x
      const dy = e.touches[0].clientY - start.y
      if (mode === null) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
        if (Math.abs(dx) > Math.abs(dy)) mode = 'none'
        else if (dy > 0 && start.top) mode = 'top'
        else if (dy < 0 && start.bottom) mode = 'bottom'
        else mode = 'none'
      }
      if (mode === 'none') return
      if (e.cancelable) e.preventDefault()
      // The further you pull, the less it gives.
      const stretch = 130 * (1 - Math.exp(-Math.abs(dy) / 260))
      offset = mode === 'top' ? (dy > 0 ? stretch : 0) : dy < 0 ? -stretch : 0
      if (mode === 'top' && refreshRef.current && offset >= TRIGGER && !spinner.current?.classList.contains('ready')) buzz(12)
      setPull(offset, false)
    }
    const onEnd = () => {
      if (!start || (mode !== 'top' && mode !== 'bottom')) {
        start = null
        return
      }
      const run = mode === 'top' && offset >= TRIGGER ? refreshRef.current : undefined
      start = null
      mode = null
      if (!run) {
        offset = 0
        return setPull(0, true)
      }
      busy = true
      setPull(TRIGGER, true)
      spinner.current?.classList.add('spin')
      const finish = () => {
        busy = false
        offset = 0
        spinner.current?.classList.remove('spin')
        setPull(0, true)
      }
      // Keep the spinner up long enough to be seen even when the refresh is instant.
      void Promise.all([run().catch(() => undefined), new Promise((r) => setTimeout(r, 600))]).then(finish)
    }

    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: false })
    window.addEventListener('touchend', onEnd)
    window.addEventListener('touchcancel', onEnd)
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [page, spinner])
}

/** Placeholder rows shown while the first load from the account is on its way. */
export function Skeleton() {
  return (
    <div className="skeleton-page" aria-busy="true" aria-label="Loading your data">
      <div className="skeleton block" />
      <div className="skeleton line short" />
      <ul className="list">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="row">
            <span className="skeleton circle" />
            <span className="row-main">
              <span className="skeleton line" style={{ width: `${62 - i * 9}%` }} />
              <span className="skeleton line thin" style={{ width: `${38 + i * 5}%` }} />
            </span>
            <span className="skeleton line" style={{ width: 56 }} />
          </li>
        ))}
      </ul>
    </div>
  )
}

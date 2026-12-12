import { useCallback, useEffect, useState } from 'react'

export const APP_VERSION = __APP_VERSION__
const LATEST = 'https://api.github.com/repos/idarkdeveloper/splitfriend/releases/latest'

export interface Update {
  version: string
  /** Direct download of the new APK. */
  url: string
  notes: string
}

/** True when version `a` is newer than `b`, comparing the dotted numbers one by one. */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0
  }
  return false
}

/** Reads a release description and returns it as an update, or null when it is not newer or has no APK. */
export function toUpdate(release: unknown, current: string): Update | null {
  const r = release as { tag_name?: unknown; body?: unknown; assets?: { name?: unknown; browser_download_url?: unknown }[] }
  if (!r || typeof r.tag_name !== 'string') return null
  const version = r.tag_name.replace(/^v/, '')
  if (!/^\d+(\.\d+)*$/.test(version) || !isNewer(version, current)) return null
  const apk = (Array.isArray(r.assets) ? r.assets : []).find((a) => typeof a.name === 'string' && a.name.endsWith('.apk'))
  if (!apk || typeof apk.browser_download_url !== 'string') return null
  return { version, url: apk.browser_download_url, notes: typeof r.body === 'string' ? r.body.trim() : '' }
}

export type UpdateState = 'idle' | 'checking' | 'current' | 'failed'

/** Looks for a newer version when the app opens and whenever it comes back to the front (at most every 3 hours). */
export function useUpdate() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [state, setState] = useState<UpdateState>('idle')
  const check = useCallback(async () => {
    setState('checking')
    try {
      const res = await fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' } })
      if (!res.ok) throw new Error(String(res.status))
      const found = toUpdate(await res.json(), APP_VERSION)
      setUpdate(found)
      setState(found ? 'idle' : 'current')
    } catch {
      setState('failed')
    }
  }, [])
  useEffect(() => {
    let last = 0
    const maybe = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 3 * 3_600_000) return
      last = Date.now()
      void check()
    }
    maybe()
    document.addEventListener('visibilitychange', maybe)
    return () => document.removeEventListener('visibilitychange', maybe)
  }, [check])
  return { update, state, check }
}

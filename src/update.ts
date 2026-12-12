import { useCallback, useEffect, useState } from 'react'

export const APP_VERSION = __APP_VERSION__
const LATEST = 'https://api.github.com/repos/idarkdeveloper/splitfriend/releases/latest'

const BUILD_FILE = 'https://raw.githubusercontent.com/idarkdeveloper/Splitfriend/ccr-9d64f588-pxkajc/android/app/build.gradle'
/** Always points at the newest published APK. */
const DOWNLOAD = 'https://github.com/idarkdeveloper/Splitfriend/releases/latest/download/Splitfriend.apk'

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

async function latestRelease(): Promise<Update | null> {
  const res = await fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(String(res.status))
  return toUpdate(await res.json(), APP_VERSION)
}

/**
 * Second way to find the newest version, for when the first is refused (it allows only so many
 * questions an hour from one network): read the version number straight from the app's build file.
 */
async function latestFromSource(): Promise<Update | null> {
  const res = await fetch(BUILD_FILE, { cache: 'no-store' })
  if (!res.ok) throw new Error(String(res.status))
  return fromBuildFile(await res.text(), APP_VERSION)
}

export function fromBuildFile(text: string, current: string): Update | null {
  const version = /versionName "(\d+(?:\.\d+)*)"/.exec(text)?.[1]
  return version && isNewer(version, current) ? { version, url: DOWNLOAD, notes: '' } : null
}

export type UpdateState = 'idle' | 'checking' | 'current' | 'failed'

/** Looks for a newer version when the app opens and whenever it comes back to the front (at most every 3 hours). */
export function useUpdate() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [state, setState] = useState<UpdateState>('idle')
  const check = useCallback(async () => {
    setState('checking')
    try {
      const found = await latestRelease().catch(latestFromSource)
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

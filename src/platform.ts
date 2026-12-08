import { Capacitor } from '@capacitor/core'
import { Share } from '@capacitor/share'

export const isNative = Capacitor.isNativePlatform()

/** Share text through the system share sheet, falling back to the clipboard in browsers without one. */
export async function shareText(title: string, text: string): Promise<'shared' | 'copied' | 'cancelled'> {
  try {
    if (isNative) {
      await Share.share({ title, text })
      return 'shared'
    }
    if (navigator.share) {
      await navigator.share({ title, text })
      return 'shared'
    }
    await navigator.clipboard.writeText(text)
    return 'copied'
  } catch {
    return 'cancelled'
  }
}

/** Hand a text file to the user: a download in the browser, the share sheet inside the Android app. */
export async function exportFile(name: string, text: string, mime: string): Promise<'saved' | 'shared' | 'copied' | 'cancelled'> {
  if (isNative) return shareText(name, text)
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
  return 'saved'
}

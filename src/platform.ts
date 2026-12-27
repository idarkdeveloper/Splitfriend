import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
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
  if (isNative) {
    // Share a real file, so it can be saved to Files or Drive and opened again (a backup can only be restored from a file).
    try {
      const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 })
      await Share.share({ title: name, files: [uri] })
      return 'shared'
    } catch {
      return 'cancelled'
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
  return 'saved'
}

/** Copies text; false when the phone would not allow it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Share a picture, or download it in browsers that cannot share files. */
export async function sharePicture(name: string, canvas: HTMLCanvasElement): Promise<'saved' | 'shared' | 'cancelled'> {
  try {
    if (isNative) {
      const data = canvas.toDataURL('image/png').split(',')[1]
      const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache })
      await Share.share({ title: name, files: [uri] })
      return 'shared'
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return 'cancelled'
    const file = new File([blob], name, { type: 'image/png' })
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] })
      return 'shared'
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    URL.revokeObjectURL(url)
    return 'saved'
  } catch {
    return 'cancelled'
  }
}

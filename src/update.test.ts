import { describe, expect, it } from 'vitest'
import { isNewer, toUpdate } from './update'

describe('updates', () => {
  it('compares versions number by number', () => {
    expect(isNewer('2.10', '2.9')).toBe(true)
    expect(isNewer('3.0', '2.9')).toBe(true)
    expect(isNewer('2.5', '2.5')).toBe(false)
    expect(isNewer('2.4', '2.5')).toBe(false)
    expect(isNewer('2.5.1', '2.5')).toBe(true)
  })
  it('offers a release only when it is newer and has an APK', () => {
    const release = { tag_name: 'v2.6', body: 'Notes', assets: [{ name: 'Splitfriend-2.6.apk', browser_download_url: 'https://example.com/a.apk' }] }
    expect(toUpdate(release, '2.5')).toEqual({ version: '2.6', url: 'https://example.com/a.apk', notes: 'Notes' })
    expect(toUpdate(release, '2.6')).toBeNull()
    expect(toUpdate({ ...release, assets: [] }, '2.5')).toBeNull()
    expect(toUpdate({ tag_name: 'nightly' }, '2.5')).toBeNull()
    expect(toUpdate(null, '2.5')).toBeNull()
  })
})

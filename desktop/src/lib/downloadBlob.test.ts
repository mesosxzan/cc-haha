import { afterEach, expect, it, vi } from 'vitest'
import { downloadBlobFile } from './downloadBlob'

afterEach(() => {
  vi.useRealTimers()
})

it('downloads the blob through an anchor and revokes its object URL later', () => {
  const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  const createObjectURL = vi.fn(() => 'blob:skill-zip')
  const revokeObjectURL = vi.fn()
  const downloads: Array<{ href: string; download: string }> = []
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ href: this.href, download: this.download })
  })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })

  try {
    vi.useFakeTimers()
    const blob = new Blob(['zip'])
    downloadBlobFile(blob, 'my skill.zip')

    expect(createObjectURL).toHaveBeenCalledWith(blob)
    expect(downloads).toEqual([{ href: 'blob:skill-zip', download: 'my skill.zip' }])
    // The anchor must not linger in the document after the click.
    expect(document.querySelector('a[download="my skill.zip"]')).toBeNull()

    // Chromium needs the object URL to outlive the click; revoke is delayed.
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:skill-zip')
  } finally {
    clickSpy.mockRestore()
    if (originalCreateObjectURL) Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL)
    else Reflect.deleteProperty(URL, 'createObjectURL')
    if (originalRevokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL)
    else Reflect.deleteProperty(URL, 'revokeObjectURL')
  }
})

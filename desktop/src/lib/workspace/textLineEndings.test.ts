import { describe, expect, it } from 'vitest'
import { detectLineEnding } from './textLineEndings'

describe('detectLineEnding', () => {
  it('keeps CRLF, CR, and LF files on their original separator', () => {
    expect(detectLineEnding('a\r\nb\r\n')).toBe('\r\n')
    expect(detectLineEnding('a\rb\r')).toBe('\r')
    expect(detectLineEnding('a\nb\n')).toBe('\n')
    expect(detectLineEnding('single line')).toBe('\n')
  })
})

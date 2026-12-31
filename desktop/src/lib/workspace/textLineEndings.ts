export type TextLineEnding = '\n' | '\r\n' | '\r'

/** Detect the dominant line ending so an editor save does not rewrite CRLF files. */
export function detectLineEnding(value: string): TextLineEnding {
  if (value.includes('\r\n')) return '\r\n'
  if (value.includes('\r')) return '\r'
  return '\n'
}

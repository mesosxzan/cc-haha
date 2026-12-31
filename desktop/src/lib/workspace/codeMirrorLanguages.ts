import type { Extension } from '@codemirror/state'
import { StreamLanguage } from '@codemirror/language'

/**
 * Lazy CodeMirror language support keyed by the server's detected language.
 * Unknown languages fall back to plain text; nothing here is required for the
 * editor to open, so language chunks stay out of the initial bundle.
 */
export async function loadCodeMirrorLanguage(language: string): Promise<Extension> {
  switch (language.toLowerCase()) {
    case 'javascript':
      return (await import('@codemirror/lang-javascript')).javascript()
    case 'jsx':
      return (await import('@codemirror/lang-javascript')).javascript({ jsx: true })
    case 'typescript':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true })
    case 'tsx':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true })
    case 'markdown':
      return (await import('@codemirror/lang-markdown')).markdown()
    case 'html':
      return (await import('@codemirror/lang-html')).html()
    case 'css':
      return (await import('@codemirror/lang-css')).css()
    case 'json':
      return (await import('@codemirror/lang-json')).json()
    case 'python':
      return (await import('@codemirror/lang-python')).python()
    case 'sql':
      return (await import('@codemirror/lang-sql')).sql()
    case 'xml':
      return (await import('@codemirror/lang-xml')).xml()
    case 'yaml':
      return (await import('@codemirror/lang-yaml')).yaml()
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust()
    case 'java':
      return (await import('@codemirror/lang-java')).java()
    case 'go':
      return (await import('@codemirror/lang-go')).go()
    case 'bash':
    case 'shell': {
      const { shell } = await import('@codemirror/legacy-modes/mode/shell')
      return StreamLanguage.define(shell)
    }
    default:
      return []
  }
}

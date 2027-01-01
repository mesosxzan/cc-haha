import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkerConfig } from './protocol.js'
import { parseStandaloneEnv } from './standalone.js'

const token = 'c'.repeat(40)

function config(): WorkerConfig {
  return {
    runtimeRoot: '/srv/voice/runtime',
    model: { engine: 'sensevoice', model: '/srv/voice/models/model.int8.onnx', tokens: '/srv/voice/models/tokens.txt' },
    vad: '/srv/voice/models/silero_vad.onnx',
    threads: 2,
    maxAudioBytes: 4 * 1024 * 1024,
    vadThreshold: 0.5,
    minSilenceSeconds: 0.5,
    minSpeechSeconds: 0.25,
    segmentSeconds: 30,
  }
}

describe('parseStandaloneEnv', () => {
  test('reads inline JSON config with the documented defaults', () => {
    const settings = parseStandaloneEnv({
      CC_HAHA_VOICE_STANDALONE_CONFIG: JSON.stringify(config()),
      CC_HAHA_VOICE_STANDALONE_TOKEN: token,
    })
    expect(settings.host).toBe('127.0.0.1')
    expect(settings.port).toBe(8787)
    expect(settings.token).toBe(token)
    expect(settings.config.model.engine).toBe('sensevoice')
  })

  test('accepts a file path and overrides for host and port', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cc-haha-voice-standalone-'))
    try {
      const file = join(dir, 'worker-config.json')
      await writeFile(file, JSON.stringify(config()))
      const settings = parseStandaloneEnv({
        CC_HAHA_VOICE_STANDALONE_CONFIG: file,
        CC_HAHA_VOICE_STANDALONE_TOKEN: token,
        CC_HAHA_VOICE_STANDALONE_HOST: '0.0.0.0',
        CC_HAHA_VOICE_STANDALONE_PORT: '9100',
      })
      expect(settings.host).toBe('0.0.0.0')
      expect(settings.port).toBe(9100)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('refuses a missing config, a weak token and a bad port', () => {
    expect(() => parseStandaloneEnv({ CC_HAHA_VOICE_STANDALONE_TOKEN: token })).toThrow('CONFIG is missing')
    expect(() =>
      parseStandaloneEnv({ CC_HAHA_VOICE_STANDALONE_CONFIG: JSON.stringify(config()), CC_HAHA_VOICE_STANDALONE_TOKEN: 'short' }),
    ).toThrow('too weak')
    expect(() =>
      parseStandaloneEnv({
        CC_HAHA_VOICE_STANDALONE_CONFIG: JSON.stringify(config()),
        CC_HAHA_VOICE_STANDALONE_TOKEN: token,
        CC_HAHA_VOICE_STANDALONE_PORT: '99999',
      }),
    ).toThrow('port number')
  })

  test('applies the shared WorkerConfig validation', () => {
    const broken = { ...config(), vad: '' }
    expect(() =>
      parseStandaloneEnv({
        CC_HAHA_VOICE_STANDALONE_CONFIG: JSON.stringify(broken),
        CC_HAHA_VOICE_STANDALONE_TOKEN: token,
      }),
    ).toThrow('missing vad')
  })
})

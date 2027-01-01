/**
 * Standalone voice service: the authenticated transcription worker of the
 * local providers, run as a long-lived HTTP service on its own machine.
 *
 * Configure it through the environment (all variables are read once at start):
 *   CC_HAHA_VOICE_STANDALONE_CONFIG  WorkerConfig JSON — inline or a file path.
 *                                    runtimeRoot / model / vad point into a
 *                                    prepared voice data directory; copy the
 *                                    `<config dir>/cc-haha/voice` tree from a
 *                                    machine where the desktop downloaded the
 *                                    model, since manifest digests use paths
 *                                    relative to that base (layout.ts).
 *   CC_HAHA_VOICE_STANDALONE_TOKEN   32+ chars, [A-Za-z0-9_-]. Clients —
 *                                    including the server's OpenAI-compatible
 *                                    voice provider — send it as a Bearer token.
 *   CC_HAHA_VOICE_STANDALONE_HOST    Bind address. Default 127.0.0.1; set
 *                                    0.0.0.0 only behind TLS/reverse proxy.
 *   CC_HAHA_VOICE_STANDALONE_PORT    Bind port. Default 8787.
 *
 * Entry point: `standaloneMain.ts` (from source with bun; the routes and auth
 * are the ones in `worker.ts`, private `/transcribe` plus OpenAI
 * `/v1/audio/transcriptions`).
 */
import { readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { WorkerConfig } from './protocol.js'
import {
  WORKER_TOKEN_PATTERN,
  createTranscriber,
  loadSherpa,
  startWorkerServer,
  validateWorkerConfig,
} from './worker.js'

export const STANDALONE_ENV = {
  config: 'CC_HAHA_VOICE_STANDALONE_CONFIG',
  token: 'CC_HAHA_VOICE_STANDALONE_TOKEN',
  host: 'CC_HAHA_VOICE_STANDALONE_HOST',
  port: 'CC_HAHA_VOICE_STANDALONE_PORT',
} as const

export const STANDALONE_DEFAULT_HOST = '127.0.0.1'
export const STANDALONE_DEFAULT_PORT = 8787

export interface StandaloneSettings {
  config: WorkerConfig
  token: string
  host: string
  port: number
}

/** Parse and validate the standalone environment. Throws with a pointed message. */
export function parseStandaloneEnv(env: NodeJS.ProcessEnv): StandaloneSettings {
  const rawConfig = env[STANDALONE_ENV.config]?.trim()
  const token = env[STANDALONE_ENV.token]
  if (!rawConfig) throw new Error(`${STANDALONE_ENV.config} is missing (inline WorkerConfig JSON or a file path)`)
  if (!token || !WORKER_TOKEN_PATTERN.test(token)) {
    throw new Error(`${STANDALONE_ENV.token} is missing or too weak (32+ chars of [A-Za-z0-9_-])`)
  }
  const json = rawConfig.startsWith('{') ? rawConfig : readFileSync(rawConfig, 'utf8')
  const config = JSON.parse(json) as WorkerConfig
  validateWorkerConfig(config)
  const host = env[STANDALONE_ENV.host]?.trim() || STANDALONE_DEFAULT_HOST
  const portRaw = env[STANDALONE_ENV.port]?.trim()
  const port = portRaw ? Number(portRaw) : STANDALONE_DEFAULT_PORT
  if (!Number.isSafeInteger(port) || port <= 0 || port > 65_535) {
    throw new Error(`${STANDALONE_ENV.port} must be a port number, got: ${portRaw}`)
  }
  return { config, token, host, port }
}

export interface StandaloneService {
  server: Server
  port: number
  host: string
  close(): Promise<void>
}

/** Load the model and bind the service. The caller owns the process lifetime. */
export async function startStandaloneVoiceService(
  env: NodeJS.ProcessEnv = process.env,
): Promise<StandaloneService> {
  const { config, token, host, port } = parseStandaloneEnv(env)
  const transcribe = createTranscriber(config, loadSherpa(config.runtimeRoot))
  const bound = await startWorkerServer(token, config.maxAudioBytes, transcribe, { host, port })
  return {
    server: bound.server,
    port: bound.port,
    host,
    async close() {
      await new Promise<void>(resolve => {
        bound.server.close(() => resolve())
        // Open keep-alive sockets would otherwise hold close() forever.
        bound.server.closeIdleConnections?.()
      })
    },
  }
}

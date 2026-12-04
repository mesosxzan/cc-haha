/**
 * Cached renderer input budget for `/ws/:sessionId` client messages.
 *
 * The WebSocket `message` handler runs synchronously, but the configured limit
 * lives in user settings (async disk read). We cache the resolved value here so
 * the hot path stays synchronous, and refresh the cache at server startup and
 * whenever the user settings PUT includes `maxMessageSizeMb`.
 *
 * The ceiling matches the Bun frame cap (`maxPayloadLength`, 64 MiB): a client
 * frame larger than that would drop the socket before this handler could send
 * its CLIENT_MESSAGE_TOO_LARGE explanation.
 */
import { SettingsService } from '../services/settingsService.js'

export const DEFAULT_CLIENT_MESSAGE_MAX_BYTES = 50 * 1024 * 1024
export const CLIENT_MESSAGE_LIMIT_MIN_MB = 1
export const CLIENT_MESSAGE_LIMIT_MAX_MB = 64

let cachedMaxBytes = DEFAULT_CLIENT_MESSAGE_MAX_BYTES
const settingsService = new SettingsService()

/** Synchronous accessor for the renderer input budget, in bytes. */
export function getClientMessageMaxBytes(): number {
  return cachedMaxBytes
}

/** Reload the cached budget from user settings. Best-effort. */
export async function refreshClientMessageLimit(): Promise<number> {
  try {
    const mb = await settingsService.getMaxMessageSizeMb()
    cachedMaxBytes = mb === null ? DEFAULT_CLIENT_MESSAGE_MAX_BYTES : mb * 1024 * 1024
  } catch {
    // Keep the previous (or default) value on read failure.
  }
  return cachedMaxBytes
}

/** Test hook: override the cached value directly. */
export function __setClientMessageMaxBytesForTests(value: number): void {
  cachedMaxBytes = value
}

/** Test hook: reset to the built-in default. */
export function __resetClientMessageLimitForTests(): void {
  cachedMaxBytes = DEFAULT_CLIENT_MESSAGE_MAX_BYTES
}
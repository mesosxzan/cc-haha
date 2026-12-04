import type { ClientMessage } from '../types/chat'

/**
 * Default frame budget the local server accepts from a renderer on
 * `/ws/:sessionId`. Mirrors the renderer input budget in
 * `src/server/ws/handler.ts`, which closes the socket (1009) for anything
 * bigger. Pasted images travel inline as data URLs, so large attachments can
 * exceed it. The effective limit is configurable (`maxMessageSizeMb` in user
 * settings); callers pass it in via `selectMessageLimitBytes`.
 */
export const USER_MESSAGE_MAX_BYTES = 50 * 1024 * 1024

export type UserMessageBudgetResult =
  | { ok: true }
  | { ok: false; bytes: number; limit: number }

/**
 * Measures the exact frame the socket would send. UTF-8 needs at most three
 * bytes per UTF-16 code unit, so an ordinary message skips the encoder and
 * only a candidate near the budget pays for the byte count.
 */
export function checkUserMessageBudget(
  message: ClientMessage,
  limitBytes: number = USER_MESSAGE_MAX_BYTES,
): UserMessageBudgetResult {
  const serialized = JSON.stringify(message)
  if (serialized.length * 3 <= limitBytes) return { ok: true }
  const bytes = new TextEncoder().encode(serialized).byteLength
  if (bytes <= limitBytes) return { ok: true }
  return { ok: false, bytes, limit: limitBytes }
}

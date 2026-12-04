import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CLIENT_MESSAGE_LIMIT_MAX_MB,
  DEFAULT_CLIENT_MESSAGE_MAX_BYTES,
  __resetClientMessageLimitForTests,
  __setClientMessageMaxBytesForTests,
  getClientMessageMaxBytes,
  refreshClientMessageLimit,
} from './clientMessageLimitConfig.js'

let tmpDir: string
let originalConfigDir: string | undefined
let originalHome: string | undefined

beforeEach(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), 'client-message-limit-'))
  originalConfigDir = process.env.CLAUDE_CONFIG_DIR
  originalHome = process.env.HOME
  process.env.CLAUDE_CONFIG_DIR = tmpDir
  process.env.HOME = tmpDir
  __resetClientMessageLimitForTests()
})

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  rmSync(tmpDir, { recursive: true, force: true })
  __resetClientMessageLimitForTests()
})

const writeSettings = (settings: Record<string, unknown>) =>
  writeFileSync(path.join(tmpDir, 'settings.json'), JSON.stringify(settings))

test('defaults to the 50 MB built-in budget', () => {
  expect(DEFAULT_CLIENT_MESSAGE_MAX_BYTES).toBe(50 * 1024 * 1024)
  expect(getClientMessageMaxBytes()).toBe(DEFAULT_CLIENT_MESSAGE_MAX_BYTES)
})

test('refresh reads a missing field as the default without rewriting the file', async () => {
  writeSettings({ theme: 'dark' })
  expect(await refreshClientMessageLimit()).toBe(DEFAULT_CLIENT_MESSAGE_MAX_BYTES)
})

test('refresh applies a configured limit in MB', async () => {
  writeSettings({ maxMessageSizeMb: 4 })
  expect(await refreshClientMessageLimit()).toBe(4 * 1024 * 1024)
  expect(getClientMessageMaxBytes()).toBe(4 * 1024 * 1024)
  writeSettings({ maxMessageSizeMb: CLIENT_MESSAGE_LIMIT_MAX_MB })
  expect(await refreshClientMessageLimit()).toBe(64 * 1024 * 1024)
  writeSettings({ maxMessageSizeMb: null })
  expect(await refreshClientMessageLimit()).toBe(DEFAULT_CLIENT_MESSAGE_MAX_BYTES)
})

test.each([0, -1, 1.5, 65, '8', true, {}])('refresh treats invalid value %j as the default', async (value) => {
  writeSettings({ maxMessageSizeMb: value })
  expect(await refreshClientMessageLimit()).toBe(DEFAULT_CLIENT_MESSAGE_MAX_BYTES)
})

test('the test override hook is synchronous and reset restores the default', () => {
  __setClientMessageMaxBytesForTests(1024)
  expect(getClientMessageMaxBytes()).toBe(1024)
  __resetClientMessageLimitForTests()
  expect(getClientMessageMaxBytes()).toBe(DEFAULT_CLIENT_MESSAGE_MAX_BYTES)
})

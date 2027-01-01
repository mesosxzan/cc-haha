/** Entry for the standalone voice service; see standalone.ts for the environment. */
import { startStandaloneVoiceService } from './standalone.js'

try {
  const service = await startStandaloneVoiceService()
  process.stdout.write(`voice service listening on http://${service.host}:${service.port}\n`)
  await new Promise<void>(resolve => {
    process.once('SIGTERM', () => resolve())
    process.once('SIGINT', () => resolve())
  })
  await service.close()
  process.exit(0)
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exit(1)
}

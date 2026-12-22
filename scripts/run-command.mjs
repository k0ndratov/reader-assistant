import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { constants } from 'node:os'

export async function run(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' })
  const interrupt = () => child.kill('SIGINT')
  const terminate = () => child.kill('SIGTERM')
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  try {
    const [code, signal] = await once(child, 'exit')
    if (signal) process.exit(128 + constants.signals[signal])
    return code
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  }
}

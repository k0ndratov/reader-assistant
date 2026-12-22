import { spawn, execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export function sshPaths() {
  const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'reader-assistant/codex/ssh')
  const privateKey = join(directory, 'id_ed25519')
  return { directory, privateKey, publicKey: `${privateKey}.pub` }
}

export async function startSshAgent(keyPath, socketDirectory) {
  const socketPath = join(socketDirectory, 'agent.sock')
  // This foreground agent contains only the repository key, never the user's other keys.
  const agent = spawn('ssh-agent', ['-D', '-a', socketPath, '-P', ''], { stdio: ['ignore', 'ignore', 'pipe'] })
  let failure
  let ended = false
  let stderr = ''
  agent.on('error', error => { failure = error })
  agent.stderr.on('data', data => { stderr = (stderr + data).slice(-2000) })
  const closed = new Promise(resolve => agent.on('close', () => { ended = true; resolve() }))
  let stopping
  function stop() {
    return stopping ??= (async () => {
      if (ended) return
      agent.kill('SIGTERM')
      const timer = setTimeout(() => { if (!ended) agent.kill('SIGKILL') }, 2000)
      timer.unref()
      await closed
      clearTimeout(timer)
    })()
  }
  try {
    let ready = false
    for (let attempt = 0; attempt < 100; attempt++) {
      if (failure) throw failure
      if (ended) throw new Error(`ssh-agent завершился: ${stderr.trim()}`)
      ready = await stat(socketPath).then(value => value.isSocket(), error => {
        if (error.code === 'ENOENT') return false
        throw error
      })
      if (ready) break
      await delay(50)
    }
    if (!ready) throw new Error('ssh-agent не создал сокет за 5 секунд.')
    await exec('ssh-add', [keyPath], {
      env: { ...process.env, SSH_AUTH_SOCK: socketPath, SSH_ASKPASS_REQUIRE: 'never' },
      timeout: 10000,
    })
    return { socketPath, stop }
  } catch (error) {
    await stop()
    throw new Error(`Не удалось запустить SSH-agent для Codex: ${error.message}`)
  }
}

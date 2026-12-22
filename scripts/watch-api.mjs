// Propagate unexpected exits, including errors while importing the API.
import { spawn } from 'node:child_process'
import { watch } from 'node:fs'

let child
let timer
let restarting = false
let stopping = false

const watcher = watch('src', { recursive: true }, () => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (stopping) return
    restarting = true
    child.kill()
  }, 150)
})

function launch() {
  child = spawn(process.execPath, ['--import', '../../scripts/load-api-env.mjs', '--import', 'tsx', 'src/index.ts'], { stdio: 'inherit' })
  child.once('exit', code => {
    clearTimeout(timer)
    if (restarting && !stopping) {
      restarting = false
      launch()
    } else {
      watcher.close()
      process.exitCode = stopping ? 0 : code || 1
    }
  })
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  stopping = true
  child.kill(signal)
})
launch()

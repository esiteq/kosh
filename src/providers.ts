import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { binary, environment } from './isolation.ts'
import { tmpdir } from 'node:os'
import { libraryEnabled, modelFile } from './library.ts'

import { reserve, windows } from './platform.ts'
type Result = { state: string; code?: string }
export const deviceUrl = 'https://auth.openai.com/codex/device'

// Auth belongs to the OS user that runs the agents. Never pass CLI output to HTTP.
export function providers(base: string, changed: () => void, cli = binary) {
  const lock = join(base, 'runner.lock')
  const env = environment(tmpdir())
  let pending: { stop: () => void } | undefined
  let outcome = ''
  let loggingOut = false
  const invoke = (logout = false) =>
    new Promise<string>((resolve) => {
      execFile(
        logout && !windows ? 'flock' : cli,
        logout
          ? windows
            ? ['logout']
            : ['-n', '-E', '73', '-F', lock, cli, 'logout']
          : ['login', 'status'],
        { env, timeout: 8000, maxBuffer: 16384 },
        (err, out, stderr) => {
          if (logout)
            return resolve(
              !err ? 'signedOut' : err.code === 73 ? 'busy' : 'failed',
            )
          resolve(
            !err
              ? 'connected'
              : /not logged in/i.test(out + stderr)
                ? 'signedOut'
                : 'unavailable',
          )
        },
      )
    })
  function login(): Promise<Result> {
    return new Promise((resolve) => {
      const release = windows ? reserve(lock) : undefined
      if (release === null) return resolve({ state: 'busy' })
      const child = spawn(
        windows ? cli : 'flock',
        windows
          ? ['app-server']
          : ['-n', '-E', '73', '-F', lock, cli, 'app-server'],
        { env, stdio: ['pipe', 'pipe', 'ignore'] },
      )
      let loginId = '',
        finished = false
      const send = (data: unknown) =>
        child.stdin.write(JSON.stringify(data) + '\n')
      const timer = setTimeout(() => finish('failed'), 20000)
      function finish(state: string) {
        if (finished) return
        finished = true
        clearTimeout(timer)
        outcome = state
        resolve({ state })
        child.stdin.end()
        child.kill()
      }
      pending = { stop: () => finish('cancelled') }
      child.stdin.on('error', () => {})
      child.on('error', () => finish('failed'))
      child.on('close', (code) => {
        release?.()
        if (!finished) finish(code === 73 ? 'busy' : 'failed')
        pending = undefined
        changed()
      })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        if (finished) return
        try {
          const m = JSON.parse(line)
          if (m.error) return finish('failed')
          if (m.id === 1) {
            send({ method: 'initialized', params: {} })
            send({
              id: 2,
              method: 'account/login/start',
              params: { type: 'chatgptDeviceCode' },
            })
          } else if (m.id === 2 && !loginId) {
            const r = m.result
            if (
              r?.type !== 'chatgptDeviceCode' ||
              r.verificationUrl !== deviceUrl ||
              typeof r.loginId !== 'string' ||
              !r.loginId ||
              typeof r.userCode !== 'string' ||
              !/^[A-Z0-9]{3,8}-[A-Z0-9]{3,8}$/.test(r.userCode)
            )
              return finish('failed')
            loginId = r.loginId
            clearTimeout(timer)
            const expires = setTimeout(() => finish('expired'), 900000)
            child.once('close', () => clearTimeout(expires))
            resolve({ state: 'waiting', code: r.userCode })
          } else if (
            m.method === 'account/login/completed' &&
            loginId &&
            m.params?.loginId === loginId
          ) {
            finish(m.params.success === true ? 'connected' : 'failed')
          }
        } catch {
          finish('failed')
        }
      })
      send({
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'kosh', version: '0.1.0' } },
      })
    })
  }
  return {
    close() {
      pending?.stop()
    },
    async perform(action: string) {
      const local = !libraryEnabled(base)
        ? 'disabled'
        : existsSync(modelFile(base))
          ? 'available'
          : 'missing'
      if (action === 'status')
        return {
          local,
          state: pending ? 'waiting' : loggingOut ? 'busy' : await invoke(),
          outcome,
        }
      if (action === 'cancel' && pending) {
        pending.stop()
        return { state: 'cancelled' }
      }
      if (pending || loggingOut) return { state: 'busy' }
      if (action === 'login') return login()
      if (action === 'logout') {
        const release = windows ? reserve(lock) : undefined
        if (release === null) return { state: 'busy' }
        loggingOut = true
        try {
          outcome = await invoke(true)
          changed()
          return { state: outcome }
        } finally {
          release?.()
          loggingOut = false
        }
      }
      return { state: 'failed' }
    },
  }
}

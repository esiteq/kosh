import { tr } from './i18n.ts'
import { spawnSync } from 'node:child_process'
import { readFileSync, renameSync, writeFileSync, chmodSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

export function manageUser(
  command: string,
  args: string[],
  dir = '/var/lib/orchestra-auth',
) {
  const [name, password] = args
  const path = join(dir, 'users')
  const users = readFileSync(path, 'utf8').split('\n').filter(Boolean)
  if (command === 'list-users') {
    console.log(users.map((line) => line.split(':')[0]).join('\n'))
    return
  }
  if (
    !name ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(name) ||
    args.length > (command === 'add-user' ? 2 : 1)
  )
    throw Error(tr('users.usage_kosh_add_user_login_password'))
  const next = users.filter((line) => !line.startsWith(name + ':'))
  const exists = next.length !== users.length
  if (command === 'add-user') {
    if (
      password !== undefined &&
      (!password.length ||
        /[\r\n]/.test(password) ||
        Buffer.byteLength(password) > 72)
    )
      throw Error(tr('users.use_1_72_bytes_with_no'))
    const interactive = password === undefined && process.stdin.isTTY
    const input = interactive
      ? undefined
      : (password ?? readFileSync(0, 'utf8').replace(/\r?\n$/, ''))
    if (
      input !== undefined &&
      (!input.length || /[\r\n]/.test(input) || Buffer.byteLength(input) > 72)
    )
      throw Error(tr('users.invalid_password'))
    const result = spawnSync(
      '/usr/bin/htpasswd',
      ['-nB', '-C', '11', ...(interactive ? [] : ['-i']), name],
      {
        encoding: 'utf8',
        stdio: [interactive ? 'inherit' : 'pipe', 'pipe', 'inherit'],
        input: input === undefined ? undefined : input + '\n',
      },
    )
    const line = result.stdout?.trim()
    if (
      result.status !== 0 ||
      !line?.startsWith(name + ':$2') ||
      line.includes('\n')
    )
      throw Error(tr('users.could_not_generate_hash'))
    next.push(line)
  } else if (command !== 'remove-user' || !exists)
    throw Error(tr('users.user_not_found'))
  const tmp = join(dir, '.users-' + randomUUID())
  writeFileSync(tmp, next.map((line) => line + '\n').join(''), {
    flag: 'wx',
    mode: 0o600,
  })
  chmodSync(tmp, 0o640)
  renameSync(tmp, path)
  console.log(
    command === 'remove-user'
      ? tr('users.user_removed')
      : exists
        ? tr('users.password_changed')
        : tr('users.user_added'),
    name,
  )
}

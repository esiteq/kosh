import { join, dirname } from 'node:path'
import { homedir, userInfo } from 'node:os'
import { windows, tools } from './platform.ts'
export const binary = windows
  ? join(tools, 'codex', 'bin', 'codex.exe')
  : '/opt/kosh/bin/codex'
const nodeBin = dirname(process.execPath)
export function policy(
  write: boolean,
  repo = join(homedir(), 'projects', 'shelter-of-hope'),
  attachments?: string,
) {
  const access = write ? 'write' : 'read'
  const fs = [
    ...(attachments ? [JSON.stringify(attachments) + '="read"'] : []),
    '":minimal"="read"',
    JSON.stringify(windows ? tools : '/opt/kosh') + '="read"',
    JSON.stringify(windows ? nodeBin : dirname(nodeBin)) + '="read"',
    JSON.stringify(join(repo, '.git')) + '="read"',
    '":workspace_roots"="' + access + '"',
    '":tmpdir"="write"',
  ]
  return [
    ...(windows ? ['-c', 'windows.sandbox="elevated"'] : []),
    '-c',
    'default_permissions="kosh"',
    '-c',
    'permissions.kosh.filesystem={' + fs.join(',') + '}',
    '-c',
    'approval_policy="never"',
    '-c',
    'shell_environment_policy.inherit="core"',
  ]
}
export function environment(tmp: string): NodeJS.ProcessEnv {
  if (windows) {
    const env: NodeJS.ProcessEnv = {
      HOME: homedir(),
      USERPROFILE: homedir(),
      TEMP: tmp,
      TMP: tmp,
      PATH: [
        nodeBin,
        join(tools, 'codex', 'codex-path'),
        process.env.PATH,
      ].join(';'),
      npm_config_cache: join(tmp, 'npm'),
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
    }
    for (const key of [
      'SystemRoot',
      'WINDIR',
      'APPDATA',
      'LOCALAPPDATA',
      'COMSPEC',
      'PATHEXT',
      'USERNAME',
      'ProgramData',
      'ProgramFiles',
      'USERDOMAIN',
      'HOMEDRIVE',
      'HOMEPATH',
    ])
      if (process.env[key]) env[key] = process.env[key]
    return env
  }
  return {
    HOME: homedir(),
    USER: userInfo().username,
    LOGNAME: userInfo().username,
    LANG: 'C.UTF-8',
    SHELL: '/bin/bash',
    PATH: nodeBin + ':/opt/kosh/codex-path:/usr/bin:/bin',
    TMPDIR: tmp,
    npm_config_cache: join(tmp, 'npm'),
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  }
}

// Give Node a regular pipe inside bwrap and retain npm's exit status.
export function checkArguments(args: string[], repo?: string, mobile = false) {
  if (windows) {
    if (mobile) throw Error('Android builds require Linux')
    return [
      ...policy(true, repo),
      'sandbox',
      '--',
      process.execPath,
      join(nodeBin, 'node_modules/npm/bin/npm-cli.js'),
      ...args,
    ]
  }
  return [
    ...policy(true, repo),
    'sandbox',
    '--',
    '/bin/bash',
    '-o',
    'pipefail',
    '-c',
    mobile
      ? 'gradle --offline --no-daemon "$@" 2>&1 | cat'
      : 'npm "$@" 2>&1 | cat',
    'kosh',
    ...args,
  ]
}

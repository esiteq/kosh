import { join, dirname } from 'node:path'
import { homedir, userInfo } from 'node:os'
export const binary = '/opt/kosh/bin/codex'
const nodeBin = dirname(process.execPath)
export function policy(
  write: boolean,
  repo = join(homedir(), 'projects', 'shelter-of-hope'),
) {
  const access = write ? 'write' : 'read'
  const fs = [
    '":minimal"="read"',
    '"/opt/kosh"="read"',
    JSON.stringify(dirname(nodeBin)) + '="read"',
    JSON.stringify(join(repo, '.git')) + '="read"',
    '":workspace_roots"="' + access + '"',
    '":tmpdir"="write"',
  ]
  return [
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
export function environment(tmp: string) {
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

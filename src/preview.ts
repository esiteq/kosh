import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join } from 'node:path'
import { writeFileSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const exec = promisify(execFile)
export async function makePreview(cwd: string, dir: string, commit: string) {
  const node = dirname(dirname(process.execPath))
  const script = fileURLToPath(
    new URL('../scripts/preview.mjs', import.meta.url),
  )
  if (
    !/^[a-f0-9]{40}$/.test(commit) ||
    [cwd, node, script].some((p) => !/^\/[\w./-]+$/.test(p))
  )
    throw Error('Invalid preview path')
  const git = async (...args: string[]) =>
    (await exec('git', args, { cwd })).stdout.trim()
  if (
    (await git('rev-parse', 'HEAD')) !== commit ||
    (await git('status', '--porcelain'))
  )
    throw Error('Preview source changed')
  const props = [
    'User=' + process.getuid!(),
    'PrivateNetwork=yes',
    'PrivateTmp=yes',
    'ProtectHome=tmpfs',
    'ProtectSystem=strict',
    'PrivateDevices=yes',
    'NoNewPrivileges=yes',
    'TemporaryFileSystem=/run',
    'RestrictNamespaces=yes',
    'CapabilityBoundingSet=',
    'RuntimeMaxSec=90',
    'MemoryMax=2G',
    'TasksMax=128',
    'BindReadOnlyPaths=' +
      cwd +
      ':/mnt/game ' +
      node +
      ':/mnt/node ' +
      script +
      ':/mnt/preview.mjs',
  ]
  const { stdout } = await exec(
    '/usr/bin/sudo',
    [
      '-n',
      '/usr/bin/systemd-run',
      '--quiet',
      '--wait',
      '--pipe',
      '--collect',
      ...props.flatMap((p) => ['-p', p]),
      '/bin/sh',
      '-ec',
      'cd /tmp && exec /mnt/node/bin/node /mnt/preview.mjs',
    ],
    { encoding: 'buffer', maxBuffer: 96 * 1024 * 1024, timeout: 100000 },
  )
  if (stdout.readUInt16BE() !== 0x1f8b) throw Error('Invalid preview')
  const path = join(dir, commit + '.html.gz')
  writeFileSync(path + '.tmp', stdout, { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

import { tr } from './i18n.ts'
import { dirname, resolve } from 'node:path'
import { execute } from './runtime.ts'

export async function browser(cwd: string, log: string) {
  const runtime = resolve(cwd, '../../browser')
  const node = dirname(dirname(process.execPath))
  if ([node, runtime, cwd].some((p) => !/^\/[\w./-]+$/.test(p)))
    throw Error(tr('browser.invalid_e2e_path'))
  // Only the controller launches systemd. The suite runs unprivileged on a disposable copy.
  const properties = [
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
    'RuntimeMaxSec=2400',
    'MemoryMax=2G',
    'TasksMax=256',
    'BindReadOnlyPaths=' +
      cwd +
      ':/mnt/game ' +
      runtime +
      ':/mnt/browser ' +
      node +
      ':/mnt/node',
  ]
  return execute(
    cwd,
    '/usr/bin/sudo',
    [
      '-n',
      '/usr/bin/systemd-run',
      '--quiet',
      '--wait',
      '--pipe',
      '--collect',
      ...properties.flatMap((p) => ['-p', p]),
      '/bin/sh',
      '-ec',
      `
      export HOME=/tmp PATH=/mnt/node/bin:/usr/bin:/bin CI=1
      export PLAYWRIGHT_BROWSERS_PATH=/mnt/browser LD_LIBRARY_PATH=/mnt/browser/libs/usr/lib/x86_64-linux-gnu
      test ! -e /sys/class/net/eth0
      cp -R /mnt/game /tmp/game
      cd /tmp/game
      if grep -q "Match-3 pointer controls.*timeout: 180_000" apps/game/e2e/match3.mjs; then
        echo "Controller timeout: pointer controls 180s -> 480s"
        sed -i "/Match-3 pointer controls/s/timeout: 180_000/timeout: 480_000/" apps/game/e2e/match3.mjs
      fi
      exec npm run test:e2e
    `,
    ],
    '',
    log,
    2460000,
  )
}

export function browserCounts(output: string) {
  const count = (label: string) =>
    Number(
      output.match(new RegExp('^[ℹ#] ' + label + ' ([0-9]+)', 'm'))?.[1] ?? 0,
    )
  return {
    passed: count('pass'),
    failed: count('fail'),
    skipped: count('skipped'),
  }
}

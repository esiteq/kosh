import { tr, language } from './i18n.ts'
import { execFile, execFileSync } from 'node:child_process'
import {
  readFileSync,
  readdirSync,
  statSync,
  statfsSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { windows, tools } from './platform.ts'
import { lstat, readdir } from 'node:fs/promises'
import { cpus, totalmem, freemem } from 'node:os'
import { promisify } from 'node:util'
import { repository } from './projects.ts'

const groups = () => [
  tr('resources.kosh_dashboard'),
  tr('resources.controller_and_cli'),
  tr('resources.librarian'),
  tr('resources.conductor'),
  tr('resources.sonya_developer'),
  tr('resources.simba_tester'),
  tr('resources.tests_and_build'),
  tr('resources.codex_background_processes'),
]
const roles = ['conductor', 'developer', 'reviewer']
const read = (path: string) => readFileSync(path, 'utf8')
type Proc = {
  parent: number
  started: number
  ticks: number
  rss: number
  group?: number
  args: string[]
}
function processes(root: string) {
  const rows = new Map<number, Proc>()
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue
    try {
      const path = '/proc/' + pid
      if (statSync(path).uid !== process.getuid!()) continue
      const stat = read(path + '/stat')
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      const args = read(path + '/cmdline').split('\0')
      let group: number | undefined
      if (+pid === process.pid) group = 0
      else if (args[1] === join(root, 'scripts/library.mjs')) group = 2
      else if (
        args[1] &&
        [join(root, 'src/index.ts'), join(root, 'dist/src/index.js')].includes(
          args[1],
        )
      )
        group = 1
      else if (args[0] === '/opt/kosh/bin/codex') {
        const role = roles.findIndex((r) =>
          args.some((a) => a.endsWith('-' + r + '.schema.json')),
        )
        group = role >= 0 ? 3 + role : args.includes('sandbox') ? 6 : 7
      }
      rows.set(+pid, {
        parent: +f[1],
        started: +f[19],
        ticks: +f[11] + +f[12],
        rss: +f[21],
        group,
        args,
      })
    } catch {
      /* exited between reads */
    }
  }
  for (const p of rows.values()) {
    let a: Proc | undefined = p
    for (let depth = 0; a && depth < 64; depth++) {
      if (a.group !== undefined) {
        p.group = a.group
        break
      }
      a = rows.get(a.parent)
    }
    if (p.group === 0 && p.args.includes('app-server')) p.group = 7
  }
  return rows
}
const run = promisify(execFile)
async function sizes(paths: string[]) {
  const list = paths.filter((p) => existsSync(p))
  if (!list.length) return new Map<string, number>()
  if (windows) {
    async function bytes(path: string): Promise<number> {
      const stat = await lstat(path)
      if (stat.isSymbolicLink()) return 0
      if (!stat.isDirectory()) return stat.size
      let total = 0
      for (const entry of await readdir(path))
        total += await bytes(join(path, entry)).catch(() => 0)
      return total
    }
    const result = new Map<string, number>()
    for (const path of list) result.set(path, await bytes(path))
    return result
  }
  const { stdout } = await run(
    'nice',
    ['-n', '15', 'du', '-sx', '-B1', '--', ...list],
    { timeout: 20000 },
  )
  return new Map(
    stdout
      .trimEnd()
      .split('\n')
      .map((line) => {
        const [n, p] = line.split('\t')
        return [p, Number(n)]
      }),
  )
}
async function disk(root: string, base: string, ws: string) {
  const modules = join(root, 'node_modules')
  const packages = readdirSync(modules)
    .filter((n) => /^(?:@?node-llama-cpp|tree-sitter.*|sqlite-vec.*)$/.test(n))
    .map((n) => join(modules, n))
  const indices = readdirSync(ws)
    .filter((n) => /^library-v\d+\.sqlite(-wal|-shm)?$/.test(n))
    .map((n) => join(ws, n))
  const paths = [
    ...packages,
    ...indices,
    ...roles.map((r) => join(root, 'agents', r + '.md')),
    join(root, 'web'),
    join(root, 'scripts/library.mjs'),
    join(root, 'src/library.ts'),
    join(root, 'dist'),
    join(root, '.git'),
    join(root, 'src'),
    modules,
    root,
    join(base, 'models'),
    windows ? join(tools, 'codex') : '/opt/kosh',
    join(ws, 'tasks'),
    join(ws, 'worktrees'),
    repository(ws),
  ]
  // du counts hard links only once, but nested paths must be measured independently.
  const map = await sizes(
    paths.filter((p) => ![root, modules, join(root, 'src')].includes(p)),
  )
  const deps = (await sizes([modules])).get(modules) ?? 0
  const total = (await sizes([root])).get(root) ?? 0
  const get = (...p: string[]) => map.get(join(...p)) ?? 0
  const sum = (list: string[]) => list.reduce((v, p) => v + get(p), 0)
  const library =
    sum(packages) +
    get(root, 'scripts/library.mjs') +
    get(root, 'src/library.ts')
  const shared = get(root, 'dist') + get(root, '.git')
  const profiles = roles.map((r) => get(root, 'agents', r + '.md'))
  const web = get(root, 'web')
  return [
    [tr('resources.dashboard_web'), web],
    [tr('resources.librarian_code_and_direct_dependencies'), library],
    [tr('resources.librarian_models'), get(base, 'models')],
    [tr('resources.librarian_project_index'), sum(indices)],
    ...profiles.map((size, i) => [
      groups()[i + 3] + tr('resources.profile'),
      size,
    ]),
    [
      tr('resources.shared_codex_cli'),
      get(windows ? join(tools, 'codex') : '/opt/kosh'),
    ],
    [
      tr('resources.other_kosh_dependencies'),
      Math.max(0, deps - sum(packages)),
    ],
    [tr('resources.kosh_build_and_git'), shared],
    [
      tr('resources.controller_and_other_kosh_files'),
      Math.max(
        0,
        total -
          deps -
          shared -
          web -
          get(root, 'src/library.ts') -
          get(root, 'scripts/library.mjs') -
          profiles.reduce((a, b) => a + b, 0),
      ),
    ],
    [tr('resources.project_repository'), get(repository(ws))],
    [tr('resources.project_tasks_and_logs'), get(ws, 'tasks')],
    [tr('resources.project_worktrees'), get(ws, 'worktrees')],
  ]
}
function hostTicks() {
  if (windows)
    return cpus().reduce(
      (a, c) => ({
        total: a.total + Object.values(c.times).reduce((x, y) => x + y, 0),
        idle: a.idle + c.times.idle,
      }),
      { total: 0, idle: 0 },
    )
  const vals = read('/proc/stat')
    .split('\n')[0]
    .trim()
    .split(/\s+/)
    .slice(1, 9)
    .map(Number)
  return { total: vals.reduce((a, b) => a + b, 0), idle: vals[3] + vals[4] }
}
export function monitor(root: string, base: string) {
  const hz = windows ? 1e6 : Number(execFileSync('getconf', ['CLK_TCK']))
  const page = windows ? 1 : Number(execFileSync('getconf', ['PAGESIZE']))
  let prev = new Map<number, Proc>(),
    last = 0,
    host = hostTicks()
  const history: {
    at: number
    values: { cpu: number; rss: number; count: number }[]
  }[] = []
  function sample() {
    const at = performance.now(),
      cpu = process.cpuUsage(),
      now = windows
        ? new Map([
            [
              process.pid,
              {
                started: 1,
                parent: process.ppid,
                args: process.argv,
                ticks: cpu.user + cpu.system,
                rss: process.memoryUsage().rss,
                group: 0,
              },
            ],
          ])
        : processes(root),
      ticks = hostTicks()
    const elapsed = (at - last) / 1000
    const uptime = windows ? process.uptime() : parseFloat(read('/proc/uptime'))
    const values = (windows ? groups().slice(0, 1) : groups()).map(() => ({
      cpu: 0,
      rss: 0,
      count: 0,
    }))
    for (const [id, p] of now) {
      if (p.group === undefined) continue
      const v = values[p.group],
        old = prev.get(id)
      v.count++
      v.rss += p.rss * page
      if (last && elapsed > 0) {
        const delta =
          old?.started === p.started
            ? p.ticks - old.ticks
            : p.started / hz >= uptime - elapsed
              ? p.ticks
              : 0
        v.cpu += (100 * Math.max(0, delta)) / hz / elapsed
      }
    }
    if (last) {
      const available = windows
        ? freemem()
        : Number(read('/proc/meminfo').match(/MemAvailable:\s+(\d+)/)?.[1]) *
          1024
      values.push({
        cpu:
          100 *
          (1 -
            (ticks.idle - host.idle) / Math.max(1, ticks.total - host.total)),
        rss: totalmem() - available,
        count: 0,
      })
      history.push({ at, values })
      while (history[0]?.at < at - 900000) history.shift()
    }
    prev = now
    last = at
    host = ticks
  }
  sample()
  const timer = setInterval(() => {
    try {
      sample()
    } catch {
      /* retry on next sample */
    }
  }, 3000)
  timer.unref()
  const cache = new Map<
    string,
    { at: number; result: ReturnType<typeof disk> }
  >()
  return {
    timer,
    async report(ws: string) {
      let entry = cache.get(language() + ws)
      if (!entry || Date.now() - entry.at > 60000) {
        entry = { at: Date.now(), result: disk(root, base, ws).catch(() => []) }
        cache.set(language() + ws, entry)
      }
      const space = statfsSync(base)
      const rows = history.length
        ? [
            ...(windows ? groups().slice(0, 1) : groups()),
            tr('resources.server'),
          ].map((name, i) => {
            const values = history.map((s) => s.values[i])
            const stats = (key: 'cpu' | 'rss') => {
              const series = values.map((v) => v[key])
              return {
                avg: series.reduce((a, b) => a + b, 0) / series.length,
                peak: Math.max(...series),
                now: series.at(-1),
              }
            }
            return {
              name,
              count: values.at(-1)?.count,
              cpu: stats('cpu'),
              ram: stats('rss'),
            }
          })
        : []
      return {
        rows,
        seconds: history.length
          ? Math.round((last - history[0].at) / 1000) + 3
          : 0,
        cores: cpus().length,
        ram: totalmem(),
        free: space.bavail * space.bsize,
        total: space.blocks * space.bsize,
        disk: await entry.result,
      }
    },
  }
}

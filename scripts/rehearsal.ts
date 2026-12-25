import { tr } from '../src/i18n.ts'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { taskSchema } from '../src/model.ts'
import { agent, required, probe, execute } from '../src/runtime.ts'
import { binary, checkArguments } from '../src/isolation.ts'
import { run } from '../src/pipeline.ts'
import { monitored, settings } from '../src/budget.ts'

process.umask(0o077)
const root = resolve(import.meta.dirname, '..')
const dir = mkdtempSync('/tmp/kosh-rehearsal-')
console.log(dir)
const repo = join(dir, 'fixture'),
  cwd = join(dir, 'work')
mkdirSync(join(repo, 'docs'), { recursive: true })
const git = (...args: string[]) => required(repo, 'git', args)
await git('init', '-q', '-b', 'main')
await git('config', 'user.name', 'Kosh Test')
await git('config', 'user.email', 'kosh@example.invalid')
writeFileSync(
  join(repo, 'AGENTS.md'),
  'Temporary isolated integration fixture. No commits by agents. No other changes beyond task. No deployments.',
)
writeFileSync(
  join(repo, 'docs/SHELTER_OF_HOPE_SPEC.md'),
  'Only the word OK on its own line in docs/status.txt indicates success.',
)
writeFileSync(join(repo, 'CHANGELOG.md'), '# Changes\n')
writeFileSync(join(repo, 'docs/status.txt'), 'WAIT\n')
writeFileSync(
  join(repo, 'package.json'),
  JSON.stringify({
    name: 'fixture',
    version: '1.0.0',
    scripts: {
      typecheck: 'node --check verify.js',
      test: 'node --test verify.js',
      build: 'node verify.js',
    },
  }),
)
writeFileSync(
  join(repo, 'verify.js'),
  "require('node:assert/strict').equal(require('node:fs').readFileSync('docs/status.txt','utf8'),'OK\\n')",
)
await required(repo, 'npm', [
  'install',
  '--offline',
  '--ignore-scripts',
  '--package-lock-only',
  '--no-audit',
  '--no-fund',
])
await git('add', '.')
await git('commit', '-qm', 'Initial fixture')
const t = taskSchema.parse({
  id: 'SOH-0000',
  base: await git('rev-parse', 'HEAD'),
  request: tr('rehearsal'),
  phase: 'PENDING',
  fixes: 0,
  attempt: 0,
  checks: [],
  answers: [],
  files: [],
  budget: { caps: settings(resolve(root, '../ai-workspace')) },
})
await run(t, repo, dir, cwd, {
  preflight: () => probe(root),
  ask: (role, t) =>
    monitored(t, dir, (s) => agent(root, dir, cwd, repo)(role, t, s)),
  check: (args, log) =>
    execute(cwd, binary, checkArguments(args, repo), '', log),
})
console.log(t.phase, t.hold, t.checks, t.commit, t.budget)
if (t.phase !== 'COMPLETED') process.exitCode = 1

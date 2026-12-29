import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  appendFileSync,
  rmSync,
} from 'node:fs'
import { required } from '../src/runtime.ts'
import { run, type Runner } from '../src/pipeline.ts'
import { taskSchema, response } from '../src/model.ts'

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-test-'))
  const repo = join(dir, 'repo'),
    cwd = join(dir, 'worktree')
  mkdirSync(repo)
  mkdirSync(join(repo, 'docs'))
  const git = (...args: string[]) => required(repo, 'git', args)
  await git('init', '-q', '-b', 'main')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.invalid')
  for (const file of [
    'AGENTS.md',
    'docs/SHELTER_OF_HOPE_SPEC.md',
    'CHANGELOG.md',
  ])
    writeFileSync(join(repo, file), 'initial')
  writeFileSync(
    join(repo, 'package.json'),
    '{"name":"example","version":"1.0.0"}',
  )
  await required(repo, 'npm', [
    'install',
    '--package-lock-only',
    '--offline',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
  ])
  await git('add', '.')
  await git('commit', '-qm', 'start')
  const t = taskSchema.parse({
    id: 'SOH-0001',
    base: await git('rev-parse', 'HEAD'),
    request: 'Task',
    phase: 'PENDING',
    fixes: 0,
    attempt: 0,
    checks: [],
    answers: [],
    files: [],
  })
  const runner: Runner = {
    preflight: async () => {},
    ask: async (role) => {
      if (role === 'developer') {
        appendFileSync(join(cwd, 'CHANGELOG.md'), '\nchange')
        appendFileSync(join(cwd, 'docs/test.md'), 'test')
      }
      return {
        decision: role === 'reviewer' ? 'approved' : 'ready',
        summary: role,
      }
    },
    check: async () => ({ code: 0, output: '' }),
  }
  return {
    t,
    git,
    runner,
    dir,
    cwd,
    start: () => run(t, repo, dir, cwd, runner),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

test('retries one check and one review, commits only on ai branch', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  let first = true
  f.runner.check = async () => {
    const code = first ? 1 : 0
    first = false
    return { code, output: 'test' }
  }
  f.runner.ask = async (role, t) =>
    role === 'reviewer' && t.fixes === 1
      ? { decision: 'changes', summary: 'fix' }
      : ask(role, t)
  await f.start()
  assert.equal(f.t.phase, 'COMPLETED', f.t.reason)
  assert.equal(f.t.fixes, 2)
  const log = await f.git('show', 'ai/' + f.t.id + ':CHANGELOG.md')
  assert.equal(log.match(/SOH-0001/g)?.length, 1)
  assert.ok(log.startsWith('initial'))
  assert.match(log, /SOH-0001 — developer/)
  assert.equal(await f.git('rev-parse', 'main'), f.t.base)
  assert.equal(await f.git('rev-parse', 'ai/' + f.t.id), f.t.commit)
  assert.deepEqual(f.t.checks, ['typecheck: 0', 'test: 0', 'build: 0'])
})
test('third failed check stops without committing', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  f.runner.check = async () => ({ code: 1, output: 'fail' })
  await f.start()
  assert.equal(f.t.phase, 'FAILED')
  assert.equal(f.t.fixes, 2)
  assert.equal(await f.git('rev-parse', 'ai/' + f.t.id), f.t.base)
})
test('pause and resume after sandbox or quota error', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  f.runner.preflight = async () => {
    throw Error('sandbox')
  }
  await f.start()
  assert.equal(f.t.hold, 'PAUSED')
  assert.equal(f.t.phase, 'PENDING')
  f.runner.preflight = async () => {}
  delete f.t.hold
  writeFileSync(join(f.dir, 'pause'), '')
  await f.start()
  assert.equal(f.t.hold, 'PAUSED')
  delete f.t.hold
  await f.start()
  assert.equal(f.t.phase, 'COMPLETED')
})
test('rejects tree changes during review', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  f.runner.ask = async (role, t) => {
    if (role === 'reviewer')
      appendFileSync(join(f.cwd, 'CHANGELOG.md'), 'unexpected')
    return ask(role, t)
  }
  await f.start()
  assert.equal(f.t.hold, 'PAUSED')
  assert.equal(f.t.commit, undefined)
})
test('invalid reviewer decision cannot authorize a commit', () => {
  assert.throws(() =>
    response('reviewer').parse({ decision: 'ready', summary: 'ok' }),
  )
})

test('quota pauses the active role without consuming a fix', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  f.runner.ask = async (role, t) => {
    if (role === 'developer') throw Error('usage limit')
    return ask(role, t)
  }
  await f.start()
  assert.equal(f.t.phase, 'DEVELOPING')
  assert.equal(f.t.hold, 'PAUSED')
  assert.equal(f.t.fixes, 0)
})
test('outside scope files cannot be committed', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  f.runner.ask = async (role, t) => {
    if (role === 'developer') appendFileSync(join(f.cwd, 'package.json'), ' ')
    return ask(role, t)
  }
  await f.start()
  assert.equal(f.t.hold, 'PAUSED')
  assert.equal(f.t.commit, undefined)
})

test('cancel requested during planning skips the developer', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const calls: string[] = []
  f.runner.ask = async (role) => {
    calls.push(role)
    writeFileSync(join(f.dir, 'cancel'), '{}')
    return { decision: 'ready', summary: role }
  }
  await f.start()
  assert.equal(f.t.phase, 'CANCELLED')
  assert.deepEqual(calls, ['conductor'])
})

function withGameCode(f: Awaited<ReturnType<typeof fixture>>) {
  const ask = f.runner.ask
  f.runner.ask = async (role, t) => {
    if (role === 'developer') {
      mkdirSync(join(f.cwd, 'apps/game/src'), { recursive: true })
      writeFileSync(
        join(f.cwd, 'apps/game/src/main.ts'),
        'export const started = true',
      )
    }
    return ask(role, t)
  }
}

test('browser environment failures pause before review without using a fix, verify stops before AI', async (ctx) => {
  const f = await fixture()
  withGameCode(f)
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  let reviews = 0
  f.runner.ask = async (role, t) => {
    if (role === 'reviewer') reviews++
    return ask(role, t)
  }
  f.runner.browser = async () => ({
    code: 1,
    output: 'listen EPERM 127.0.0.1\nℹ fail 4',
  })
  await f.start()
  assert.equal(f.t.phase, 'TESTING')
  assert.equal(f.t.fixes, 0)
  assert.equal(f.t.hold, 'PAUSED')
  delete f.t.hold
  f.runner.verifyOnly = true
  f.runner.browser = async () => ({
    code: 0,
    output: 'ℹ pass 4\nℹ fail 0\nℹ skipped 0',
  })
  await f.start()
  assert.equal(f.t.phase, 'REVIEWING')
  assert.equal(f.t.hold, 'PAUSED')
  assert.equal(reviews, 0)
  assert.match(f.t.checks.at(-1)!, /Chromium.*"passed":4/)
})
test('browser assertion failures go to developer', async (ctx) => {
  const f = await fixture()
  withGameCode(f)
  ctx.after(f.cleanup)
  f.runner.browser = async () =>
    f.t.fixes
      ? { code: 0, output: '# pass 1' }
      : { code: 1, output: 'AssertionError\n# fail 1' }
  await f.start()
  assert.equal(f.t.fixes, 1)
  assert.equal(f.t.phase, 'COMPLETED')
})

test('game agents can update the root README.md', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  f.runner.ask = async (role, t) => {
    if (role === 'developer')
      writeFileSync(join(f.cwd, 'README.md'), 'Game docs')
    return ask(role, t)
  }
  await f.start()
  assert.equal(f.t.phase, 'COMPLETED', f.t.reason)
  assert.equal(await f.git('show', 'ai/' + f.t.id + ':README.md'), 'Game docs')
})

test('unused level map and docs skip only Chromium and explain the decision', async (ctx) => {
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask
  f.runner.ask = async (role, t) => {
    if (role === 'developer') {
      mkdirSync(join(f.cwd, 'apps/game/src/assets'), { recursive: true })
      writeFileSync(
        join(f.cwd, 'apps/game/src/assets/level-map-01-10.png'),
        'map',
      )
      appendFileSync(
        join(f.cwd, 'docs/SHELTER_OF_HOPE_SPEC.md'),
        'level-map-01-10.png',
      )
    }
    return ask(role, t)
  }
  let calls = 0
  f.runner.browser = async () => {
    calls++
    return { code: 0, output: '# pass 1' }
  }
  await f.start()
  assert.equal(f.t.phase, 'COMPLETED', f.t.reason)
  assert.equal(calls, 0)
  assert.deepEqual(f.t.checks.slice(0, 3), [
    'typecheck: 0',
    'test: 0',
    'build: 0',
  ])
  assert.match(f.t.checks[3], /Chromium skipped|Chromium пропущено/)
})

test('Codex quota checkpoint resumes the same stage without consuming a fix', async (ctx) => {
  const { QuotaPause } = await import('../src/quota.ts')
  const f = await fixture()
  ctx.after(f.cleanup)
  const ask = f.runner.ask,
    when = Date.now() + 60000
  f.runner.ask = async (role, t) => {
    if (role === 'developer') throw new QuotaPause('quota', when)
    return ask(role, t)
  }
  await f.start()
  assert.equal(f.t.hold, 'PAUSED')
  assert.equal(f.t.phase, 'DEVELOPING')
  assert.equal(f.t.quotaRetryAt, when)
  assert.equal(f.t.fixes, 0)
  delete f.t.hold
  delete f.t.reason
  delete f.t.quotaRetryAt
  f.runner.ask = ask
  await f.start()
  assert.equal(f.t.phase, 'COMPLETED', f.t.reason)
})

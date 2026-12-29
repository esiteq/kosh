import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { accountState, QuotaPause, quotaFailure } from '../src/quota.ts'
import { resumeNext, ready, eligible } from '../src/auto-resume.ts'
import { taskSchema, preferencesSchema } from '../src/model.ts'
import { monitored, prepareResume } from '../src/budget.ts'

const now = Date.now(),
  sec = Math.ceil(now / 1000)
const snap = (five = 0, week = 0) => ({
  at: now,
  groups: [
    {
      limitId: 'codex',
      primary: {
        usedPercent: five,
        windowDurationMins: 300,
        resetsAt: sec + 300,
      },
      secondary: {
        usedPercent: week,
        windowDurationMins: 10080,
        resetsAt: sec + 700,
      },
    },
  ],
})
function fixture(ctx: import('node:test').TestContext) {
  const ws = mkdtempSync(join(tmpdir(), 'kosh-auto-'))
  ctx.after(() => rmSync(ws, { recursive: true, force: true }))
  const t = taskSchema.parse({
    id: 'SOH-0001',
    phase: 'DEVELOPING',
    request: 'test',
    base: 'a'.repeat(40),
    checks: [],
    answers: [],
    files: [],
    attempt: 3,
    fixes: 0,
    hold: 'PAUSED',
    quotaRetryAt: now - 1,
    budget: { caps: { five: 90, week: 90 } },
  })
  const dir = join(ws, 'tasks', t.id)
  mkdirSync(dir, { recursive: true })
  const checkpoint = () =>
    writeFileSync(join(dir, 'task.json'), JSON.stringify(t))
  checkpoint()
  const toggle = (autoResume: boolean) =>
    writeFileSync(
      join(ws, 'limits.json'),
      JSON.stringify({ five: 90, week: 90, autoResume }),
    )
  return { ws, t, dir, checkpoint, toggle }
}

test('quota pauses wait for the last reset and preserve task spending', async (ctx) => {
  const { t, dir } = fixture(ctx)
  t.budget!.five = { last: 98, spent: 3, reset: sec + 300 }
  delete t.hold
  delete t.quotaRetryAt
  await assert.rejects(
    monitored(
      t,
      dir,
      async () => assert.fail(),
      async () => snap(100, 100),
    ),
    (e: unknown) => e instanceof QuotaPause && e.retryAt === (sec + 700) * 1000,
  )
  assert.equal(accountState(snap(100)).reset, (sec + 300) * 1000)
  assert.equal(accountState(snap(0, 100)).reset, (sec + 700) * 1000)
  prepareResume(t)
  assert.equal(t.budget?.five?.spent, 3)
})
test('only explicit Codex failures are eligible', () => {
  assert.ok(
    quotaFailure(
      JSON.stringify({
        type: 'turn.failed',
        error: { message: "You've hit your usage limit." },
      }),
    ),
  )
  assert.ok(
    quotaFailure(
      JSON.stringify({ type: 'error', code: 'usage_limit_reached' }),
    ),
  )
  for (const type of ['tool_call', 'item.completed', 'turn.completed'])
    assert.ok(
      !quotaFailure(JSON.stringify({ type, message: 'usage limit exceeded' })),
    )
  assert.ok(!quotaFailure('{"type":"error","message":"429 transient error"}'))
})
test('task budgets keep only numeric caps when auto resume is disabled', async (ctx) => {
  const { ws, toggle } = fixture(ctx)
  toggle(false)
  const { settings, preferences } = await import('../src/budget.ts')
  assert.deepEqual(settings(ws), { five: 90, week: 90 })
  assert.equal(preferences(ws).autoResume, false)
})
test('persistent queue checks fresh telemetry and launches at most one project per pass', async (ctx) => {
  const a = fixture(ctx),
    b = fixture(ctx),
    projects = [a.ws, b.ws]
  const launched: string[] = []
  const launch = async (ws: string) => launched.push(ws)
  await resumeNext(projects, launch, async () => snap(100))
  await resumeNext(projects, launch, async () => snap(0, 100))
  await resumeNext(projects, launch, async () => ({ at: now, groups: [] }))
  await resumeNext(projects, launch, async () => ({
    ...snap(),
    at: now - 2000,
  }))
  assert.deepEqual(launched, [])
  await resumeNext(projects, launch, async () => snap())
  assert.deepEqual(launched, [a.ws])
  a.toggle(false)
  await resumeNext(projects, launch, async () => snap())
  assert.deepEqual(launched, projects)
  assert.equal(
    await ready(b.ws, b.t, async () => {
      b.toggle(false)
      return snap()
    }),
    false,
  )
  assert.ok(
    !preferencesSchema.safeParse({ five: 90, week: 90, autoResume: 'yes' })
      .success,
  )
})
test('manual pauses, input, future reset, budget cap and cancellation stay on hold', async (ctx) => {
  const { ws, t, dir } = fixture(ctx)
  assert.ok(eligible(ws, t))
  assert.ok(!eligible(ws, { ...t, quotaRetryAt: undefined }))
  assert.ok(!eligible(ws, { ...t, hold: 'NEEDS_INPUT' }))
  assert.ok(!eligible(ws, { ...t, phase: 'CANCELLED' }))
  assert.ok(!eligible(ws, { ...t, quotaRetryAt: now + 60000 }))
  t.budget!.five = { last: 100, spent: 90, reset: sec + 300 }
  assert.ok(!eligible(ws, t))
  delete t.budget!.five
  for (const file of ['pause', 'cancel']) {
    writeFileSync(join(dir, file), '')
    assert.ok(!eligible(ws, t))
    rmSync(join(dir, file))
  }
})

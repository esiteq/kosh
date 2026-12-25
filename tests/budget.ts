import { useUkrainian } from './locale-fixture.ts'
useUkrainian()
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { taskSchema, settingsSchema } from '../src/model.ts'
import { checkBudget, measure, monitored, settings } from '../src/budget.ts'
import { execute } from '../src/runtime.ts'
const task = () =>
  taskSchema.parse({
    id: 'SOH-0001',
    base: '0'.repeat(40),
    request: 'test',
    phase: 'DEVELOPING',
    checks: [],
    answers: [],
    files: [],
    attempt: 1,
    fixes: 0,
    budget: { caps: { five: 10, week: 2 } },
  })
const snap = (five: number, week = 5, at = 0, reset = 300) => ({
  at,
  groups: [
    {
      limitId: 'codex',
      primary: { windowDurationMins: 300, usedPercent: five, resetsAt: reset },
      secondary: {
        windowDurationMins: 10080,
        usedPercent: week,
        resetsAt: 1000,
      },
    },
  ],
})
test('absolute percentage point cap and weekly precedence', () => {
  const t = task()
  measure(t, snap(40))
  measure(t, snap(49, 6))
  checkBudget(t)
  measure(t, snap(49, 7))
  assert.throws(() => checkBudget(t), /тиждень/)
})
test('reset preserves measured usage and rejects missing telemetry', () => {
  const t = task()
  measure(t, snap(80))
  measure(t, snap(88))
  measure(t, snap(2, 5, 301000, 600))
  assert.equal(t.budget?.five?.spent, 10)
  assert.throws(() => checkBudget(t), /5 год/)
  assert.throws(() => measure(t, { at: 0, groups: [] }))
  for (const five of [-1, 0.5, 101])
    assert.throws(() => settingsSchema.parse({ five, week: 0 }))
})
test('monitor stops a running command and blocks resume at cap', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'orch-budget-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const t = task()
  let calls = 0
  const read = async () => snap(calls++ === 0 ? 10 : 20)
  await assert.rejects(
    monitored(
      t,
      dir,
      (s) => execute(dir, 'sleep', ['3'], '', undefined, 5000, s),
      read,
      30,
    ),
    /вичерпано/,
  )
  await assert.rejects(
    monitored(t, dir, async () => assert.fail(), read),
    /вичерпано/,
  )
  assert.equal(calls, 2)
})
test('idle use excluded and zero disables checks', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'orch-budget-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const t = task()
  const points = [3, 6, 25, 26]
  for (let i = 0; i < 2; i++)
    await monitored(
      t,
      dir,
      async () => true,
      async () => snap(points.shift()!),
    )
  assert.equal(t.budget?.five?.spent, 4)
  t.budget!.caps = { five: 0, week: 0 }
  await monitored(
    t,
    dir,
    async () => true,
    async () => assert.fail(),
  )
})

test('resume adds only authorized points and excludes quota used while paused', async (ctx) => {
  const { prepareResume } = await import('../src/budget.ts')
  const dir = mkdtempSync(join(tmpdir(), 'orch-extend-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const t = task()
  measure(t, snap(24))
  measure(t, snap(34, 6))
  t.hold = 'PAUSED'
  t.budget!.active = true
  const extra = { attempt: 1, five: 5, week: 0 }
  assert.throws(() => prepareResume(t))
  assert.throws(() => prepareResume(t, { ...extra, attempt: 0 }))
  assert.throws(() => prepareResume(t, { ...extra, week: 1 }))
  assert.throws(() => prepareResume(t, { ...extra, five: 91 }))
  assert.equal(t.budget!.caps.five, 10)
  prepareResume(t, extra)
  assert.throws(() => prepareResume(t, extra))
  const points = [69, 70]
  await monitored(
    t,
    dir,
    async () => true,
    async () => snap(points.shift()!, 10),
  )
  assert.deepEqual(t.budget!.caps, { five: 15, week: 2 })
  assert.equal(t.budget!.five!.spent, 11)
  assert.equal(t.budget!.week!.spent, 1)
  assert.equal(taskSchema.parse(t).budget!.extensions?.length, 1)
})
test('both exhausted limits need independent increases, including overshoot', async () => {
  const { prepareResume } = await import('../src/budget.ts')
  const t = task()
  t.hold = 'PAUSED'
  measure(t, snap(10))
  measure(t, snap(22, 7))
  assert.throws(() => prepareResume(t, { attempt: 1, five: 5, week: 0 }))
  assert.throws(() => prepareResume(t, { attempt: 1, five: 2, week: 5 }))
  prepareResume(t, { attempt: 1, five: 3, week: 10 })
  assert.deepEqual(t.budget!.caps, { five: 13, week: 12 })
  checkBudget(t)
})

test('new tasks default to 90 percent for both windows', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-defaults-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(settings(dir), { five: 90, week: 90 })
})

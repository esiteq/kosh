import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  appendFileSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { summary, sessions, history } from '../src/metrics.ts'
test('Vitest counts include failed and skipped', () => {
  assert.deepEqual(summary('Tests  2 failed | 248 passed | 1 skipped (251)'), {
    passed: 248,
    failed: 2,
    skipped: 1,
  })
  assert.equal(summary('no results'), undefined)
})
test('incremental token totals, no double count or partial line', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-stats-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'sessions'))
  const file = join(dir, 'sessions/a.jsonl'),
    now = Date.now()
  const row = (n: number, time: number) =>
    JSON.stringify({
      timestamp: new Date(time).toISOString(),
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: {
            total_tokens: n,
            input_tokens: n - 2,
            output_tokens: 2,
            cached_input_tokens: 1,
          },
        },
      },
    })
  writeFileSync(
    file,
    row(10, now - 6 * 3600000) + '\n' + row(10, now) + '\n' + row(18, now),
  )
  assert.equal(sessions(dir, now).all.total, 10)
  appendFileSync(file, '\n')
  assert.equal(sessions(dir, now).five.total, 8)
  assert.equal(sessions(dir, now).all.total, 18)
})
test('role usage excludes unrelated JSONL and keeps attempt history', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-history-')),
    id = 'SOH-0001'
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, id))
  const save = (file: string, data: unknown) =>
    writeFileSync(join(dir, id, file), JSON.stringify(data) + '\n')
  save('task.json', {
    id,
    base: '0'.repeat(40),
    request: 'test',
    phase: 'FAILED',
    checks: [],
    answers: [],
    files: [],
    attempt: 2,
    fixes: 2,
  })
  save('1-developer.jsonl', {
    type: 'turn.completed',
    usage: { input_tokens: 100, cached_input_tokens: 75, output_tokens: 30 },
  })
  save('checks.jsonl', { name: 'test', code: 1, attempt: 2 })
  const h = history(dir)
  assert.equal(h.tasks[0].total.total, 130)
  assert.equal(h.tasks[0].roles.developer.cached, 75)
  assert.equal(h.tasks[0].checks[0].code, 1)
})

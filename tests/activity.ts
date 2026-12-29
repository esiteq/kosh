import { useUkrainian } from './locale-fixture.ts'
useUkrainian()
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  cpSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import {
  activity,
  action,
  commandSchema,
  control,
  live,
  commits,
} from '../src/activity.ts'
import { required } from '../src/runtime.ts'
test('log excludes shell arguments, output and internal reasoning', () => {
  const line = (item: object) =>
    action(JSON.stringify({ type: 'item.completed', item }))
  assert.equal(
    line({
      type: 'command_execution',
      command: 'git diff secret',
      aggregated_output: 'secret',
      exit_code: 0,
    }),
    'git diff · код 0',
  )
  assert.equal(line({ type: 'reasoning', text: 'private' }), undefined)
  assert.equal(action('{"type":'), undefined)
  assert.equal(
    commandSchema.safeParse({ action: 'run', id: '../test' }).success,
    false,
  )
  assert.equal(
    commandSchema.safeParse({ action: 'add', request: ' ', head: true })
      .success,
    false,
  )
})
async function projectFixture(ctx: import('node:test').TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-web-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'ai-orchestra'),
    workspace = join(dir, 'ai-workspace'),
    repo = join(dir, 'shelter-of-hope')
  mkdirSync(repo)
  mkdirSync(root)
  cpSync('src', join(root, 'src'), { recursive: true })
  cpSync('package.json', join(root, 'package.json'))
  symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'))
  const git = (...args: string[]) => required(repo, 'git', args)
  await git('init', '-q', '-b', 'main')
  await git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.org',
    'commit',
    '-qm',
    'Initial',
    '--allow-empty',
  )
  writeFileSync(join(repo, 'local'), 'do not change')
  const request = 'Символи "$HOME" та <script> не виконуються'
  return { root, workspace, repo, request }
}
test('Codex stdin reaches the dashboard without executing the request', async (ctx) => {
  const { root, workspace, request } = await projectFixture(ctx)
  const cli = ['src/index.ts', '--project=shelter-of-hope', 'add', '--codex']
  await assert.rejects(required(root, process.execPath, cli, '  '))
  const text = request + '\nДругий рядок'
  await required(root, process.execPath, cli, text)
  const state = await live(workspace, null)
  assert.equal(state.detail?.origin, 'codex')
  assert.equal(state.detail?.request, text)
  assert.equal(state.detail?.phase, 'PENDING')
  await assert.rejects(required(root, process.execPath, cli, text))
})

test('real CLI in an isolated project handles dirty HEAD, duplicate submission, journal and cancellation', async (ctx) => {
  const { root, workspace, repo, request } = await projectFixture(ctx)
  const { id } = await control(root, workspace, {
    action: 'add',
    request,
    head: false,
    attachments: [{ name: 'Опис.md', data: Buffer.from('текст').toString('base64') }],
  })
  assert.equal(id, 'SOH-0001')
  await assert.rejects(
    control(root, workspace, { action: 'add', request, head: true }),
  )
  const state = await live(workspace, null)
  assert.deepEqual(state.detail?.sourceFiles, ['local'])
  assert.equal(state.detail?.request, request)
  assert.equal(state.detail?.origin, 'web')
  assert.equal(state.detail?.attachments?.[0].name, 'Опис.md')
  assert.ok(!JSON.stringify(state).includes(Buffer.from('текст').toString('base64')))
  assert.equal(state.detail?.agents.length, 3)
  assert.equal((await commits(repo))[0].subject, 'Initial')
  const d = join(workspace, 'tasks', id)
  writeFileSync(
    join(d, '3-conductor.jsonl'),
    JSON.stringify({
      type: 'item.completed',
      item: { type: 'agent_message', text: 'план' },
    }) + '\n',
  )
  writeFileSync(
    join(d, '3-conductor.json'),
    JSON.stringify({ decision: 'ready', summary: 'план' }),
  )
  assert.equal(activity(d, false).agents[0].state, 'Готово')
  assert.ok(activity(d, false).entries.some((e) => e.text === 'план'))
  writeFileSync(
    join(d, '3-conductor.timing.json'),
    JSON.stringify({ startedAt: 1000, stoppedAt: 4000 }),
  )
  writeFileSync(
    join(d, '5-conductor.timing.json'),
    JSON.stringify({ startedAt: 8000, stoppedAt: 9000 }),
  )
  const a = activity(d, false, true).agents[0]
  assert.deepEqual(
    [a.startedAt, a.stoppedAt, a.elapsed, a.count],
    [1000, 9000, 4000, 2],
  )
  await control(root, workspace, { action: 'cancel', id })
  assert.equal(activity(d, false).phase, 'CANCELLED')
  await assert.rejects(control(root, workspace, { action: 'run', id }))
})

test('review requests are historical after a fix, including interrupted follow-up', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-rounds-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (name: string, value: unknown) =>
    writeFileSync(join(dir, name + '.json'), JSON.stringify(value))
  const task = {
    id: 'SOH-0001',
    phase: 'DEVELOPING',
    attempt: 7,
    base: '0'.repeat(40),
    request: 'fix',
    checks: [],
    answers: [],
    files: [],
    fixes: 1,
  }
  const reply = (prefix: string, decision: string, summary: string) => {
    put(prefix + '.timing', { startedAt: 1, stoppedAt: 2 })
    put(prefix, { decision, summary })
  }
  const reviewer = (running = false) =>
    activity(dir, running, true).agents.find((a) => a.role === 'reviewer')!
  put('task', task)
  reply('6-reviewer', 'changes', 'Fix animation')
  assert.equal(reviewer().state, 'Передано на доопрацювання')
  reply('9-developer', 'ready', 'Changed timing')
  put('task', { ...task, phase: 'TESTING', attempt: 10 })
  assert.equal(reviewer().state, 'Очікує повторної перевірки')
  put('task', { ...task, phase: 'REVIEWING', attempt: 11 })
  assert.equal(reviewer(true).state, 'Перевіряє повторно')
  put('11-reviewer.timing', { startedAt: 3, stoppedAt: 4 })
  writeFileSync(join(dir, '11-reviewer.json'), '')
  put('task', { ...task, phase: 'REVIEWING', attempt: 11, hold: 'PAUSED' })
  assert.equal(reviewer().state, 'Пауза повторної перевірки')
  assert.equal(reviewer().reviews?.[0].revision, 'Changed timing')
  assert.equal(reviewer().reviews?.length, 1)
  reply('12-reviewer', 'approved', 'OK')
  put('task', { ...task, phase: 'COMPLETED', attempt: 13 })
  assert.equal(reviewer().state, 'Схвалено')
  assert.equal(reviewer().reviews?.length, 2)
})

test('progress only counts complete test results and excludes raw log lines', async () => {
  const { testProgress } = await import('../src/activity.ts')
  assert.deepEqual(
    testProgress(
      'private command\n✔ first (2ms)\n✖ second (3ms)\n✔ partial',
    ),
    { passed: 1, failed: 1, skipped: 0, last: '✖ second' },
  )
})

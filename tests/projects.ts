import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  cpSync,
  symlinkSync,
  appendFileSync,
} from 'node:fs'
import {
  createProject,
  selectProject,
  repository,
  listProjects,
} from '../src/projects.ts'
import { control, live } from '../src/activity.ts'
import { execute, required } from '../src/runtime.ts'
import { run } from '../src/pipeline.ts'
import { taskSchema } from '../src/model.ts'

test('project creation, protected paths, isolated CLI, edit and full local pipeline', async (ctx) => {
  const dir = mkdtempSync('/tmp/kosh-project-')
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'ai-orchestra'),
    base = join(dir, 'ai-workspace')
  mkdirSync(base)
  mkdirSync(root)
  cpSync('src', join(root, 'src'), { recursive: true })
  cpSync('package.json', join(root, 'package.json'))
  symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'))
  const id = createProject(base, 'Мій проєкт', 'Початок')
  assert.equal(id, 'miy-proyekt')
  assert.throws(() => createProject(base, 'Мій проєкт', 'Повтор'))
  assert.throws(() => createProject(base, '../foo', 'x'))
  assert.throws(() => selectProject(base, '..'))
  assert.throws(() => createProject(base, 'AI Orchestra', 'x'))
  const ws = selectProject(base, id)
  const repo = repository(ws)
  assert.equal(repo, join(dir, id))
  const second = selectProject(base, createProject(base, 'Second', 'Other'))
  assert.equal(listProjects(ws).projects.length, 2)
  const edit = (revision: number) =>
    execute(
      root,
      process.execPath,
      ['src/index.ts', '--project=' + id, 'edit-project'],
      JSON.stringify({
        action: 'edit',
        description: 'Нове завдання',
        revision,
      }),
    )
  assert.equal((await edit(1)).code, 0)
  assert.notEqual((await edit(1)).code, 0)
  assert.equal((await live(ws, null)).detail?.request, 'Нове завдання')
  assert.equal((await live(second, null)).detail?.request, 'Other')
  const d = join(ws, 'tasks', 'SOH-0001'),
    cwd = join(ws, 'worktrees', 'SOH-0001')
  const t = taskSchema.parse(
    JSON.parse(readFileSync(join(d, 'task.json'), 'utf8')),
  )
  await run(t, repo, d, cwd, {
    generic: true,
    preflight: async () => {},
    ask: async (role) => {
      if (role === 'developer') {
        appendFileSync(join(cwd, 'src/index.js'), 'export const answer = 42\n')
        appendFileSync(join(cwd, 'CHANGELOG.md'), 'Updated\n')
      }
      return {
        decision: role === 'reviewer' ? 'approved' : 'ready',
        summary: role,
      }
    },
    check: (args, log) => execute(cwd, 'npm', args, '', log),
  })
  assert.equal(t.phase, 'COMPLETED', t.reason)
  assert.equal(t.checks.length, 3)
  await control(root, ws, { action: 'approve', id: t.id, commit: t.commit })
  assert.equal((await live(ws, null)).approved, t.commit)
  assert.equal(await required(repo, 'git', ['status', '--porcelain']), '')
  assert.equal(JSON.parse((await edit(2)).output).updated, false)
  assert.equal(
    (await control(root, ws, { action: 'add', request: 'Next', head: false }))
      .id,
    'SOH-0002',
  )
  assert.equal((await live(ws, null)).detail?.base, t.commit)
  await control(root, ws, { action: 'cancel', id: 'SOH-0002' })
  assert.equal((await live(second, null)).detail?.phase, 'PENDING')
})

test('fresh install selects a generic demo without a private game repository', async (ctx) => {
  const parent = mkdtempSync('/tmp/kosh-public-test-')
  ctx.after(() => rmSync(parent, { recursive: true, force: true }))
  const base = join(parent, 'ai-workspace')
  mkdirSync(base)
  const id = createProject(base, 'KOSH Demo', 'Demo')
  appendFileSync(join(base, 'default-project'), id + '\n')
  const { defaultProject } = await import('../src/projects.ts')
  const ws = selectProject(base, defaultProject(base))
  assert.deepEqual(
    listProjects(ws).projects.map((p) => p.id),
    [id],
  )
  appendFileSync(join(base, 'default-project'), '../outside')
  assert.throws(() => defaultProject(base))
})

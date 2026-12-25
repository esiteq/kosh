import { useUkrainian } from './locale-fixture.ts'
useUkrainian()
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createProject, selectProject, repository } from '../src/projects.ts'
import { rollback } from '../src/rollback.ts'
import { save } from '../src/runtime.ts'
import { activity } from '../src/activity.ts'
import { history } from '../src/metrics.ts'
function fixture(ctx: TestContext, draft = false) {
  const dir = mkdtempSync('/tmp/kosh-undo-')
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const base = join(dir, 'ai-workspace')
  mkdirSync(base)
  const ws = selectProject(base, createProject(base, 'Undo', 'test'))
  const repo = repository(ws),
    id = 'SOH-0001',
    tree = join(ws, 'worktrees', id),
    taskDir = join(ws, 'tasks', id),
    file = join(taskDir, 'task.json')
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  const task = JSON.parse(readFileSync(file, 'utf8'))
  git(repo, 'worktree', 'add', '-b', 'ai/' + id, tree)
  writeFileSync(join(tree, 'src/index.js'), 'export const n=1\n')
  if (draft) task.phase = 'CANCELLED'
  else {
    git(tree, 'commit', '-am', 'Test')
    task.commit = git(tree, 'rev-parse', 'HEAD')
    task.phase = 'COMPLETED'
  }
  save(file, task)
  const undo = (token?: string) => rollback(ws, id, token)
  return { ws, id, tree, repo, git, task, undo, taskDir }
}
test('isolated rollback preserves dirty main, audit and prevents replay', (ctx) => {
  const { ws, tree, repo, git, task, undo, taskDir } = fixture(ctx)
  writeFileSync(join(repo, 'local'), 'keep')
  const { token } = undo()
  assert.equal(git(tree, 'rev-parse', 'HEAD'), task.commit)
  assert.throws(() => undo('wrong'))
  undo(token)
  assert.equal(
    git(tree, 'diff', '--name-only', task.base, 'HEAD'),
    'CHANGELOG.md',
  )
  assert.match(git(tree, 'show', 'HEAD:CHANGELOG.md'), /SOH-0001 — Відкочено/)
  assert.equal(readFileSync(join(repo, 'local'), 'utf8'), 'keep')
  assert.equal(history(join(ws, 'tasks')).tasks[0].status, 'ROLLED_BACK')
  assert.equal(
    activity(taskDir, false).rollback?.reverse,
    git(tree, 'rev-parse', 'HEAD'),
  )
  assert.throws(() => undo(token))
})
test('merged rollback preserves unrelated later commits, rejects stale preview and dirty target', (ctx) => {
  const { repo, git, task, undo } = fixture(ctx)
  git(repo, 'merge', '--ff-only', task.commit)
  const { token } = undo()
  writeFileSync(join(repo, 'later'), 'keep')
  assert.throws(() => undo(), /незбережені/)
  git(repo, 'add', 'later')
  git(repo, 'commit', '-m', 'Later')
  assert.throws(() => undo(token), /змінився/)
  undo(undo().token)
  assert.equal(readFileSync(join(repo, 'later'), 'utf8'), 'keep')
  assert.equal(git(repo, 'show', 'HEAD:src/index.js'), 'export {}')
})
test('conflict leaves target clean and unchanged', (ctx) => {
  const { repo, git, task, undo } = fixture(ctx)
  git(repo, 'merge', '--ff-only', task.commit)
  writeFileSync(join(repo, 'src/index.js'), 'export const n=2\n')
  git(repo, 'commit', '-am', 'Conflict')
  const head = git(repo, 'rev-parse', 'HEAD')
  assert.throws(() => undo(undo().token), /Конфлікт/)
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head)
  assert.equal(git(repo, 'status', '--porcelain'), '')
})
test('cancelled draft is archived intact', (ctx) => {
  const { ws, id, undo } = fixture(ctx, true)
  undo(undo().token)
  assert.equal(
    readFileSync(join(ws, 'archive', id, 'src/index.js'), 'utf8'),
    'export const n=1\n',
  )
})

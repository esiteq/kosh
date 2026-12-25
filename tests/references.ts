import { useUkrainian } from './locale-fixture.ts'
useUkrainian()
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { createProject, repository, selectProject } from '../src/projects.ts'
import {
  acceptHead,
  approve,
  approved,
  catalog,
  readReference,
} from '../src/references.ts'
import { historyContext, writeEntry } from '../src/changelog.ts'
import { rollback } from '../src/rollback.ts'
import { save } from '../src/runtime.ts'
test('approved snapshots preserve previous art and code, reject stale tasks and roll back selectively', (ctx) => {
  const dir = mkdtempSync('/tmp/kosh-refs-')
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'ai-workspace')
  mkdirSync(root)
  const ws = selectProject(root, createProject(root, 'Studio', 'Paint'))
  const repo = repository(ws),
    start = approved(repo)
  const file = join(ws, 'tasks', 'SOH-0001', 'task.json')
  const task = JSON.parse(readFileSync(file, 'utf8'))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  const art = 'src/hero.png',
    code = 'src/index.js'
  function change(
    id: string,
    path: string,
    content: string,
    base = approved(repo),
  ) {
    git('switch', '--quiet', '--detach', base)
    writeFileSync(join(repo, path), content)
    writeEntry(repo, base, id, 'Зміна ' + content)
    git('add', path, 'CHANGELOG.md')
    git('commit', '-qm', id)
    const commit = git('rev-parse', 'HEAD')
    const data = join(ws, 'tasks', id)
    mkdirSync(data, { recursive: true })
    save(join(data, 'task.json'), {
      ...task,
      id,
      phase: 'COMPLETED',
      base,
      commit,
      tree: git('rev-parse', 'HEAD^{tree}'),
    })
    git('switch', '--quiet', 'main')
    return commit
  }
  const a = change('SOH-0001', art, 'original')
  assert.equal(approved(repo), start)
  assert.throws(() => readReference(repo, art, a))
  approve(ws, 'SOH-0001', a)
  const b = change('SOH-0002', art, 'updated')
  approve(ws, 'SOH-0002', b)
  const stale = change('SOH-0003', art, 'old', a)
  assert.throws(() => approve(ws, 'SOH-0003', stale))
  const c = change('SOH-0004', code, 'export const n=2')
  approve(ws, 'SOH-0004', c)
  assert.equal(git('show', approved(repo) + ':' + art), 'updated')
  assert.deepEqual(
    catalog(repo, art).versions?.map((v) => v.commit),
    [b, a],
  )
  assert.equal(readReference(repo, code, c).text, 'export const n=2')
  assert.throws(() => readReference(repo, art, stale))
  const { token } = rollback(ws, 'SOH-0002')
  rollback(ws, 'SOH-0002', token)
  assert.equal(git('show', approved(repo) + ':' + art), 'original')
  assert.equal(git('show', approved(repo) + ':' + code), 'export const n=2')
  const context = historyContext(repo, approved(repo))
  assert.match(context.changelog, /SOH-0002 — Зміна updated/)
  assert.match(context.changelog, /SOH-0002 — Відкочено/)
  assert.match(context.changelog, /SOH-0004 — Зміна export const n=2/)
  assert.doesNotMatch(context.changelog, /SOH-0003/)
  assert.match(context.recentCommits, /Revert SOH-0002/)
  assert.equal(git('rev-parse', 'HEAD'), start)
  assert.throws(() => acceptHead(ws, approved(repo), start))
  git('merge', '--ff-only', approved(repo))
  git('mv', art, 'src/portrait.png')
  git('commit', '-qm', 'Rename')
  const head = git('rev-parse', 'HEAD')
  acceptHead(ws, approved(repo), head)
  assert.equal(approved(repo), head)
  assert.equal(
    readReference(repo, 'src/portrait.png', a).image,
    'data:image/png;base64,' + Buffer.from('original').toString('base64'),
  )
})

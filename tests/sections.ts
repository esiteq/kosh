import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createProject, repository, selectProject } from '../src/projects.ts'
import {
  approve,
  approved,
  acceptHead,
  catalog,
  readReference,
} from '../src/references.ts'
import { artHistory, pastArt, replaceArt, taskReport } from '../src/sections.ts'
import { rollback } from '../src/rollback.ts'
test('design history distinguishes draft, approval and rollback; reports are task scoped', (ctx) => {
  const dir = mkdtempSync('/tmp/kosh-graphics-')
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, 'ai-workspace')
  mkdirSync(root)
  const ws = selectProject(root, createProject(root, 'Studio', 'Paint'))
  const repo = repository(ws),
    start = approved(repo)
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  const path = 'src/hero.svg',
    id = 'SOH-0002',
    taskDir = join(ws, 'tasks', id)
  const svg = (fill: string) =>
    '<svg xmlns="http://www.w3.org/2000/svg"><circle fill="' +
    fill +
    '"/></svg>'
  writeFileSync(join(repo, path), svg('blue'))
  git('add', path)
  git('commit', '-qm', 'Initial art')
  const base = git('rev-parse', 'HEAD')
  acceptHead(ws, start, base)
  const input = {
    base,
    path,
    content: Buffer.from(svg('red')).toString('base64'),
  }
  for (const wrong of [
    { path: 'src/index.js' },
    { path: '../hero.svg' },
    { base: start },
    { content: Buffer.from('<svg onload="bad()"/>').toString('base64') },
  ]) {
    assert.throws(() => replaceArt(ws, id, { ...input, ...wrong }))
  }
  replaceArt(ws, id, input)
  const t = JSON.parse(readFileSync(join(taskDir, 'task.json'), 'utf8'))
  assert.equal(approved(repo), base)
  assert.equal(artHistory(repo).length, 2)
  assert.equal(
    pastArt(repo, path, t.commit).image,
    'data:image/svg+xml;base64,' + input.content,
  )
  assert.throws(() => pastArt(repo, 'src/index.js', t.commit))
  assert.match(taskReport(ws, id, null).text, /hero.svg/)
  writeFileSync(join(taskDir, '3-test.log'), 'FAIL token=demo-secret')
  assert.throws(() => taskReport(ws, id, '../other'))
  assert.doesNotMatch(taskReport(ws, id, '3-test').text, /demo-secret/)
  approve(ws, id, t.commit)
  assert.equal(catalog(repo, path).versions?.length, 2)
  assert.equal(
    readReference(repo, path, t.commit).image,
    pastArt(repo, path, t.commit).image,
  )
  rollback(ws, id, rollback(ws, id).token)
  assert.equal(git('show', approved(repo) + ':' + path), svg('blue'))
})

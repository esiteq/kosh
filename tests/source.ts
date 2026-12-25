import { useUkrainian } from './locale-fixture.ts'
useUkrainian()
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { latest, publish } from '../src/source.ts'
import { approved } from '../src/references.ts'
test('external edits, staged files, removal, stale approval, independent updates and conflicts', (ctx) => {
  const repo = mkdtempSync(join(tmpdir(), 'source-'))
  ctx.after(() => rmSync(repo, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  const write = (p: string, s: string) => writeFileSync(join(repo, p), s)
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@localhost')
  write('a', 'old')
  write('removed', 'x')
  git('add', '.')
  git('commit', '-qm', 'start')
  const start = approved(repo, true)
  write('a', 'index')
  git('add', 'a')
  write('a', 'phone')
  write('new', 'added')
  write('.env', 'ignore')
  unlinkSync(join(repo, 'removed'))
  const initial = latest(repo, start)
  assert.deepEqual(initial.paths, ['a', 'new', 'removed'])
  assert.deepEqual(initial.skipped, ['.env'])
  assert.equal(git('show', initial.base + ':a'), 'phone')
  assert.equal(git('show', ':a'), 'index')
  write('a', 'other')
  assert.throws(
    () => publish(repo, start, initial.base, initial.base),
    /змінилися/,
  )
  const next = latest(repo, start)
  git('add', 'a', 'new', 'removed')
  git('commit', '-qm', 'external')
  const committed = latest(repo, start)
  assert.equal(committed.base, git('rev-parse', 'HEAD'))
  assert.notEqual(next.base, committed.base)
  write('a', 'agent')
  const agent = latest(repo, start).base
  write('a', 'other')
  publish(repo, start, committed.base, agent)
  write('new', 'tablet')
  const merged = latest(repo, agent)
  assert.equal(git('show', merged.base + ':a'), 'agent')
  assert.equal(git('show', merged.base + ':new'), 'tablet')
  write('a', 'conflicting')
  assert.throws(() => latest(repo, agent), /Конфлікт/)
  assert.equal(approved(repo), agent)
})

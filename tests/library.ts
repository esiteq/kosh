import { useUkrainian } from './locale-fixture.ts'
useUkrainian()
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  unlinkSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchLocal } from '../src/library.ts'
import { latest } from '../src/source.ts'
test('library searches current files without a model, skips private paths and drops stale entries', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-library-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  const ws = join(dir, 'ai-workspace'),
    repo = join(dir, 'shelter-of-hope')
  mkdirSync(ws)
  mkdirSync(repo)
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q')
  const write = (p: string, s: string) => writeFileSync(join(repo, p), s)
  write('logic.ts', 'export function collapseBoard(){return 1}')
  write('secret.ts', 'collapseBoard')
  write('.config.md', 'collapseBoard')
  symlinkSync('logic.ts', join(repo, 'link.ts'))
  git('add', '.')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@localhost',
    'commit',
    '-qm',
    'Initial',
  )
  const head = git('rev-parse', 'HEAD')
  const run = (q: string) =>
    searchLocal(process.cwd(), ws, latest(repo, head).base, q)
  const first = await run('падіння фішок')
  assert.equal(first.mode, 'fts5')
  assert.equal(first.files, 1)
  assert.equal(first.results[0].path, 'logic.ts')
  assert.equal((await run('collapseBoard')).changed, 0)
  write('logic.ts', 'export function other(){return 2}')
  write('notes.md', 'Пошук українською')
  assert.equal((await run('collapseBoard')).results.length, 0)
  assert.equal((await run('українською')).results[0].path, 'notes.md')
  unlinkSync(join(repo, 'notes.md'))
  assert.equal((await run('українською')).results.length, 0)
})

test('one switch stops local search for all projects and preserves stored files', async (ctx) => {
  const { libraryEnabled, libraryConfig } = await import('../src/library.ts')
  const base = mkdtempSync(join(tmpdir(), 'library-settings-'))
  ctx.after(() => rmSync(base, { recursive: true, force: true }))
  const ws = join(base, 'projects', 'demo')
  mkdirSync(ws, { recursive: true })
  assert.equal(libraryEnabled(ws), true)
  writeFileSync(libraryConfig(base), '{"enabled":false}')
  assert.equal(libraryEnabled(ws), false)
  await assert.rejects(
    searchLocal(process.cwd(), ws, 'a'.repeat(40), 'test'),
    /вимкнений/,
  )
  writeFileSync(libraryConfig(ws), '{"enabled":true}')
  assert.equal(libraryEnabled(base), true)
})

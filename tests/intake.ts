import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdtempSync,
  cpSync,
  symlinkSync,
  existsSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { chatTurn } from '../src/intake.ts'
test('chat collects purpose, accepts folder and refuses traversal', () => {
  const turn = (message: string, draft: object = {}) =>
    chatTurn('/tmp/ai-workspace', { action: 'chat', message, draft })
  const step = turn('Створи проєкт «Прихисток»')
  assert.equal(step.preview, undefined)
  const next = turn('Облік тварин', step.draft)
  assert.equal(next.draft.name, 'Прихисток')
  assert.equal(
    turn('каталог: shelter-app', next.draft).preview?.slug,
    'shelter-app',
  )
  assert.throws(() => turn('каталог: ../secrets', next.draft))
  assert.equal(turn('скасувати', next.draft).draft.name, '')
})
test('real CLI and chat create independent projects with local memory', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-intake-')),
    root = join(dir, 'ai-orchestra')
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  cpSync('src', join(root, 'src'), { recursive: true })
  cpSync('package.json', join(root, 'package.json'))
  symlinkSync(join(process.cwd(), 'node_modules'), join(root, 'node_modules'))
  const cli = (args: string[], input = '') =>
    execFileSync(process.execPath, ['src/index.ts', ...args], {
      cwd: root,
      input,
      stdio: 'pipe',
    })
  cli(['create', 'My JS', 'Testing', '--slug', 'my-js'])
  const command =
    'створи проект мій додаток для андроїд, його призначення облік тварин\n'
  cli(['chat'], command + 'ні\n')
  assert.ok(!existsSync(join(dir, 'my-android-app')))
  cli(['chat'], command + 'так\n')
  for (const id of ['my-js', 'my-android-app']) {
    const repo = join(dir, id)
    for (const file of [
      'AGENTS.md',
      'MEMORY.md',
      'CHANGELOG.md',
      'README.md',
      'docs/PROJECT.md',
    ])
      assert.ok(existsSync(join(repo, file)), file)
    const task = JSON.parse(
      readFileSync(
        join(dir, 'ai-workspace/projects', id, 'tasks/SOH-0001/task.json'),
        'utf8',
      ),
    )
    assert.equal(task.phase, 'PENDING')
    assert.equal(task.request, id === 'my-js' ? 'Testing' : 'облік тварин')
    assert.equal(
      execFileSync('git', ['status', '--porcelain'], {
        cwd: repo,
        encoding: 'utf8',
      }),
      '',
    )
  }
  assert.ok(
    existsSync(join(dir, 'my-android-app/app/src/main/AndroidManifest.xml')),
  )
  assert.ok(existsSync(join(dir, 'my-js/package.json')))
  assert.throws(() => cli(['create', 'Other', 'Different', '--slug', 'my-js']))
})

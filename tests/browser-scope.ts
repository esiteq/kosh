import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { browserSkip } from '../src/browser-scope.ts'

test('Chromium selection uses staged game references, not documentation or unit tests', (ctx) => {
  const cwd = mkdtempSync(join(tmpdir(), 'kosh-scope-'))
  ctx.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  git('init', '-q')
  const src = 'apps/game/src/'
  mkdirSync(join(cwd, src), { recursive: true })
  const stage = (name: string, text: string) => {
    writeFileSync(join(cwd, src + name), text)
    git('add', src + name)
  }
  stage('main.ts', "import a from './assets/active.png?url'")
  stage('ui.css', "background:url('./assets/Menu%20Buttons.png')")
  stage('data.json', '{"track":"luna.mp3"}')
  stage('main.test.ts', 'future.png')
  writeFileSync(join(cwd, src + 'main.ts'), '')
  const skip = (...names: string[]) =>
    browserSkip(
      cwd,
      names.map((n) => src + 'assets/' + n),
    )
  assert.ok(skip('future.png'))
  assert.ok(browserSkip(cwd, ['README.md', 'CHANGELOG.md', 'docs/spec.md']))
  for (const name of [
    'active.png',
    'Menu Buttons.png',
    'luna.mp3',
    'scene.ts',
    'config.json',
    'layout.css',
  ])
    assert.equal(skip('future.png', name), undefined, name)
  assert.equal(browserSkip(cwd, ['assets/references/active.png']), undefined)
  assert.equal(browserSkip(cwd, ['apps/game/index.html']), undefined)
  assert.equal(
    browserSkip(cwd, ['packages/game-engine/src/index.ts']),
    undefined,
  )
  stage('dynamic.ts', "import.meta.glob('./assets/*.png')")
  assert.equal(skip('future.png'), undefined)
  assert.equal(
    browserSkip(join(cwd, 'missing'), [src + 'future.png']),
    undefined,
  )
})

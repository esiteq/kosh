import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { reserve, occupied } from '../src/platform.ts'
test('native task locks exclude a second process and release on process exit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh platform '))
  const name = join(dir, 'runner.lock')
  const child = () =>
    spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import {reserve} from './src/platform.ts';process.exit(reserve(process.argv[1])?0:73)`,
      name,
    ])
  try {
    const free = reserve(name)!
    try {
      assert.ok(occupied(name))
      assert.equal(child().status, 73)
    } finally {
      free()
    }
    assert.equal(child().status, 0)
    assert.equal(occupied(name), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

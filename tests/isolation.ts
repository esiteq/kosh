import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { binary, policy, checkArguments } from '../src/isolation.ts'
import { execute } from '../src/runtime.ts'

test(
  'KOSH sandbox enforces role permissions and preserves npm output and failures',
  { skip: !existsSync(binary) },
  async (ctx) => {
    const cwd = mkdtempSync('/tmp/kosh-test-')
    ctx.after(() => rmSync(cwd, { recursive: true, force: true }))
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({
        name: 'fixture',
        scripts: { test: 'echo TEST_OUTPUT && exit 7' },
      }),
    )
    for (const write of [true, false]) {
      const r = await execute(cwd, binary, [
        ...policy(write, cwd),
        'sandbox',
        '--',
        '/bin/sh',
        '-c',
        'test ! -r "$HOME/.ssh" && test ! -r "$HOME/.npmrc" && test ! -w /etc && ' +
          (write ? 'test -w .' : 'test ! -w .'),
      ])
      assert.equal(r.code, 0, r.output)
    }
    const r = await execute(cwd, binary, checkArguments(['run', 'test'], cwd))
    assert.notEqual(r.code, 0)
    assert.match(r.output, /TEST_OUTPUT/)
  },
)

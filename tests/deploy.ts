import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { approveAndPublish, deployment } from '../src/deploy.ts'
import { approved } from '../src/references.ts'
import { latest } from '../src/source.ts'
import { repository } from '../src/projects.ts'

for (const mode of ['success', 'dirty', 'failed', 'disabled', 'external']) {
  test('approval deployment ' + mode, async (ctx) => {
    const dir = mkdtempSync(join(tmpdir(), 'kosh-release-'))
    ctx.after(() => rmSync(dir, { recursive: true, force: true }))
    const ws = join(dir, 'ai-workspace'),
      repo = repository(ws),
      id = 'SOH-0001'
    mkdirSync(join(ws, 'tasks', id), { recursive: true })
    mkdirSync(repo)
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'tester')
    git('config', 'user.email', 'test@localhost')
    const file = join(repo, 'game.txt')
    writeFileSync(file, 'old')
    git('add', '.')
    git('commit', '-qm', 'base')
    const base = approved(repo, true)
    git('switch', '-qc', 'task')
    writeFileSync(file, 'new')
    git('commit', '-qam', 'change')
    const commit = git('rev-parse', 'HEAD'),
      tree = git('rev-parse', 'HEAD^{tree}')
    git('switch', '-q', 'main')
    writeFileSync(
      join(ws, 'tasks', id, 'task.json'),
      JSON.stringify({
        id,
        base,
        commit,
        tree,
        request: 'deploy',
        phase: 'COMPLETED',
        fixes: 0,
        attempt: 1,
        checks: [],
        files: [],
        answers: [],
      }),
    )
    if (mode !== 'disabled') writeFileSync(join(ws, 'auto-publish-shelter'), '')
    const head = () => git('rev-parse', 'HEAD')
    const deploy = () => approveAndPublish(ws, id, commit, async () => true)
    if (mode === 'dirty') {
      writeFileSync(file, 'mine')
      await assert.rejects(deploy, /локальні|local changes/)
      assert.equal(approved(repo), base)
      assert.equal(readFileSync(file, 'utf8'), 'mine')
      return
    }
    if (mode === 'failed' || mode === 'external') {
      await assert.rejects(
        approveAndPublish(ws, id, commit, async () => {
          if (mode === 'external') writeFileSync(file, 'mine')
          return false
        }),
        /Затверджено|Approved/,
      )
      assert.equal(deployment(ws).status, 'failed')
      if (mode === 'external') {
        assert.equal(readFileSync(file, 'utf8'), 'mine')
        return
      }
      assert.equal(head(), base)
      assert.equal(readFileSync(file, 'utf8'), 'old')
      assert.equal(approved(repo), commit)
    }
    await deploy()
    assert.equal(approved(repo), commit)
    if (mode === 'disabled') {
      assert.equal(head(), base)
      return
    }
    assert.equal(head(), commit)
    assert.equal(latest(repo, commit).base, commit)
    assert.equal(deployment(ws).status, 'published')
    assert.equal(git('rev-parse', 'refs/kosh/backups/' + id + '/' + base), base)
  })
}

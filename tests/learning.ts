import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { predict, teach } from '../src/learning.ts'

test('local head learns, generalizes, corrects and forgets without crossing projects or versions', (ctx) => {
  function project() {
    const ws = mkdtempSync(join(tmpdir(), 'rank-'))
    const db = new DatabaseSync(join(ws, 'library-v1.sqlite'))
    ctx.after(() => {
      db.close()
      rmSync(ws, { recursive: true, force: true })
    })
    db.exec(
      "CREATE TABLE docs(path,line,hash); INSERT INTO docs VALUES('a.ts',1,'v1')",
    )
    return { ws, db }
  }
  const { ws, db } = project()
  const other = project()
  const vector = (a: number, b: number) => {
    const f = new Float32Array(1024)
    f[0] = a
    f[1] = b
    return Buffer.from(f.buffer)
  }
  const target = { path: 'a.ts', line: 1, hash: 'v1' }
  const input = vector(1, 0),
    similar = vector(1, 0.2)
  const score = () => predict(db, similar).scores.get('a.ts:1')?.score ?? 0
  assert.equal(score(), 0)
  assert.equal(teach(ws, input, target, 1), 1)
  assert.ok(score() > 0)
  assert.equal(predict(other.db, similar).count, 0)
  assert.equal(predict(db, vector(0, 1)).scores.size, 0)
  assert.equal(teach(ws, input, target, 0), 1)
  assert.ok(score() < 0)
  assert.equal(teach(ws, input, target, null), 0)
  assert.equal(score(), 0)
  teach(ws, input, target, 1)
  db.exec("UPDATE docs SET hash='v2'")
  assert.equal(score(), 0)
  assert.throws(() => teach(ws, input, target, 1), /Stale/)
})

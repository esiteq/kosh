import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

export type Target = { path: string; line: number; hash: string }
type Sample = Target & {
  id: string
  vector: Uint8Array
  label: number
  weight: number
}

function unit(bytes: Uint8Array) {
  if (bytes.length !== 4096) throw Error('Invalid Qwen vector')
  const v = new Float32Array(Uint8Array.from(bytes).buffer)
  const norm = Math.hypot(...v)
  if (!Number.isFinite(norm) || !norm) throw Error('Invalid embedding')
  return v.map((x) => x / norm)
}
// RBF on normalized Qwen query vectors. Each chunk has its own logistic head.
function kernel(a: Float32Array, b: Float32Array) {
  let dot = 0
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i]
  return Math.exp(5 * (Math.min(1, dot) - 1))
}
function train(samples: Sample[]) {
  const x = samples.map((s) => unit(s.vector))
  const matrix = x.map((a) => x.map((b) => kernel(a, b)))
  const weights = x.map(() => 0)
  // Regularized logistic loss in the kernel basis. Refit after edits or undo.
  for (let epoch = 0; epoch < 40; epoch++) {
    const residual = matrix.map((row, i) => {
      const logit = row.reduce((n, k, j) => n + k * weights[j], 0)
      return samples[i].label - 1 / (1 + Math.exp(-logit))
    })
    for (let i = 0; i < x.length; i++)
      weights[i] += 0.6 * (residual[i] - 0.08 * weights[i])
  }
  return weights
}

export function teach(
  ws: string,
  vector: Uint8Array,
  target: Target,
  label: number | null,
) {
  if (![0, 1, null].includes(label)) throw Error('Invalid label')
  const normalized = unit(vector)
  const id = createHash('sha256').update(normalized).digest('hex')
  const db = new DatabaseSync(join(ws, 'library-v1.sqlite'), { open: true })
  try {
    db.exec('PRAGMA busy_timeout=2000; BEGIN IMMEDIATE')
    const params = [target.path, target.line, target.hash]
    if (
      !db
        .prepare('SELECT 1 FROM docs WHERE path=? AND line=? AND hash=?')
        .get(...params)
    )
      throw Error('Stale result')
    db.exec(
      'CREATE TABLE IF NOT EXISTS rank_v1(path TEXT,line INTEGER,hash TEXT,id TEXT,vector BLOB,label INTEGER,weight REAL, PRIMARY KEY(path,line,hash,id))',
    )
    db.prepare(
      'DELETE FROM rank_v1 WHERE path=? AND line=? AND hash=? AND id=?',
    ).run(...params, id)
    if (label !== null)
      db.prepare('INSERT INTO rank_v1 VALUES(?,?,?,?,?,?,0)').run(
        ...params,
        id,
        vector,
        label,
      )
    db.exec(
      'DELETE FROM rank_v1 WHERE rowid NOT IN (SELECT rowid FROM rank_v1 ORDER BY rowid DESC LIMIT 512)',
    )
    // Only retrain affected heads, with at most 32 recent examples per chunk.
    db.prepare(
      'DELETE FROM rank_v1 WHERE rowid IN (SELECT rowid FROM rank_v1 WHERE path=? AND line=? AND hash=? ORDER BY rowid DESC LIMIT -1 OFFSET 32)',
    ).run(...params)
    const rows = db
      .prepare('SELECT rowid,* FROM rank_v1 WHERE path=? AND line=? AND hash=?')
      .all(...params) as unknown as (Sample & { rowid: number })[]
    const weights = train(rows)
    const update = db.prepare('UPDATE rank_v1 SET weight=? WHERE rowid=?')
    rows.forEach((s, i) => update.run(weights[i], s.rowid))
    const count = db.prepare('SELECT count(*) n FROM rank_v1').get()!.n
    db.exec('COMMIT')
    return Number(count)
  } finally {
    db.close()
  }
}

export function predict(db: DatabaseSync, vector: Uint8Array) {
  const scores = new Map<
    string,
    { path: string; line: number; score: number }
  >()
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='rank_v1'").get())
    return { count: 0, scores }
  const samples = db
    .prepare(
      'SELECT r.* FROM rank_v1 r JOIN docs d ON r.path=d.path AND r.line=d.line AND r.hash=d.hash',
    )
    .all() as unknown as Sample[]
  const query = unit(vector)
  for (const s of samples) {
    const k = s.path + ':' + s.line
    const row = scores.get(k) ?? { path: s.path, line: s.line, score: 0 }
    const similarity = kernel(unit(s.vector), query)
    if (similarity < 0.1) continue
    row.score += similarity * s.weight
    scores.set(k, row)
  }
  return { count: samples.length, scores }
}

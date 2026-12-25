// Private one-shot worker. Only reads immutable Git blobs, never executes project code.
import { predict } from '../src/learning.ts'
import { DatabaseSync } from 'node:sqlite'
import * as vec from 'sqlite-vec'
import Parser from 'tree-sitter'
import grammar from 'tree-sitter-typescript'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join, basename } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'

process.umask(0o077)
const [ws, modelPath, base] = process.argv.slice(2)
if (!/^[a-f0-9]{40}$/.test(base)) throw Error('Invalid snapshot')
const query = readFileSync(0, 'utf8').trim().slice(0, 2000)
const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 32000000,
    stdio: 'pipe',
  })
const db = new DatabaseSync(join(ws, 'library-v1.sqlite'), {
  allowExtension: true,
})
vec.load(db)
db.enableLoadExtension(false)
db.exec(
  'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE VIRTUAL TABLE IF NOT EXISTS docs USING fts5(path,body,hash UNINDEXED,line UNINDEXED,key UNINDEXED); CREATE TABLE IF NOT EXISTS vectors(key TEXT PRIMARY KEY,embedding BLOB)',
)
const hash = (s) => createHash('sha256').update(s).digest('hex')
const split = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
const parser = new Parser()
function chunks(path, text) {
  const lines = text.split('\n'),
    out = []
  const symbols = []
  if (/\.[cm]?[jt]sx?$/.test(path)) {
    parser.setLanguage(path.endsWith('x') ? grammar.tsx : grammar.typescript)
    const tree = parser.parse(text, null, {
      bufferSize: Math.max(32768, Buffer.byteLength(text) + 1),
    })
    for (const n of tree.rootNode.descendantsOfType([
      'function_declaration',
      'method_definition',
      'class_declaration',
      'interface_declaration',
      'type_alias_declaration',
      'variable_declarator',
    ])) {
      const name = n.childForFieldName('name')
      if (
        name &&
        (n.type !== 'variable_declarator' ||
          n.parent?.parent?.type === 'program' ||
          n.parent?.parent?.type === 'export_statement')
      )
        symbols.push([n.startPosition.row, name.text])
    }
  }
  for (let start = 0; start < lines.length; ) {
    let end = Math.min(lines.length, start + 120)
    const next = symbols.filter(([i]) => i > start + 60 && i < end).at(-1)
    if (next) end = next[0]
    const body = lines.slice(start, end).join('\n')
    const names = symbols
      .filter(([i]) => i >= start && i < end)
      .map(([, s]) => split(s))
    const heads = body.match(/^#{1,5} .+$/gm)
    const summary =
      split(basename(path)) +
      ' ' +
      (names.length
        ? names.join(' ')
        : heads?.join(' ') || body.replace(/\s+/g, ' ')
      ).slice(0, 180)
    out.push({ body, line: start + 1, summary })
    start = end
  }
  return out
}
const files = new Map()
for (const item of git('ls-tree', '-rlz', base).split('\0')) {
  const m = item.match(/^100(?:644|755) blob ([a-f0-9]+) +(\d+)\t(.+)$/)
  if (!m || Number(m[2]) > 1000000) continue
  const path = m[3]
  if (
    !/\.(?:[cm]?[jt]sx?|md|py|css|html|kt|java|rs|go|sql|gradle|sh|vue|svelte|swift|cpp|h|cs|php|rb)$/i.test(
      path,
    ) ||
    /(^|\/)(\.|node_modules\/|dist\/|build\/|vendor\/|coverage\/)|secret|credential|private.key|\.min\./i.test(
      path,
    )
  )
    continue
  files.set(path, m[1])
}
const select = db.prepare('SELECT DISTINCT path,hash FROM docs')
const remove = db.prepare('DELETE FROM docs WHERE path=?')
const insert = db.prepare(
  'INSERT INTO docs(path,body,hash,line,key) VALUES(?,?,?,?,?)',
)
const pending = new Map()
db.exec('BEGIN IMMEDIATE')
let changed = 0
const old = new Map(select.all().map((r) => [r.path, r.hash]))
for (const [p, h] of old) if (files.get(p) !== h) remove.run(p)
for (const [p, h] of files) {
  if (
    old.get(p) === h &&
    !db
      .prepare(
        'SELECT 1 FROM docs WHERE path=? AND key NOT IN (SELECT key FROM vectors) LIMIT 1',
      )
      .get(p)
  )
    continue
  const text = git('cat-file', 'blob', h)
  if (old.get(p) !== h) changed++
  for (const { body, line, summary } of chunks(p, text)) {
    const key = hash(summary)
    if (old.get(p) !== h) insert.run(p, body + '\n' + summary, h, line, key)
    pending.set(key, summary)
  }
}
db.exec('DELETE FROM vectors WHERE key NOT IN (SELECT key FROM docs); COMMIT')
const put = db.prepare('INSERT OR IGNORE INTO vectors VALUES(?,?)')
const known = db.prepare('SELECT 1 FROM vectors WHERE key=?')
let llama,
  embedded = 0,
  mode = 'fts5',
  qvec
if (existsSync(modelPath))
  try {
    const { getLlama, LlamaLogLevel } = await import('node-llama-cpp')
    llama = await getLlama({
      gpu: false,
      build: 'never',
      maxThreads: 3,
      logLevel: LlamaLogLevel.error,
    })
    const model = await llama.loadModel({ modelPath })
    const ctx = await model.createEmbeddingContext({
      contextSize: 256,
      threads: 3,
    })
    async function embed(s) {
      const e = await ctx.getEmbeddingFor(model.tokenize(s).slice(0, 190))
      return Buffer.from(new Float32Array(e.vector).buffer)
    }
    const deadline = Date.now() + Number(process.argv[5] || 540000)
    for (const [key, summary] of pending) {
      if (Date.now() > deadline) break
      if (known.get(key)) continue
      put.run(key, await embed(summary))
      embedded++
    }
    if (query)
      qvec = await embed(
        'Instruct: Retrieve relevant code and documentation for a software development task.\nQuery: ' +
          query,
      )
    mode = 'qwen3+fts5'
  } catch (e) {
    console.error('Local embedding unavailable:', e.message.slice(0, 160))
  } finally {
    await llama?.dispose()
  }
const terms = [
  ...new Set((query + ' ' + split(query)).match(/[\p{L}\p{N}_]{3,}/gu) || []),
].slice(0, 24)
// Domain synonyms bridge Ukrainian task descriptions and English symbols.
const aliases =
  basename(process.cwd()) === 'shelter-of-hope'
    ? [
        [
          /гравітац|пада|падін|опадан|осипан|gravity|falling|collapse/iu,
          'collapseBoard falls fallFrame',
        ],
        [/суперподуш|super pillow/iu, 'superPillow pillowBlast'],
        [/суперлап|super paw/iu, 'superpaw superpawAxis'],
        [/ящик|crate/iu, 'crate woodenCrate'],
        [/клітк|cage/iu, 'cage'],
        [/ключ|keys?/iu, 'keys key'],
        [/миш[акіуе]|mouse/iu, 'mouse goldenMouse'],
        [/обмін|swap/iu, 'swap makesMatch'],
        [/музик|гучніст|music|volume/iu, 'music volume'],
      ].flatMap(([re, words]) => (re.test(query) ? words.split(' ') : []))
    : []
const hits = new Map()
function rank(rows, weight) {
  rows.forEach((r, i) => {
    const k = r.path + ':' + r.line
    const hit = hits.get(k) || { path: r.path, line: r.line, score: 0 }
    hit.score += weight / (5 + i)
    if (r.body) {
      const declarations = r.body.split('\n').slice(0, -1)
      const idx = declarations.findIndex(
        (s) =>
          /^(export )?(async )?(function|class|const|interface) /.test(s) &&
          aliases.some(
            (t) => s.includes(' ' + t + '(') || s.includes(' ' + t + ' '),
          ),
      )
      if (idx >= 0) {
        hit.score += 0.35
        hit.offset = idx
      }
    }
    hits.set(k, hit)
  })
}
db.exec('BEGIN')
if (
  [...select.all()].some((r) => files.get(r.path) !== r.hash) ||
  select.all().length !== files.size
)
  throw Error('Index changed')
if (aliases.length)
  rank(
    db
      .prepare(
        "SELECT path,line,body FROM docs WHERE docs MATCH ? AND path NOT LIKE '%.md' ORDER BY bm25(docs,4,1) LIMIT 20",
      )
      .all(aliases.join(' OR ')),
    1.6,
  )
if (terms.length)
  rank(
    db
      .prepare(
        'SELECT path,line FROM docs WHERE docs MATCH ? ORDER BY bm25(docs,4,1) LIMIT 24',
      )
      .all(terms.map((t) => '"' + t + '"').join(' OR ')),
    1.05,
  )
if (qvec)
  rank(
    db
      .prepare(
        'SELECT path,line FROM docs JOIN vectors USING(key) ORDER BY vec_distance_cosine(embedding,?) LIMIT 24',
      )
      .all(qvec),
    1,
  )
const adapted = qvec ? predict(db, qvec) : null
const targets = []
if (adapted)
  for (const [k, row] of adapted.scores) {
    const hit = hits.get(k) ?? { path: row.path, line: row.line, score: 0 }
    hit.score += 0.7 * Math.tanh(row.score)
    if (hit.score > 0) hits.set(k, hit)
    else hits.delete(k)
  }
const results = []
for (const hit of [...hits.values()].sort((a, b) => b.score - a.score)) {
  if (results.filter((r) => r.path === hit.path).length >= 2) continue
  const { path, line } = hit
  const lines = git('cat-file', 'blob', files.get(path)).split('\n')
  const count =
    db
      .prepare('SELECT body FROM docs WHERE path=? AND line=?')
      .get(path, line)
      .body.split('\n').length - 1
  const region = lines.slice(line - 1, line - 1 + count)
  const exact =
    hit.offset ?? region.findIndex((s) => aliases.some((t) => s.includes(t)))
  const index =
    exact >= 0
      ? exact
      : region.findIndex((s) =>
          terms.some((t) => s.toLowerCase().includes(t.toLowerCase())),
        )
  const at = line + Math.max(0, index)
  targets.push({ path, line, hash: files.get(path) })
  results.push({
    path,
    line: at,
    preview: lines
      .slice(at - 1, at + 2)
      .join('\n')
      .trim()
      .slice(0, 210),
  })
  if (results.length >= 7) break
}
const remaining = db
  .prepare(
    'SELECT count(distinct key) as n FROM docs WHERE key NOT IN (SELECT key FROM vectors)',
  )
  .get().n
db.close()
console.log(
  JSON.stringify({
    mode,
    examples: adapted?.count ?? 0,
    feedback:
      process.argv[6] === 'feedback' && qvec
        ? { vector: qvec.toString('base64'), targets }
        : undefined,
    files: files.size,
    changed,
    embedded,
    remaining,
    results,
  }),
)

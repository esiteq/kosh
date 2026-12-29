import { tmpdir } from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  rmSync,
  statSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  agentFiles,
  decodeFiles,
  readAttachment,
  saveTask,
} from '../src/attachments.ts'
import { policy } from '../src/isolation.ts'

test('private task files preserve duplicate names, reject tampering and receive narrow read permission', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'kosh-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = decodeFiles(
    ['А', 'Б'].map((s) => ({
      name: 'Опис.txt',
      data: Buffer.from(s).toString('base64'),
    })),
  )
  const id = 'SOH-0001',
    dir = join(root, id),
    attachments = files.map((f) => f.info)
  saveTask(root, { id, attachments }, files)
  const refs = agentFiles(dir, attachments)
  assert.notEqual(refs[0].path, refs[1].path)
  assert.equal(readAttachment(dir, 1, attachments[1]).bytes.toString(), 'Б')
  if (process.platform !== 'win32')
    assert.equal(statSync(refs[0].path).mode & 0o777, 0o600)
  assert.ok(
    policy(true, '/tmp/test', join(dir, 'attachments'))
      .join(' ')
      .includes(JSON.stringify(join(dir, 'attachments')) + '="read"'),
  )
  assert.throws(() => saveTask(root, { id }, files))
  assert.equal(readFileSync(refs[0].path, 'utf8'), 'А')
  writeFileSync(refs[0].path, 'B')
  assert.throws(() => agentFiles(dir, attachments))
})
test('attachments validate type, data, traversal, count and size', () => {
  const data = Buffer.from('abc').toString('base64')
  for (const name of [
    '../../a.txt',
    'a.exe',
    'data.svg',
    'bad.pdf',
    'x.png',
    'x.docx',
    'x.jpg',
    'x.webp',
  ])
    assert.throws(() => decodeFiles([{ name, data }]))
  assert.throws(() => decodeFiles(Array(9).fill({ name: 'a.txt', data })))
  assert.throws(() => decodeFiles([{ name: 'a.txt', data: '!!!!' }]))
  assert.throws(() =>
    decodeFiles(
      Array(2).fill({
        name: 'a.txt',
        data: Buffer.alloc(13 * 1024 * 1024, 65).toString('base64'),
      }),
    ),
  )
  assert.equal(
    decodeFiles([
      { name: 'Скрін.png', data: readFileSync('web/kosh.png', 'base64') },
    ]).length,
    1,
  )
})

test('agents only read their own attachment directory', async (t) => {
  const { binary } = await import('../src/isolation.ts')
  const { execute } = await import('../src/runtime.ts')
  const { existsSync, mkdirSync } = await import('node:fs')
  if (process.platform !== 'linux' || !existsSync(binary)) return t.skip()
  const root = mkdtempSync(join(tmpdir(), 'kosh-task-ro-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, 'repo'),
    dir = join(root, 'files')
  mkdirSync(dir)
  mkdirSync(cwd)
  writeFileSync(join(dir, '1.txt'), 'attached')
  writeFileSync(join(root, 'other.txt'), 'unrelated')
  for (const write of [true, false]) {
    const result = await execute(cwd, binary, [
      ...policy(write, cwd, dir),
      'sandbox',
      '--',
      '/bin/sh',
      '-c',
      'test "$(cat "$1/1.txt")" = attached && test ! -w "$1/1.txt" && test ! -r "$2/other.txt"',
      'test',
      dir,
      root,
    ])
    assert.equal(result.code, 0, result.output)
  }
})

test('25 MiB shared by one or multiple attachments', () => {
  const mb = 1024 * 1024
  const file = (size: number) => ({
    name: 'document.pdf',
    data: Buffer.alloc(size).fill('%PDF-').toString('base64'),
  })
  const full = file(25 * mb)
  assert.equal(decodeFiles([full])[0].info.size, 25 * mb)
  assert.equal(decodeFiles([file(12 * mb), file(13 * mb)]).length, 2)
  assert.throws(() => decodeFiles([file(25 * mb + 1)]))
  assert.throws(() => decodeFiles([full, { name: 'a.txt', data: 'YQ==' }]))
})

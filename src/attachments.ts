import { tr } from './i18n.ts'
import { z } from 'zod'
import { join } from 'node:path'
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'

export const attachmentLimit = 25 * 1024 * 1024
const filename = z
  .string()
  .min(1)
  .max(180)
  .regex(
    /^[^/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+\.(?:png|jpe?g|webp|pdf|txt|md|csv|json|docx|xlsx|pptx|odt)$/i,
  )
export const uploads = z
  .array(
    z.strictObject({
      name: filename,
      data: z
        .string()
        .min(4)
        .max(4 * Math.ceil(attachmentLimit / 3)),
    }),
  )
  .max(8)
export const attachment = z.strictObject({
  name: filename,
  size: z.int().min(1).max(attachmentLimit),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
})
type Info = z.infer<typeof attachment>
const hash = (buf: Buffer) => createHash('sha256').update(buf).digest('hex')
const ext = (name: string) => name.split('.').at(-1)!.toLowerCase()
export const isImage = (name: string) => /\.(png|jpe?g|webp)$/i.test(name)
function matches(name: string, b: Buffer) {
  const type = ext(name)
  if (type === 'png')
    return (
      b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      b.toString('ascii', 12, 16) === 'IHDR'
    )
  if (type === 'jpg' || type === 'jpeg')
    return b.subarray(0, 3).toString('hex') === 'ffd8ff'
  if (type === 'webp')
    return (
      b.toString('ascii', 0, 4) === 'RIFF' &&
      b.toString('ascii', 8, 12) === 'WEBP'
    )
  if (type === 'pdf') return b.toString('ascii', 0, 5) === '%PDF-'
  const entry = (
    {
      docx: 'word/document.xml',
      xlsx: 'xl/workbook.xml',
      pptx: 'ppt/presentation.xml',
      odt: 'content.xml',
    } as Record<string, string>
  )[type]
  if (entry) return b.readUInt32LE(0) === 0x04034b50 && b.includes(entry)
  new TextDecoder('utf-8', { fatal: true }).decode(b)
  return !b.includes(0)
}
export function decodeFiles(raw: unknown) {
  let total = 0
  try {
    return uploads.parse(raw).map(({ name, data }) => {
      const bytes = Buffer.from(data, 'base64')
      total += bytes.length
      if (
        !bytes.length ||
        bytes.length > attachmentLimit ||
        total > attachmentLimit ||
        bytes.toString('base64') !== data ||
        !matches(name, bytes)
      )
        throw Error()
      return { info: { name, size: bytes.length, sha256: hash(bytes) }, bytes }
    })
  } catch {
    throw Error(tr('files.check_attachment_types_and_siz'))
  }
}
function filePath(dir: string, index: number, info: Info) {
  return join(dir, 'attachments', String(index + 1) + '.' + ext(info.name))
}
export function saveTask(
  tasks: string,
  task: { id: string; attachments?: Info[] },
  files: ReturnType<typeof decodeFiles>,
) {
  const temp = mkdtempSync(join(tasks, '.creating-'))
  try {
    if (files.length) mkdirSync(join(temp, 'attachments'), { mode: 0o700 })
    files.forEach(({ info, bytes }, i) =>
      writeFileSync(filePath(temp, i, info), bytes, {
        mode: 0o600,
        flag: 'wx',
      }),
    )
    writeFileSync(
      join(temp, 'task.json'),
      JSON.stringify(task, null, 2) + '\n',
      { mode: 0o600, flag: 'wx' },
    )
    renameSync(temp, join(tasks, task.id))
  } catch (error) {
    rmSync(temp, { recursive: true, force: true })
    throw error
  }
}
export function readAttachment(dir: string, index: number, info: Info) {
  const path = filePath(dir, index, info)
  const bytes = readFileSync(path)
  if (bytes.length !== info.size || hash(bytes) !== info.sha256)
    throw Error(tr('files.attachment_integrity_check_fai'))
  return { path, bytes }
}
export function agentFiles(dir: string, files: Info[] = []) {
  return files.map((info, i) => ({
    name: info.name,
    path: readAttachment(dir, i, info).path,
  }))
}

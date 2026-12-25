import { tr } from './i18n.ts'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  realpathSync,
  lstatSync,
} from 'node:fs'
import { z } from 'zod'
import { repository } from './projects.ts'
import { latest as fresh } from './source.ts'
import { approved, catalog, readBlob } from './references.ts'
import { idSchema, taskSchema } from './model.ts'
import { save } from './runtime.ts'
import { writeEntry } from './changelog.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', ...args],
    { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 16000000 },
  ).trimEnd()
}
const formats = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'bmp',
  'ico',
]
export const isArt = (path: string) =>
  formats.includes(path.split('.').at(-1)?.toLowerCase() ?? '') &&
  !/(^|\/)\.|original-photo|[\x00-\x1f]/i.test(path)
export function artHistory(repo: string) {
  const log = git(
    repo,
    'log',
    '--all',
    '--date-order',
    '--no-renames',
    '--name-status',
    '--format=@@%H%x09%ct%x09%s',
    '--',
    ...formats.map((ext) => ':(icase,glob)**/*.' + ext),
  )
  return log
    .split(/^@@/m)
    .filter(Boolean)
    .map((block) => {
      const [line, ...changes] = block.split('\n'),
        [commit, time, ...subject] = line.split('\t')
      return {
        commit,
        at: Number(time) * 1000,
        subject: subject.join(' '),
        files: changes.filter((s) => isArt(s.slice(2))),
      }
    })
    .filter((c) => c.files.length)
}
export const artSchema = z.strictObject({
  path: z.string().min(1).max(1024),
  base: z.string().regex(/^[a-f0-9]{40}$/),
  content: z.string().min(8).max(16000000),
})
function validate(path: string, b: Buffer) {
  const ext = path.split('.').at(-1)!.toLowerCase()
  const sig = b.subarray(0, 12).toString('hex')
  const ok =
    ext === 'png'
      ? sig === '89504e470d0a1a0a0000000d' && b.includes(Buffer.from('IEND'))
      : /^jpe?g$/.test(ext)
        ? sig.startsWith('ffd8ff') && b.subarray(-2).toString('hex') === 'ffd9'
        : ext === 'webp'
          ? sig.startsWith('52494646') && sig.endsWith('57454250')
          : ext === 'gif'
            ? /^GIF8[79]a/.test(b.toString('ascii', 0, 6))
            : ext === 'avif'
              ? b.toString('ascii', 4, 12) === 'ftypavif'
              : ext === 'bmp'
                ? sig.startsWith('424d')
                : ext === 'ico'
                  ? sig.startsWith('00000100')
                  : ext === 'svg' &&
                    /<svg[\s>]/i.test(b.toString()) &&
                    !/(?:<!doctype|<!entity|<\s*(?:[\w-]+:)?(?:script|foreignObject|iframe|embed|object|animate|set)\b|\bon\w+\s*=|javascript:|data:|@import|\bhref\s*=\s*["'](?!#))/i.test(
                      b.toString(),
                    )
  if (!ok) throw Error(tr('sections.file_damaged_in_another_format_or'))
}
export function replaceArt(ws: string, id: string, raw: unknown) {
  const { path, base, content } = artSchema.parse(raw)
  const repo = repository(ws),
    dir = join(ws, 'tasks', idSchema.parse(id)),
    tree = join(ws, 'worktrees', id)
  const source = fresh(repo, approved(repo, true))
  if (base !== source.base)
    throw Error(tr('sections.base_changed_reload_the_gallery'))
  if (
    !isArt(path) ||
    !catalog(repo, null).paths?.includes(path) ||
    !git(repo, '--literal-pathspecs', 'ls-tree', base, '--', path).startsWith(
      '100644 blob ',
    )
  )
    throw Error(tr('sections.only_an_existing_image_in_the'))
  const bytes = Buffer.from(content, 'base64')
  validate(path, bytes)
  const digest = execFileSync('git', ['hash-object', '--stdin'], {
    cwd: repo,
    input: bytes,
  })
    .toString()
    .trim()
  if (digest === git(repo, 'rev-parse', base + ':' + path))
    throw Error(tr('sections.this_is_already_the_current_version'))
  const branch = 'ai/' + id
  if (existsSync(dir) || existsSync(tree))
    throw Error(tr('sections.task_already_exists'))
  git(repo, 'worktree', 'add', '-b', branch, tree, base)
  try {
    const file = join(tree, path)
    if (realpathSync(file) !== file || !lstatSync(file).isFile())
      throw Error(tr('sections.invalid_path'))
    writeFileSync(file, bytes)
    const request = tr('sections.replace_image') + path
    writeEntry(tree, base, id, tr('sections.updated_image') + path)
    git(tree, '--literal-pathspecs', 'add', '--', path, 'CHANGELOG.md')
    if (git(tree, 'rev-parse', ':' + path) !== digest)
      throw Error(tr('sections.content_does_not_match_the_uploaded'))
    git(
      tree,
      '-c',
      'user.name=KOSH',
      '-c',
      'user.email=kosh@localhost',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-m',
      id + ' ' + request,
    )
    const task = taskSchema.parse({
      id,
      base,
      sourceApproved: source.approved,
      sourceFiles: source.paths,
      request,
      phase: 'COMPLETED',
      changes: tr('sections.uploaded_manually_automated_tests_did_not'),
      files: [path, 'CHANGELOG.md'],
      attempt: 0,
      fixes: 0,
      checks: [],
      answers: [],
      tree: git(tree, 'rev-parse', 'HEAD^{tree}'),
      commit: git(tree, 'rev-parse', 'HEAD'),
    })
    mkdirSync(dir)
    save(join(dir, 'task.json'), task)
    return { id }
  } catch (e) {
    git(repo, 'worktree', 'remove', '--force', tree)
    git(repo, 'branch', '-D', branch)
    throw e
  }
}
export function taskReport(ws: string, id: string, check: string | null) {
  const dir = join(ws, 'tasks', idSchema.parse(id)),
    t = taskSchema.parse(
      JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')),
    )
  if (t.id !== id) throw Error()
  if (check !== null) {
    if (
      !/^\d+-(?:test|test:e2e|build|typecheck|:app:(?:compileDebugKotlin|testDebugUnitTest|assembleDebug))$/.test(
        check,
      )
    )
      throw Error()
    const file = join(dir, check + '.log')
    if (!lstatSync(file).isFile() || realpathSync(file) !== file) throw Error()
    const output = readFileSync(file, 'utf8')
    return {
      text:
        (output.length > 120000
          ? tr('sections.showing_the_end_of_the_log')
          : '') +
        output
          .slice(-120000)
          .replace(/\x1b\[[0-9;]*m/g, '')
          .replace(
            /(?:Bearer\s+|(?:password|token|key)\s*[:=]\s*)\S+|[\w-]{48,}/gi,
            tr('activity.hidden'),
          ),
    }
  }
  const cwd = t.commit ? repository(ws) : join(ws, 'worktrees', id)
  if (!existsSync(cwd)) return { text: tr('sections.no_code_changes_yet') }
  const diff = git(
    cwd,
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    t.base,
    ...(t.commit ? [t.commit] : []),
    '--',
    '.',
    ':(exclude)**/.env*',
    ':(exclude)**/*.key',
    ':(exclude)**/*.pem',
  )
  return {
    text:
      diff.length > 160000
        ? diff.slice(0, 160000) + tr('sections.full_version_in_git')
        : diff || tr('sections.no_changes_to_tracked_files'),
  }
}

export function pastArt(repo: string, path: string, commit: string) {
  if (!/^[a-f0-9]{40}$/.test(commit) || !isArt(path)) throw Error()
  const row = artHistory(repo)
    .find((c) => c.commit === commit)
    ?.files.find((f) => f.slice(2) === path)
  if (!row) throw Error()
  const version = row.startsWith('D')
    ? git(repo, 'rev-parse', commit + '^')
    : commit
  if (
    !git(
      repo,
      '--literal-pathspecs',
      'ls-tree',
      version,
      '--',
      path,
    ).startsWith('100')
  )
    throw Error()
  return readBlob(repo, path, version)
}

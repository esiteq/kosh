import { tr } from './i18n.ts'
import { latest, publish, record } from './source.ts'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { idSchema, taskSchema } from './model.ts'
import { save } from './runtime.ts'
import { repository } from './projects.ts'

const ref = 'refs/kosh/approved'
const hash = /^[a-f0-9]{40}$/
const git = (repo: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: repo,
    stdio: 'pipe',
    encoding: 'utf8',
    maxBuffer: 16000000,
  }).trimEnd()
export function approved(repo: string, pin = false) {
  const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], {
    cwd: repo,
    encoding: 'utf8',
  })
  if (r.status === 0) return r.stdout.trim()
  if (r.status !== 1)
    throw Error(tr('references.could_not_read_the_reference_baseline'))
  const base = git(repo, 'rev-parse', 'HEAD')
  if (pin) git(repo, 'update-ref', '--create-reflog', ref, base, '0'.repeat(40))
  return base
}
export function advance(repo: string, from: string, to: string) {
  if (!hash.test(to) || git(repo, 'rev-parse', to + '^') !== from)
    throw Error(tr('references.changes_do_not_build_on_the'))
  git(repo, 'update-ref', '--create-reflog', ref, to, from)
}
export function approve(ws: string, id: string, commit: string) {
  const repo = repository(ws),
    file = join(ws, 'tasks', idSchema.parse(id), 'task.json')
  const task = taskSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  if (
    task.id !== id ||
    task.phase !== 'COMPLETED' ||
    task.rollback ||
    task.approvedAt ||
    !hash.test(commit) ||
    task.commit !== commit ||
    !task.tree ||
    git(repo, 'rev-parse', commit + '^{tree}') !== task.tree ||
    git(repo, 'rev-list', '--parents', '-1', commit) !==
      commit + ' ' + task.base
  )
    throw Error(tr('references.result_does_not_match_the_reviewed'))
  const current = approved(repo, true)
  if ((task.sourceApproved ?? task.base) !== current && commit !== current)
    throw Error(tr('references.base_changed_reapply_your_edits_to'))
  if (commit !== current) publish(repo, current, task.base, commit)
  task.approvedAt = Date.now()
  save(file, task)
  return { id, commit }
}
function valid(path: string) {
  return !/(^|\/)\.|[\x00-\x1f]|\.(pem|key|p12)$|original-photo/i.test(path)
}
export function acceptHead(ws: string, base: string, head: string) {
  const repo = repository(ws)
  if (
    !hash.test(base) ||
    !hash.test(head) ||
    base === head ||
    approved(repo, true) !== base ||
    git(repo, 'rev-parse', 'HEAD') !== head ||
    spawnSync('git', ['merge-base', '--is-ancestor', base, head], { cwd: repo })
      .status !== 0
  )
    throw Error(tr('references.branch_changed_or_is_missing_approved'))
  record(repo, base, head, head)
  return { base: head }
}
export function catalog(repo: string, path: string | null) {
  const original = approved(repo),
    base = latest(repo, original).base
  const paths = git(repo, 'ls-tree', '-rz', '--name-only', base)
    .split('\0')
    .filter((p) => p && valid(p))
  if (!path) {
    const head = git(repo, 'rev-parse', 'HEAD')
    const candidate =
      head !== original &&
      spawnSync('git', ['merge-base', '--is-ancestor', original, head], {
        cwd: repo,
      }).status === 0
        ? head
        : undefined
    return {
      base,
      paths,
      original,
      candidate,
      changes: candidate
        ? git(
            repo,
            '-c',
            'core.quotePath=false',
            'diff',
            '--stat',
            original,
            head,
          )
        : undefined,
    }
  }
  if (!paths.includes(path)) throw Error(tr('references.unknown_file'))
  const parts = git(
    repo,
    '--literal-pathspecs',
    'log',
    '--follow',
    '--first-parent',
    '--diff-filter=AMRT',
    '--name-only',
    '-z',
    '--format=%H%x09%ct%x09%s',
    base,
    '--',
    path,
  ).split('\0')
  const versions = []
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [commit, time, ...subject] = parts[i].split('\t')
    const file = parts[i + 1].replace(/^\n/, '')
    if (valid(file) && hash.test(commit))
      versions.push({
        commit,
        file,
        at: Number(time) * 1000,
        subject: subject.join(' '),
      })
  }
  return { base, versions }
}
export function readReference(repo: string, path: string, commit: string) {
  const version = catalog(repo, path).versions?.find((v) => v.commit === commit)
  if (!hash.test(commit) || !version)
    throw Error(tr('references.unknown_version'))
  return readBlob(repo, version.file, commit)
}
export function readBlob(repo: string, path: string, commit: string) {
  const spec = commit + ':' + path
  if (
    git(repo, 'cat-file', '-t', spec) !== 'blob' ||
    Number(git(repo, 'cat-file', '-s', spec)) > 12000000
  )
    throw Error(tr('references.preview_unavailable'))
  const bytes = execFileSync('git', ['cat-file', 'blob', spec], {
    cwd: repo,
    maxBuffer: 12000000,
  })
  const mime = /\.png$/i.test(path)
    ? 'image/png'
    : /\.webp$/i.test(path)
      ? 'image/webp'
      : /\.jpe?g$/i.test(path)
        ? 'image/jpeg'
        : /\.svg$/i.test(path)
          ? 'image/svg+xml'
          : /\.(?:avif|gif|bmp|ico)$/i.test(path)
            ? 'image/' + path.split('.').at(-1)?.toLowerCase()
            : null
  if (mime)
    return { image: 'data:' + mime + ';base64,' + bytes.toString('base64') }
  if (bytes.includes(0) || bytes.length > 1000000)
    throw Error(tr('references.preview_unavailable'))
  return { text: bytes.toString() }
}

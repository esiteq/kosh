import { tr } from './i18n.ts'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, lstatSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const observed = 'refs/kosh/source'
const fixed = {
  GIT_AUTHOR_NAME: 'KOSH',
  GIT_AUTHOR_EMAIL: 'kosh@localhost',
  GIT_COMMITTER_NAME: 'KOSH',
  GIT_COMMITTER_EMAIL: 'kosh@localhost',
}
function git(
  repo: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
  input?: string,
) {
  return execFileSync(
    'git',
    ['--no-optional-locks', '--literal-pathspecs', ...args],
    {
      cwd: repo,
      env: { ...process.env, ...env },
      input,
      stdio: 'pipe',
      encoding: 'utf8',
      maxBuffer: 16000000,
    },
  )
    .toString()
    .replace(/\n$/, '')
}
function ref(repo: string, key: string) {
  const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', key], {
    cwd: repo,
    encoding: 'utf8',
  })
  if (r.status === 1) return ''
  if (r.status !== 0) throw Error(tr('source.could_not_read_git_data'))
  return r.stdout.trim()
}
const safe = (p: string) =>
  !/(^|\/)(?:\.env(?:\.|$)|\.npmrc$|\.ssh\/|\.aws\/|\.git\/|\.codex\/|local\.properties$|original-photo\.|credentials(?:\.|$)|secrets?(?:\.|\/|$)|id_(?:rsa|ed25519)$)|\.(?:pem|key|p12|pfx|keystore|jks)$|[\x00-\x1f]/i.test(
    p,
  )
export function inspectSource(repo: string, approved: string) {
  const head = git(repo, ['rev-parse', 'HEAD'])
  const previous = ref(repo, observed)
  const anchor = previous || git(repo, ['merge-base', approved, head])
  const digest = createHash('sha256').update(
    [head, approved, anchor, previous].join(':'),
  )
  const changed = git(repo, [
    'diff',
    '--no-ext-diff',
    '--name-only',
    '--no-renames',
    '-z',
    'HEAD',
    '--',
  ]).split('\0')
  const added = git(repo, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]).split('\0')
  if (git(repo, ['ls-files', '--unmerged']))
    throw Error(tr('source.resolve_project_git_conflicts_first'))
  const files: string[] = [],
    skipped: string[] = []
  for (const path of [
    ...new Set([...changed, ...added].filter(Boolean)),
  ].sort()) {
    if (!safe(path)) {
      skipped.push(path)
      continue
    }
    const full = join(repo, path)
    const st = lstatSync(full, { throwIfNoEntry: false })
    if (st && (!st.isFile() || st.size > 64000000)) {
      skipped.push(path)
      continue
    }
    digest.update(JSON.stringify([path, st?.mode, st?.size]))
    if (st) digest.update(readFileSync(full))
    files.push(path)
  }
  digest.update(JSON.stringify(skipped))
  return {
    head,
    anchor,
    previous,
    approved,
    files,
    skipped,

    stamp: digest.digest('hex'),
  }
}
export type Source = ReturnType<typeof inspectSource>
const cache = new Map<string, ReturnType<typeof build>>()
function build(repo: string, state: Source) {
  const { head, anchor, approved, files, stamp } = state
  const when = git(repo, ['show', '-s', '--format=%cI', head])
  const env = { ...fixed, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when }
  const commit = (tree: string, parent: string, why: string) =>
    git(repo, ['commit-tree', tree, '-p', parent, '-m', why], env)
  const tree = (hash: string) => git(repo, ['rev-parse', hash + '^{tree}'])
  let source = head
  if (files.length) {
    const dir = mkdtempSync(join(tmpdir(), 'kosh-source-'))
    try {
      const index = { GIT_INDEX_FILE: join(dir, 'index') }
      git(repo, ['read-tree', head], index)
      git(
        repo,
        ['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'],
        index,
        files.join('\0') + '\0',
      )
      const staged = git(repo, ['write-tree'], index)
      if (staged !== tree(head))
        source = commit(
          staged,
          head,
          tr('source.kosh_local_files') + stamp.slice(0, 12),
        )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  let base = approved
  const sourceTree = tree(source),
    approvedTree = tree(approved)
  if (sourceTree !== tree(anchor) && sourceTree !== approvedTree) {
    if (approved === anchor) base = source
    else {
      const left = commit(approvedTree, anchor, 'Approved')
      const right = commit(sourceTree, anchor, 'External')
      const result = spawnSync(
        'git',
        ['merge-tree', '--write-tree', '--name-only', left, right],
        { cwd: repo, encoding: 'utf8' },
      )
      if (result.status !== 0)
        throw Error(
          tr('source.conflict_with_approved_changes_check_files') +
            result.stdout
              .split('\n')
              .slice(1)
              .join('\n')
              .split('\n\n')[0]
              .slice(0, 500),
        )
      const merged = result.stdout.split('\n')[0]
      if (merged !== approvedTree)
        base = commit(
          merged,
          approved,
          tr('source.kosh_sync') + stamp.slice(0, 12),
        )
    }
  }
  if (inspectSource(repo, approved).stamp !== stamp)
    throw Error(tr('source.files_are_changing_try_again'))
  const paths = git(repo, [
    'diff',
    '--no-renames',
    '--name-only',
    '-z',
    approved,
    base,
  ])
    .split('\0')
    .filter(Boolean)
  return {
    source,
    base,
    paths,
    stamp,
    approved,
    skipped: state.skipped,
    previous: state.previous,
  }
}
export function latest(repo: string, approved: string) {
  const state = inspectSource(repo, approved)
  const old = cache.get(repo)
  if (
    old?.stamp === state.stamp &&
    ref(repo, old.base + '^{commit}') &&
    ref(repo, old.source + '^{commit}')
  )
    return old
  const result = build(repo, state)
  cache.set(repo, result)
  return result
}
export function publish(
  repo: string,
  approved: string,
  base: string,
  target: string,
) {
  const now = latest(repo, approved)
  if (now.base !== base)
    throw Error(tr('source.project_files_changed_retry_with_the'))
  record(repo, approved, target, now.source, now.previous)
}
export function record(
  repo: string,
  approved: string,
  target: string,
  source: string,
  previous = ref(repo, observed),
) {
  const old = previous || '0'.repeat(40)
  git(
    repo,
    ['update-ref', '--create-reflog', '--stdin'],
    {},
    'update refs/kosh/approved ' +
      target +
      ' ' +
      approved +
      '\nupdate ' +
      observed +
      ' ' +
      source +
      ' ' +
      old +
      '\n',
  )
}

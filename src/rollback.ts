import { tr } from './i18n.ts'
import { writeEntry } from './changelog.ts'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
  mkdirSync,
} from 'node:fs'
import { join, normalize } from 'node:path'
import { randomUUID } from 'node:crypto'
import { approved, advance } from './references.ts'
import { save } from './runtime.ts'
import { idSchema, taskSchema } from './model.ts'
import { repository } from './projects.ts'

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 4000000,
    },
  ).trimEnd()
}
function ancestor(repo: string, commit: string) {
  const status = spawnSync(
    'git',
    ['merge-base', '--is-ancestor', commit, 'HEAD'],
    { cwd: repo },
  ).status
  if (status !== 0 && status !== 1)
    throw Error(tr('rollback.could_not_verify_git_history'))
  return status === 0
}
function plan(ws: string, id: string) {
  const repo = repository(ws),
    dir = join(ws, 'tasks', idSchema.parse(id)),
    tree = join(ws, 'worktrees', id)
  const t = taskSchema.parse(
    JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')),
  )
  if (
    t.id !== id ||
    t.rollback ||
    !['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.phase)
  )
    throw Error(tr('rollback.rollback_unavailable_in_this_task_state'))
  const commit = t.commit
  if (
    commit &&
    (git(repo, 'show', '-s', '--format=%P', commit) !== t.base ||
      (t.tree && git(repo, 'show', '-s', '--format=%T', commit) !== t.tree))
  )
    throw Error(tr('rollback.commit_does_not_match_the_task'))
  const integrated = !!commit && ancestor(repo, commit)
  const latest = approved(repo)
  const reference =
    commit &&
    (t.approvedAt ||
      spawnSync('git', ['merge-base', '--is-ancestor', commit, latest], {
        cwd: repo,
      }).status === 0)
      ? latest
      : undefined
  if (reference && integrated && git(repo, 'rev-parse', 'HEAD') !== reference)
    throw Error(tr('rollback.the_project_branch_and_approved_version'))
  const referenceOnly = !!reference && !integrated
  const target = integrated || referenceOnly ? repo : tree
  if (!existsSync(target))
    throw Error(tr('rollback.task_worktree_missing_check_git_history'))
  if (
    realpathSync(target) !== target ||
    normalize(git(target, 'rev-parse', '--show-toplevel')) !== target ||
    normalize(
      git(target, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
    ) !== join(repo, '.git')
  )
    throw Error(tr('rollback.could_not_verify_the_worktree'))
  const branch = referenceOnly
      ? 'kosh/approved'
      : git(target, 'branch', '--show-current'),
    head = reference ?? git(target, 'rev-parse', 'HEAD')
  if (!branch || (!integrated && !referenceOnly && branch !== 'ai/' + id))
    throw Error(tr('rollback.task_branch_changed'))
  const status = git(target, 'status', '--porcelain', '--untracked-files=all')
  if (referenceOnly) {
    if (
      spawnSync('git', ['merge-base', '--is-ancestor', commit!, head], {
        cwd: repo,
      }).status !== 0
    )
      throw Error(tr('rollback.commit_missing_from_the_approved_version'))
  } else if (commit) {
    if (!ancestor(target, commit))
      throw Error(tr('rollback.commit_missing_from_the_task_branch'))
    if (status)
      throw Error(
        tr('rollback.branch') +
          branch +
          tr('rollback.has_unsaved_changes_save_them_before'),
      )
    for (const ref of [
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'rebase-merge',
      'rebase-apply',
      'sequencer',
    ]) {
      if (
        existsSync(
          git(target, 'rev-parse', '--path-format=absolute', '--git-path', ref),
        )
      )
        throw Error(tr('rollback.finish_the_current_git_operation_first'))
    }
  } else if (t.phase === 'COMPLETED' || head !== t.base || !status)
    throw Error(tr('rollback.no_separate_draft_changes_to_roll'))
  const files = commit
    ? git(
        repo,
        '-c',
        'core.quotePath=false',
        'diff',
        '--name-status',
        t.base,
        commit,
      )
    : status
  return {
    t,
    dir,
    target,
    repo,
    preview: {
      branch,
      head,
      commit,
      files,
      referenceOnly,
      reference,
      integrated,
      project: repo,
      mode: commit ? 'revert' : 'archive',
    },
  }
}

// Invoked by the CLI under the project's flock. Never reset a shared branch.
export function rollback(ws: string, id: string, token?: string) {
  const { t, dir, target, repo, preview } = plan(ws, id)
  const ticket = join(dir, 'rollback-preview.json')
  if (!token) {
    const nonce = randomUUID()
    save(ticket, { nonce, preview })
    return { id, preview, token: nonce }
  }
  if (!existsSync(ticket) || Date.now() - statSync(ticket).mtimeMs > 300000)
    throw Error(tr('rollback.confirmation_expired_preview_again'))
  const saved = JSON.parse(readFileSync(ticket, 'utf8'))
  if (
    saved.nonce !== token ||
    JSON.stringify(saved.preview) !== JSON.stringify(preview)
  )
    throw Error(tr('rollback.state_changed_preview_the_rollback_again'))
  let reverse: string | undefined
  if (t.commit) {
    const temp = join(ws, 'rollback-' + randomUUID())
    git(repo, 'worktree', 'add', '--detach', temp, preview.head)
    try {
      try {
        git(temp, 'revert', '--no-commit', t.commit)
      } catch {
        const conflicts = git(temp, 'diff', '--name-only', '--diff-filter=U')
        if (conflicts !== 'CHANGELOG.md')
          throw Error(
            tr('rollback.conflict_with_later_changes_rollback_stopped'),
          )
      }
      if (
        !git(
          temp,
          'diff',
          '--cached',
          '--name-only',
          '--',
          '.',
          ':(exclude)CHANGELOG.md',
        )
      )
        throw Error(tr('rollback.this_commit_s_changes_are_already'))
      writeEntry(
        temp,
        preview.head,
        id,
        tr('rollback.rolled_back_task_changes_commit') +
          t.commit.slice(0, 12) +
          ').',
      )
      git(temp, 'add', '--', 'CHANGELOG.md')
      git(
        temp,
        '-c',
        'user.name=KOSH',
        '-c',
        'user.email=kosh@localhost',
        'commit',
        '-m',
        'Revert ' + id + ' (' + t.commit + ')',
      )
      reverse = git(temp, 'rev-parse', 'HEAD')
      if (JSON.stringify(plan(ws, id).preview) !== JSON.stringify(preview))
        throw Error(tr('rollback.branch_changed_preview_rollback_again'))
      if (!preview.referenceOnly)
        git(target, 'merge', '--ff-only', '--no-overwrite-ignore', reverse)
      if (preview.reference) advance(repo, preview.reference, reverse)
    } finally {
      git(repo, 'worktree', 'remove', '--force', temp)
    }
  } else {
    const archive = join(ws, 'archive')
    mkdirSync(archive, { recursive: true })
    git(repo, 'worktree', 'move', target, join(archive, id))
  }
  t.rollback = { at: Date.now(), branch: preview.branch, reverse }
  save(join(dir, 'task.json'), t)
  return { id, rollback: t.rollback }
}

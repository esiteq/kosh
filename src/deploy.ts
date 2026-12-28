import { tr } from './i18n.ts'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { home, projectId, repository } from './projects.ts'
import { approve, approved } from './references.ts'
import { idSchema, taskSchema } from './model.ts'
import { save } from './runtime.ts'

function git(repo: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: repo,
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: 12000,
  }).trim()
}
const enabled = (ws: string) =>
  projectId(ws) === home && existsSync(join(ws, 'auto-publish-shelter'))
const stateFile = (ws: string) => join(ws, 'deployment.json')
export function deployment(ws: string) {
  if (!enabled(ws)) return null
  const state = existsSync(stateFile(ws))
    ? JSON.parse(readFileSync(stateFile(ws), 'utf8'))
    : {}
  return { ...state, head: git(repository(ws), 'rev-parse', 'HEAD') }
}
function publicationOrigin(ws: string) {
  const origin = new URL(
    readFileSync(join(ws, 'auto-publish-shelter'), 'utf8').trim(),
  )
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    throw Error('Expected HTTPS origin')
  return origin.origin
}
async function healthy(repo: string, origin: string) {
  const signal = AbortSignal.timeout(4500)
  const get = async (path: string) => {
    const response = await fetch(origin + path, {
      signal,
      redirect: 'error',
      cache: 'no-store',
    })
    if (!response.ok) throw Error()
    return response.text()
  }
  const file = 'src/level-map/dev-match3-board.ts'
  const [html, main, raw] = await Promise.all([
    get('/'),
    get('/src/main.ts'),
    get('/' + file + '?raw'),
  ])
  const value = raw.match(/^export default ("[^\n]*?");?\s*$/m)?.[1]
  return (
    html.includes('/src/main.ts') &&
    main.length > 100 &&
    !!value &&
    JSON.parse(value) === readFileSync(join(repo, 'apps/game', file), 'utf8')
  )
}
function clean(repo: string, rev: string) {
  return (
    git(repo, 'branch', '--show-current') === 'main' &&
    git(repo, 'rev-parse', 'HEAD') === rev &&
    !git(repo, 'status', '--porcelain', '--untracked-files=all')
  )
}
export async function approveAndPublish(
  ws: string,
  id: string,
  commit: string,
  probe?: (repo: string) => Promise<boolean>,
) {
  if (!enabled(ws)) return approve(ws, id, commit)
  if (!probe) {
    const origin = publicationOrigin(ws)
    probe = (repo) => healthy(repo, origin)
  }
  const repo = repository(ws)
  const task = taskSchema.parse(
    JSON.parse(
      readFileSync(join(ws, 'tasks', idSchema.parse(id), 'task.json'), 'utf8'),
    ),
  )
  if (
    task.id !== id ||
    task.phase !== 'COMPLETED' ||
    task.rollback ||
    task.commit !== commit ||
    !task.tree ||
    !/^[a-f0-9]{40}$/.test(commit) ||
    git(repo, 'rev-parse', commit + '^{tree}') !== task.tree ||
    git(repo, 'rev-parse', commit + '^') !== task.base
  )
    throw Error(tr('updates.deploy0'))
  const old = git(repo, 'rev-parse', 'HEAD')
  if (!clean(repo, old)) throw Error(tr('updates.deploy1'))
  if (task.approvedAt && approved(repo) !== commit)
    throw Error(tr('updates.deploy2'))
  if (old !== commit) {
    try {
      git(repo, 'merge-base', '--is-ancestor', old, commit)
    } catch {
      throw Error(tr('updates.deploy3'))
    }
    git(repo, 'update-ref', 'refs/kosh/backups/' + id + '/' + old, old)
  }
  if (!task.approvedAt) approve(ws, id, commit)
  const state = (status: string, message = '') =>
    save(stateFile(ws), {
      id,
      commit,
      previous: old,
      status,
      message,
      at: Date.now(),
    })
  state('checking')
  try {
    if (!clean(repo, old) || approved(repo) !== commit) throw Error()
    if (old !== commit)
      git(repo, 'merge', '--ff-only', '--no-overwrite-ignore', commit)
    for (let i = 0; i < 3; i++) {
      if (await probe(repo).catch(() => false)) {
        if (!clean(repo, commit) || approved(repo) !== commit) throw Error()
        state('published')
        return { id, commit, published: true }
      }
      await new Promise((resolve) => setTimeout(resolve, 700))
    }
  } catch {}
  let message = tr('updates.deploy4')
  if (old !== commit && clean(repo, commit)) {
    try {
      git(repo, 'reset', '--keep', old)
      message = tr('updates.deploy5')
    } catch {}
  }
  state('failed', message)
  throw Error(message)
}

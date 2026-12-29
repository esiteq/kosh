import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { preferences, checkBudget } from './budget.ts'
import { fetchLimits } from './metrics.ts'
import { accountState } from './quota.ts'
import { idSchema, taskSchema, type Task } from './model.ts'
import { listProjects, selectProject } from './projects.ts'

export function eligible(workspace: string, t: Task, now = Date.now()) {
  if (
    !t.quotaRetryAt ||
    t.quotaRetryAt > now ||
    t.hold !== 'PAUSED' ||
    !['PLANNING', 'DEVELOPING', 'REVIEWING'].includes(t.phase)
  )
    return false
  const dir = join(workspace, 'tasks', t.id)
  if (
    ['pause', 'cancel'].some((name) => existsSync(join(dir, name))) ||
    preferences(workspace).autoResume === false
  )
    return false
  try {
    checkBudget(t, false)
  } catch {
    return false
  }
  return true
}

export async function ready(workspace: string, t: Task, read = fetchLimits) {
  if (!eligible(workspace, t)) return false
  const snapshot = await read()
  return (
    snapshot.at >= t.quotaRetryAt! &&
    accountState(snapshot).available &&
    eligible(workspace, t)
  )
}

type Launch = (ws: string, t: Task) => Promise<unknown>
export async function resumeNext(
  workspaces: string[],
  launch: Launch,
  read = fetchLimits,
) {
  const waiting: { ws: string; t: Task }[] = []
  for (const ws of workspaces) {
    try {
      const tasks = join(ws, 'tasks')
      const id = readdirSync(tasks)
        .filter((s) => idSchema.safeParse(s).success)
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .at(-1)
      if (!id) continue
      const t = taskSchema.parse(
        JSON.parse(readFileSync(join(tasks, id, 'task.json'), 'utf8')),
      )
      if (t.id === id && eligible(ws, t)) waiting.push({ ws, t })
    } catch {
      continue
    }
  }
  if (!waiting.length) return
  const snapshot = await read()
  if (!accountState(snapshot).available) return
  for (const { ws, t } of waiting.sort(
    (a, b) => a.t.quotaRetryAt! - b.t.quotaRetryAt!,
  )) {
    if (!eligible(ws, t, snapshot.at)) continue
    try {
      await launch(ws, t)
      return t.id
    } catch {
      console.warn('KOSH: deferred quota resume', t.id)
    }
  }
}
export function scheduleResume(base: string, launch: Launch) {
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const workspaces = listProjects(base).projects.flatMap(({ id }) => {
        try {
          return [selectProject(base, id)]
        } catch {
          return []
        }
      })
      await resumeNext(workspaces, launch)
    } catch {
      console.warn('KOSH: quota check unavailable')
    } finally {
      busy = false
    }
  }, 60000)
  timer.unref()
  return timer
}

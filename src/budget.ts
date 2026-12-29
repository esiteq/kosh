import { accountState, QuotaPause } from './quota.ts'
import { tr } from './i18n.ts'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchLimits } from './metrics.ts'
import { extensionSchema, preferencesSchema, type Task } from './model.ts'
import { save } from './runtime.ts'

export function settings(dir: string) {
  const { five, week } = preferences(dir)
  return { five, week }
}
export function preferences(dir: string) {
  const path = join(dir, 'limits.json')
  return preferencesSchema.parse(
    existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8'))
      : { five: 90, week: 90 },
  )
}
type Limits = Awaited<ReturnType<typeof fetchLimits>>
const windows = { five: 300, week: 10080 } as const
export function measure(task: Task, snapshot: Limits) {
  const group = snapshot.groups.find((g) => g.limitId === 'codex')
  const budget = task.budget!
  const next = structuredClone(budget)
  for (const key of ['five', 'week'] as const) {
    if (!budget.caps[key]) continue
    const w = [group?.primary, group?.secondary].find(
      (v) => v?.windowDurationMins === windows[key],
    )
    if (
      !w?.resetsAt ||
      w.resetsAt * 1000 <= snapshot.at ||
      w.usedPercent < 0 ||
      w.usedPercent > 100
    )
      throw Error(tr('budget.current_codex_quota_unavailable'))
    const prev = budget[key]
    const reset = prev && prev.reset <= snapshot.at / 1000
    const baseline = !prev ? w.usedPercent : reset ? 0 : prev.last
    next[key] = {
      last: Math.max(baseline, w.usedPercent),
      reset: w.resetsAt,
      spent: (prev?.spent ?? 0) + Math.max(0, w.usedPercent - baseline),
    }
  }
  task.budget = next
}
// Validate on the dashboard and apply again under the runner lock.
export function prepareResume(t: Task, raw?: unknown) {
  const b = t.budget
  const extra = raw === undefined ? undefined : extensionSchema.parse(raw)
  if (
    extra &&
    (!b ||
      extra.attempt !== t.attempt ||
      t.hold !== 'PAUSED' ||
      !(extra.five || extra.week))
  )
    throw Error(tr('budget.refresh_the_task_before_changing_its'))
  if (!b) return
  const caps = { ...b.caps }
  for (const key of ['five', 'week'] as const) {
    const spent = b[key]?.spent ?? 0
    const amount = extra?.[key] ?? 0
    if (amount && (!caps[key] || spent < caps[key]))
      throw Error(tr('budget.only_exhausted_limits_can_be_increased'))
    caps[key] += amount
    if (caps[key] > 100)
      throw Error(tr('budget.the_task_limit_cannot_exceed_100'))
    if (caps[key] && spent >= caps[key])
      throw Error(
        tr('budget.increase_the_budget_above_the_amount') +
          (key === 'five' ? tr('budget.5_hours') : tr('budget.week')) +
          '.',
      )
  }
  if (extra) {
    b.caps = caps
    ;(b.extensions ??= []).push({ ...extra, at: Date.now() })
  }
  b.active = false
}
export function checkBudget(t: Task, account = true) {
  for (const key of ['five', 'week'] as const) {
    const cap = t.budget?.caps[key],
      v = t.budget?.[key]
    if (!cap || !v) continue
    if (v.spent >= cap)
      throw Error(
        tr('budget.task_limit_reached') +
          (key === 'five' ? tr('budget.5_h') : tr('budget.week')) +
          '): ' +
          v.spent +
          tr('budget.of') +
          cap +
          tr('budget.pp'),
      )
    if (account && v.last >= 100)
      throw Error(tr('budget.codex_account_quota_exhausted'))
  }
}
export async function monitored<T>(
  t: Task,
  dir: string,
  work: (signal: AbortSignal) => Promise<T>,
  read = fetchLimits,
  interval = 15000,
) {
  const ctrl = new AbortController()
  if (!t.budget || (!t.budget.caps.five && !t.budget.caps.week))
    return work(ctrl.signal)
  const sample = async (stage: 'start' | 'poll' | 'end') => {
    let snapshot: Limits
    try {
      snapshot = await read()
    } catch {
      throw Error(tr('budget.could_not_check_the_codex_quota'))
    }
    if (stage === 'start' && !t.budget!.active) {
      const prev = t.budget!
      const fresh = {
        ...t,
        budget: { caps: prev.caps, extensions: prev.extensions },
      }
      measure(fresh, snapshot)
      const updated: Task['budget'] = fresh.budget
      for (const key of ['five', 'week'] as const)
        if (updated[key]) updated[key].spent = prev[key]?.spent ?? 0
      t.budget = updated
    } else measure(t, snapshot)
    t.budget!.active = stage !== 'end'

    save(join(dir, 'task.json'), t)
    checkBudget(t, false)
    const { reset } = accountState(snapshot)
    if (reset)
      throw new QuotaPause(tr('budget.codex_account_quota_exhausted'), reset)
  }
  checkBudget(t, false)
  await sample('start')
  let pending: Promise<void> | undefined
  const timer = setInterval(() => {
    if (!pending && !ctrl.signal.aborted)
      pending = sample('poll')
        .catch((e) => ctrl.abort(e))
        .finally(() => {
          pending = undefined
        })
  }, interval)
  try {
    return await work(ctrl.signal)
  } finally {
    clearInterval(timer)
    await pending
    try {
      ctrl.signal.throwIfAborted()
      await sample('end')
    } finally {
      t.budget.active = false
      save(join(dir, 'task.json'), t)
    }
  }
}

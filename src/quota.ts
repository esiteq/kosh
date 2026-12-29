import type { fetchLimits } from './metrics.ts'
type Snapshot = Awaited<ReturnType<typeof fetchLimits>>

// Codex reports reset times in seconds, task checkpoints use milliseconds.
export function accountState(snapshot: Snapshot) {
  const group = snapshot.groups.find((g) => g.limitId === 'codex')
  const rows = [300, 10080].map((minutes) =>
    [group?.primary, group?.secondary].find(
      (w) => w?.windowDurationMins === minutes,
    ),
  )
  let reset = 0,
    complete = true
  for (const w of rows) {
    if (
      !w ||
      w.usedPercent < 0 ||
      w.usedPercent > 100 ||
      !Number.isFinite(w.usedPercent)
    ) {
      complete = false
      continue
    }
    if (w.usedPercent === 100)
      reset = Math.max(reset, (w.resetsAt ?? 0) * 1000, snapshot.at + 60000)
    if (!w.resetsAt || w.resetsAt * 1000 <= snapshot.at) complete = false
  }
  return { reset, available: complete && !reset }
}
export class QuotaPause extends Error {
  retryAt: number
  constructor(message: string, retryAt: number) {
    super(message)
    this.retryAt = retryAt
  }
}

// Never treat a tool's output, a prompt or a transient HTTP 429 as a quota pause.
export function quotaFailure(output: string) {
  for (const line of output.split('\n').reverse()) {
    try {
      const event = JSON.parse(line)
      if (event.type !== 'turn.failed' && event.type !== 'error') continue
      const error = event.error ?? event
      return (
        error.code === 'usage_limit_reached' ||
        /you(?:'|’)ve hit your usage limit|usage_limit_reached|usage limit (?:reached|exceeded)/i.test(
          error.message ?? '',
        )
      )
    } catch {}
  }
  return false
}

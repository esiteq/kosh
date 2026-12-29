import { binary } from './isolation.ts'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  globSync,
  openSync,
  closeSync,
  readSync,
} from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'
import { idSchema, taskSchema } from './model.ts'

const windowSchema = z
  .object({
    usedPercent: z.number(),
    windowDurationMins: z.number().nullable(),
    resetsAt: z.number().nullable(),
  })
  .nullable()
const quota = z.object({
  limitId: z.string().nullish(),
  planType: z.string().nullish(),
  primary: windowSchema,
  secondary: windowSchema,
  credits: z
    .object({ balance: z.string().nullish(), unlimited: z.boolean() })
    .nullish(),
})
export async function fetchLimits() {
  const child = spawn(binary, ['app-server'], {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), 15000)
  child.stdin.on('error', () => {})
  child.on('error', () => {})
  const send = (data: unknown) => child.stdin.write(JSON.stringify(data) + '\n')
  const reader = createInterface({ input: child.stdout })
  send({
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'orchestra', version: '0.2.0' } },
  })
  try {
    for await (const line of reader) {
      const msg = JSON.parse(line)
      if (msg.id === 1) {
        send({ method: 'initialized', params: {} })
        send({ id: 2, method: 'account/rateLimits/read', params: {} })
      }
      if (msg.id === 2) {
        const data = msg.result
        const groups = Object.values(data.rateLimitsByLimitId ?? {})
        return {
          at: Date.now(),
          groups: z
            .array(quota)
            .parse(groups.length ? groups : [data.rateLimits]),
        }
      }
    }
    throw Error('Codex unavailable')
  } finally {
    clearTimeout(timer)
    reader.close()
    child.stdin.end()
    child.kill()
  }
}
export const empty = () => ({
  input: 0,
  cached: 0,
  output: 0,
  reasoning: 0,
  write: 0,
  total: 0,
})
type Usage = ReturnType<typeof empty>
function usage(v: Record<string, number>): Usage {
  const input = v.input_tokens ?? 0,
    output = v.output_tokens ?? 0
  return {
    input,
    output,
    cached: v.cached_input_tokens ?? 0,
    write: v.cache_write_input_tokens ?? 0,
    reasoning: v.reasoning_output_tokens ?? 0,
    total: v.total_tokens ?? input + output,
  }
}
function add(a: Usage, b: Usage) {
  for (const k of Object.keys(a) as (keyof Usage)[]) a[k] += b[k]
}
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' })
const records = new Map<
  string,
  { pos: number; previous: Usage; points: { time: number; delta: Usage }[] }
>()
export function sessions(
  base = process.env.CODEX_HOME || join(homedir(), '.codex'),
  now = Date.now(),
) {
  const all = empty(),
    five = empty(),
    week = empty(),
    today = empty(),
    days: Record<string, Usage> = {}
  let count = 0,
    errors = 0
  for (const file of globSync(
    ['sessions/**/*.jsonl', 'archived_sessions/**/*.jsonl'],
    { cwd: base },
  )) {
    const path = join(base, file)
    try {
      const st = statSync(path)
      const key = st.dev + ':' + st.ino
      const rec = records.get(key) ?? { pos: 0, previous: empty(), points: [] }
      if (st.size < rec.pos) {
        rec.pos = 0
        rec.previous = empty()
        rec.points = []
      }
      if (st.size > rec.pos) {
        const fd = openSync(path, 'r')
        try {
          const buf = Buffer.alloc(1024 * 1024)
          let carry = '',
            cursor = rec.pos
          while (cursor < st.size) {
            const n = readSync(
              fd,
              buf,
              0,
              Math.min(buf.length, st.size - cursor),
              cursor,
            )
            if (!n) break
            cursor += n
            // Only numeric telemetry fields are read, never retain conversation text.
            const lines = (carry + buf.toString('latin1', 0, n)).split('\n')
            carry = lines.pop()!
            rec.pos = cursor - carry.length
            for (const line of lines) {
              if (!line.slice(0, 200).includes('"token_count"')) continue
              const event = JSON.parse(line)
              const v = event.payload?.info?.total_token_usage
              if (!v || event.payload.type !== 'token_count') continue
              const current = usage(v),
                delta = empty()
              if (current.total <= rec.previous.total) continue
              for (const k of Object.keys(delta) as (keyof Usage)[])
                delta[k] = Math.max(0, current[k] - rec.previous[k])
              rec.previous = current
              rec.points.push({ time: Date.parse(event.timestamp), delta })
            }
          }
          records.set(key, rec)
        } finally {
          closeSync(fd)
        }
      }
      if (rec.points.length) count++
      for (const { time, delta } of rec.points) {
        if (!Number.isFinite(time) || time > now) continue
        add(all, delta)
        if (now - time < 5 * 3600000) add(five, delta)
        if (now - time < 168 * 3600000) add(week, delta)
        const day = date.format(time)
        if (day === date.format(now)) add(today, delta)
        add((days[day] ??= empty()), delta)
      }
    } catch {
      errors++
    }
  }
  return { all, five, week, today, days, count, errors }
}
export function summary(output: string) {
  const line =
    output
      .replace(/\x1b\[[0-9;]*m/g, '')
      .split('\n')
      .find((l) => /^\s*Tests\s+\d/.test(l)) ?? ''
  const num = (word: string) =>
    Number(line.match(new RegExp('(\\d+) ' + word))?.[1] ?? 0)
  return line
    ? { passed: num('passed'), failed: num('failed'), skipped: num('skipped') }
    : undefined
}
export function history(base: string) {
  let errors = 0
  const tasks = []
  for (const id of readdirSync(base)
    .filter((x) => idSchema.safeParse(x).success)
    .sort()
    .reverse()) {
    try {
      const dir = join(base, id)
      const read = (name: string) => readFileSync(join(dir, name), 'utf8')
      const t = taskSchema.parse(JSON.parse(read('task.json')))
      const roles: Record<string, Usage> = {}
      const total = empty()
      for (const name of readdirSync(dir)) {
        const role = name.match(
          /^\d+-(developer|reviewer|conductor)\.jsonl$/,
        )?.[1]
        if (!role) continue
        for (const line of read(name).split('\n')) {
          if (!line.includes('turn.completed')) continue
          try {
            const e = JSON.parse(line)
            if (e.type === 'turn.completed' && e.usage) {
              const u = usage(e.usage)
              add((roles[role] ??= empty()), u)
              add(total, u)
            }
          } catch {}
        }
      }
      const checks = existsSync(join(dir, 'checks.jsonl'))
        ? read('checks.jsonl')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l))
        : t.checks.map((text) => ({
            name: text.split(':')[0],
            code: Number(text.split(':')[1]),
          }))
      const started = statSync(dir).birthtimeMs,
        updated = statSync(join(dir, 'task.json')).mtimeMs
      tasks.push({
        budget: t.budget,
        id,
        origin: t.origin,
        attachments: t.attachments,
        request: t.request,
        rollback: t.rollback,
        status: t.rollback ? 'ROLLED_BACK' : (t.hold ?? t.phase),
        phase: t.phase,
        fixes: t.fixes,
        started,
        updated,
        checks,
        files: t.files,
        base: t.base,
        sourceFiles: t.sourceFiles,
        approvedAt: t.approvedAt,
        commit: t.commit,
        plan: t.plan,
        changes: t.changes,
        review: t.review,
        quotaRetryAt:t.quotaRetryAt,
        reason: t.reason?.split('\n')[0].slice(0, 200),
        roles,
        total,
      })
    } catch {
      errors++
    }
  }
  return { tasks, errors }
}

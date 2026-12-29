import { uploads } from './attachments.ts'
import { tr, publicMessage } from './i18n.ts'
import { latest as fresh } from './source.ts'
import { approved } from './references.ts'
import { repository, projectId, storage } from './projects.ts'
import { execute, save } from './runtime.ts'
import { terminal } from './pipeline.ts'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { occupied, windows, background } from './platform.ts'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { prepareResume } from './budget.ts'
import {
  extensionSchema,
  idSchema,
  taskSchema,
  roles,
  type Role,
} from './model.ts'
import { z } from 'zod'
const exec = promisify(execFile)
const started: Record<string, Role> = {
  PLANNING: 'conductor',
  DEVELOPING: 'developer',
  REVIEWING: 'reviewer',
}
const clean = (s: string) =>
  s
    .replace(
      /(?:Bearer\s+|(?:password|token|key)\s*[:=]\s*)\S+|[\w-]{48,}/gi,
      tr('activity.hidden'),
    )
    .slice(0, 8000)
export function action(line: string) {
  try {
    const e = JSON.parse(line),
      i = e.item
    if (e.type === 'turn.failed' || e.type === 'error')
      return tr('activity.codex_error')
    if (e.type === 'turn.completed')
      return (
        tr('activity.response_complete') +
        ((e.usage?.input_tokens ?? 0) + (e.usage?.output_tokens ?? 0)) +
        tr('activity.tokens')
      )
    if (!i || !['item.started', 'item.completed'].includes(e.type)) return
    const done = e.type === 'item.completed'
    if (i.type === 'agent_message' && done && typeof i.text === 'string') {
      let msg = i.text
      try {
        msg = JSON.parse(msg).summary ?? msg
      } catch {}
      return clean(msg)
    }
    if (i.type === 'command_execution') {
      const command = String(i.command).replace(/^.*?\s-l?c\s+['"]?/, '')
      const name =
        command.match(
          /^(git (?:diff|show|status|log|ls-files)|npm (?:test|run (?:build|typecheck))|rg|cat|sed|ls|find|head|tail|test|node|python3|grep|wc|pwd)\b/,
        )?.[0] ?? tr('activity.command')
      return done
        ? name + tr('activity.exit_code') + (i.exit_code ?? '—')
        : tr('activity.running') + name
    }
    if (i.type === 'file_change' && done)
      return clean(
        tr('activity.files') +
          i.changes.map((c: { path: string }) => c.path).join(', '),
      )
    if (i.type === 'tool_call' && !done && i.tool === 'apply_patch')
      return tr('activity.editing_files')
  } catch {}
}
// Expose completed test names only, never raw command output or agent prompts.
export function testProgress(log: string) {
  let passed = 0,
    failed = 0,
    skipped = 0,
    last = ''
  for (const line of log.split('\n').slice(0, -1)) {
    if (/^✖ failing tests:/.test(line)) break
    const m = line.match(/^\s*([✔✖﹣]) (.+?) \([\d.]+ms\)\s*$/)
    if (!m) continue
    if (m[1] === '✔') passed++
    else if (m[1] === '✖') failed++
    else skipped++
    last = m[1] + ' ' + clean(m[2]).slice(0, 180)
  }
  return { passed, failed, skipped, last }
}
function progress(
  dir: string,
  files: string[],
  phase: string,
  attempt: number,
  since: number,
) {
  const role = started[phase]
  const prefix = attempt + '-'
  const logs = files
    .filter(
      (f) =>
        f.startsWith(prefix) &&
        (role ? f === prefix + role + '.jsonl' : f.endsWith('.log')),
    )
    .map((f) => ({
      name: f.slice(prefix.length, -4),
      path: join(dir, f),
      stat: statSync(join(dir, f)),
    }))
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
  const log = logs[0]
  const testing = phase === 'TESTING'
  const check = testing ? log?.name : undefined
  const tests =
    log &&
    (check === 'test:e2e' || check === 'test') &&
    log.stat.size <= 2097152
      ? testProgress(readFileSync(log.path, 'utf8'))
      : undefined
  return {
    role: role ?? 'system',
    since,
    updated: Math.max(since, log?.stat.mtimeMs ?? 0),
    check,
    tests,
  }
}
export function activity(dir: string, running: boolean, summaryOnly = false) {
  const t = taskSchema.parse(
    JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')),
  )
  const entries: { role: string; at: number; text: string; step: number }[] = []
  const files = readdirSync(dir)
  const phases = files.includes('events.log')
    ? readFileSync(join(dir, 'events.log'), 'utf8').split('\n')
    : []
  const times = new Map<number, number>()
  let step = 0
  entries.push({
    role: 'system',
    at: statSync(dir).birthtimeMs,
    text: tr('activity.created') + t.id,
    step: 0,
  })
  for (const line of phases) {
    const m = line.match(/^(\S+) SOH-\d+ (\w+) fix=(\d+)/)
    if (!m) continue
    if (
      !['PAUSED', 'NEEDS_INPUT', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(
        m[2],
      )
    )
      step++
    const at = Date.parse(m[1])
    entries[0].at = Math.min(entries[0].at, at)
    if (!times.has(step)) times.set(step, at)
    entries.push({
      role: 'system',
      at,
      text: m[2] + tr('activity.fixes') + m[3],
      step:
        step +
        (['PAUSED', 'NEEDS_INPUT', 'COMPLETED', 'FAILED'].includes(m[2])
          ? 0.9
          : 0),
    })
  }
  const revisions: { step: number; summary: string }[] = []
  const reviews: {
    step: number
    decision: string
    summary: string
    revision?: string
  }[] = []
  const agents = Object.keys(roles).map((key) => {
    const role = key as Role
    const logs = [
      ...new Set(
        files
          .filter(
            (f) =>
              f.endsWith('-' + role + '.jsonl') ||
              f.endsWith('-' + role + '.timing.json'),
          )
          .map((f) => parseInt(f))
          .filter(Number.isInteger),
      ),
    ].sort((a, b) => a - b)
    let state = tr('activity.waiting'),
      last = '',
      startedAt: number | null = null,
      stoppedAt: number | null = null,
      elapsed = 0,
      activeSince: number | null = null,
      estimated = false
    const active = started[t.phase] === role
    for (const n of logs) {
      const prefix = n + '-' + role,
        log = prefix + '.jsonl'
      const timing = prefix + '.timing.json'
      const stamp = files.includes(timing)
        ? JSON.parse(readFileSync(join(dir, timing), 'utf8'))
        : null
      const at =
        stamp?.startedAt ?? times.get(n) ?? statSync(join(dir, log)).birthtimeMs
      startedAt ??= at
      if (
        active &&
        running &&
        !t.hold &&
        n === t.attempt &&
        !stamp?.stoppedAt
      ) {
        activeSince = at
        stoppedAt = null
      } else {
        const fallback = files.includes(log) ? log : timing
        const end = stamp?.stoppedAt ?? statSync(join(dir, fallback)).mtimeMs
        if (!stamp?.stoppedAt) estimated = true
        stoppedAt = Math.max(at, end)
        elapsed += Math.max(0, end - at)
      }
      state = tr('activity.interrupted')
      last = ''
      if (!summaryOnly && files.includes(log)) {
        const timestamps = files.includes(log + '.times')
          ? readFileSync(join(dir, log + '.times'), 'utf8').split('\n')
          : []
        for (const [index, line] of readFileSync(join(dir, log), 'utf8')
          .split('\n')
          .entries()) {
          const text = action(line)
          if (!text) continue
          last = text
          entries.push({
            role,
            at: Number(timestamps[index]?.split(' ')[1]) || at,
            text,
            step: n + 0.1,
          })
        }
      }
      const result = join(dir, log.replace(/jsonl$/, 'json'))
      try {
        const reply = JSON.parse(readFileSync(result, 'utf8'))
        state =
          (
            {
              approved: tr('activity.approved'),
              ready: tr('activity.done'),
              changes: tr('activity.changes_requested'),
              input: tr('activity.response_required'),
            } as Record<string, string>
          )[reply.decision] ?? state
        last = clean(reply.summary)
        if (role === 'developer' && reply.decision === 'ready')
          revisions.push({ step: n, summary: last })
        if (
          role === 'reviewer' &&
          roles.reviewer.includes(reply.decision) &&
          last &&
          !(
            n === t.attempt &&
            t.phase === 'REVIEWING' &&
            t.hold !== 'NEEDS_INPUT'
          )
        )
          reviews.push({ step: n, decision: reply.decision, summary: last })
      } catch {}
    }
    if (active && running && logs.at(-1) !== t.attempt)
      last = tr('activity.preparing_session')
    if (active)
      state =
        t.hold === 'NEEDS_INPUT'
          ? tr('activity.response_required')
          : t.hold
            ? tr('activity.paused')
            : running
              ? tr('activity.running_alt')
              : tr('activity.interrupted')
    if (role === 'reviewer') {
      for (const [i, review] of reviews.entries()) {
        if (review.decision === 'changes')
          review.revision = revisions
            .filter(
              (r) =>
                r.step > review.step &&
                r.step < (reviews[i + 1]?.step ?? Infinity),
            )
            .at(-1)?.summary
      }
      const previous = reviews.at(-1)
      if (previous?.revision && !['FAILED', 'CANCELLED'].includes(t.phase)) {
        state = active
          ? t.hold === 'NEEDS_INPUT'
            ? tr('activity.response_required')
            : t.hold
              ? tr('activity.recheck_paused')
              : running
                ? tr('activity.reviewing_again')
                : tr('activity.recheck_interrupted')
          : tr('activity.awaiting_recheck')
        last = tr('activity.sonya_updated_the_code_a_new')
      } else if (previous?.decision === 'changes' && t.phase === 'DEVELOPING') {
        state = tr('activity.returned_for_changes')
      }
    }
    if (t.phase === 'CANCELLED' && state === tr('activity.waiting'))
      state = tr('activity.cancelled')
    return {
      role,
      ...(role === 'reviewer' ? { reviews } : {}),
      state,
      last: summaryOnly ? '' : last,
      count: logs.length,
      startedAt,
      stoppedAt,
      elapsed,
      activeSince,
      estimated,
    }
  })
  const checks = []
  if (!summaryOnly && files.includes('checks.jsonl'))
    for (const line of readFileSync(join(dir, 'checks.jsonl'), 'utf8').split(
      '\n',
    )) {
      try {
        const c = JSON.parse(line)
        checks.push(c)
        entries.push({
          role: 'system',
          at: c.started,
          text:
            c.name +
            tr('activity.exit_code') +
            (c.code ?? '—') +
            ' · ' +
            c.ms +
            tr('activity.ms'),
          step: c.attempt + 0.2,
        })
      } catch {}
    }
  if (
    t.phase === 'CANCELLED' ||
    (t.hold && !entries.at(-1)?.text.startsWith(t.hold))
  )
    entries.push({
      role: 'system',
      at: statSync(join(dir, 'task.json')).mtimeMs,
      text: t.hold ?? t.phase,
      step: t.attempt + 1,
    })
  if (t.approvedAt)
    entries.push({
      role: 'system',
      at: t.approvedAt,
      text: tr('activity.approved_as_reference') + t.commit,
      step: t.attempt + 1.5,
    })
  if (t.rollback)
    entries.push({
      role: 'system',
      at: t.rollback.at,
      text:
        tr('activity.rolled_back') +
        t.rollback.branch +
        ' · ' +
        (t.rollback.reverse ?? tr('activity.draft_archived')),
      step: t.attempt + 2,
    })
  return {
    ...(running && !t.hold && !terminal(t)
      ? {
          progress: progress(
            dir,
            files,
            t.phase,
            t.attempt,
            times.get(step) ?? statSync(join(dir, 'task.json')).mtimeMs,
          ),
        }
      : {}),
    budget: t.budget,
    attempt: t.attempt,
    rollback: t.rollback,
    id: t.id,
    origin: t.origin,
    attachments: t.attachments,
    request: t.request,
    phase: t.phase,
    quotaRetryAt: t.quotaRetryAt,
    hold: t.hold,
    reason: t.reason ? clean(t.reason) : undefined,
    agents,
    cancelling: running && files.includes('cancel'),
    pausing: running && files.includes('pause'),
    entries: entries.sort((a, b) => a.step - b.step),
    base: t.base,
    sourceFiles: t.sourceFiles,
    approvedAt: t.approvedAt,
    plan: t.plan,
    changes: t.changes,
    files: t.files,
    review: t.review,
    ...(checks.length ? { checks } : {}),
    fixes: t.fixes,
    commit: t.commit,
  }
}
export async function commits(repo: string) {
  const { stdout } = await exec(
    'git',
    ['log', '--all', '--date-order', '-z', '--format=%H%x00%ct%x00%an%x00%s'],
    { cwd: repo, maxBuffer: 16000000 },
  )
  const fields = stdout.split('\0'),
    out = []
  for (let i = 0; i + 3 < fields.length; i += 4)
    out.push({
      hash: fields[i],
      at: Number(fields[i + 1]) * 1000,
      author: fields[i + 2],
      subject: fields[i + 3],
    })
  return out
}
export async function live(workspace: string, selected: string | null) {
  const base = join(workspace, 'tasks')
  const ids = readdirSync(base)
    .filter((id) => idSchema.safeParse(id).success)
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  const rehearsals = join(workspace, 'rehearsals')
  const demos = existsSync(rehearsals)
    ? readdirSync(rehearsals)
        .filter((id) => /^\d{4}-\d{2}-\d{2}$/.test(id))
        .map((d) => 'demo-' + d)
    : []
  const choices = [...ids, ...demos]
  const current = selected && choices.includes(selected) ? selected : choices[0]
  const repo = repository(workspace)
  const { stdout } = await exec(
    'git',
    ['--no-optional-locks', 'status', '--porcelain'],
    {
      cwd: repo,
    },
  )
  const busy = windows
    ? occupied(join(workspace, 'lock'))
    : await exec('flock', [
        '-n',
        '-E',
        '73',
        join(workspace, 'lock'),
        '/bin/true',
      ]).then(
        () => false,
        () => true,
      )
  const detail = current
    ? activity(
        current.startsWith('demo-')
          ? join(rehearsals, current.slice(5))
          : join(base, current),
        busy && current === ids[0],
      )
    : null
  const latestDetail =
    current === ids[0]
      ? detail
      : ids.length
        ? activity(join(base, ids[0]), busy, true)
        : null
  const original =
    ids.length ||
    (await exec('git', ['rev-parse', '--verify', 'HEAD'], { cwd: repo }).then(
      () => true,
      () => false,
    ))
      ? approved(repo)
      : undefined
  let source
  if (original)
    try {
      const { base, stamp, paths, skipped } = fresh(repo, original)
      source = { base, stamp, paths, skipped }
    } catch (e) {
      source = {
        error:
          e instanceof Error && publicMessage(e.message)
            ? e.message
            : tr('activity.could_not_refresh_the_project'),
      }
    }
  return {
    approved: original,
    source,
    latestDetail: latestDetail && { ...latestDetail, entries: [] },
    detail,
    current,
    choices,
    busy,
    dirty: !!stdout,
    latest: ids[0],
  }
}
export const commandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('accept-head'),
    base: z.string().regex(/^[a-f0-9]{40}$/),
    head: z.string().regex(/^[a-f0-9]{40}$/),
  }),
  z.strictObject({
    action: z.literal('approve'),
    id: idSchema,
    commit: z.string().regex(/^[a-f0-9]{40}$/),
  }),
  z.strictObject({
    action: z.literal('rollback'),
    id: idSchema,
    token: z.uuid().optional(),
  }),
  z.strictObject({
    action: z.literal('add'),
    attachments: uploads.optional(),
    request: z.string().trim().min(1).max(20000),
    head: z.boolean(),
  }),
  z.strictObject({
    action: z.enum(['run', 'pause', 'cancel', 'resume']),
    id: idSchema,
    extra: extensionSchema.optional(),
    answer: z.string().trim().max(4000).optional(),
  }),
])

export async function control(
  root: string,
  workspace: string,
  raw: unknown,
  automatic?: number,
) {
  const input = commandSchema.parse(raw)
  const cli = [join(root, 'src/index.ts'), '--project=' + projectId(workspace)]
  if (input.action === 'accept-head') {
    const r = await execute(root, process.execPath, [
      ...cli,
      input.action,
      input.base,
      input.head,
    ])
    if (r.code)
      throw Error(
        publicMessage(r.output)
          ? r.output
          : tr('activity.could_not_approve_this_version'),
      )
    return { id: input.head }
  }
  if (input.action === 'approve') {
    const r = await execute(root, process.execPath, [
      ...cli,
      'approve',
      input.id,
      input.commit,
    ])
    if (r.code)
      throw Error(
        publicMessage(r.output)
          ? r.output
          : tr('activity.could_not_approve_this_version'),
      )
    return { id: input.id }
  }
  if (input.action === 'rollback') {
    const r = await execute(root, process.execPath, [
      ...cli,
      'rollback',
      input.id,
      ...(input.token ? [input.token] : []),
    ])
    if (r.code)
      throw Error(
        publicMessage(r.output)
          ? r.output
          : tr('activity.check_git_status_and_the_task'),
      )
    return JSON.parse(r.output) as {
      id: string
      token?: string
      preview?: unknown
    }
  }
  if (input.action === 'add') {
    const r = await execute(
      root,
      process.execPath,
      [
        ...cli,
        'add',
        '--web',
        ...(input.attachments?.length ? ['--files'] : []),
        ...(input.head ? ['--head'] : []),
      ],
      input.attachments?.length ? JSON.stringify(input) : input.request,
    )
    if (r.code)
      throw Error(
        publicMessage(r.output)
          ? r.output
          : tr('activity.check_the_project_and_its_unfinished'),
      )
    const id = r.output.split('\n').at(-1)?.split(' ')[0]
    return { id: idSchema.parse(id) }
  }
  const { id, action } = input
  const dir = join(workspace, 'tasks', id)
  if (!existsSync(join(dir, 'task.json')))
    throw Error(tr('activity.task_not_found'))
  const t = taskSchema.parse(
    JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')),
  )
  if (t.id !== id || terminal(t)) throw Error(tr('activity.task_finished'))
  if (input.extra && action !== 'resume')
    throw Error(tr('activity.you_can_increase_the_budget_when'))
  if (
    automatic !== undefined &&
    (action !== 'resume' || automatic !== t.quotaRetryAt || t.hold !== 'PAUSED')
  )
    throw Error('Stale quota pause')
  if (action === 'resume') prepareResume(t, input.extra)
  if (action === 'pause' || action === 'cancel') {
    if (action === 'cancel' && (await live(workspace, id)).busy) {
      if (t.phase === 'COMMITTING')
        throw Error(tr('activity.commit_in_progress'))
      save(join(dir, 'cancel'), { id })
      return { id }
    }
    const r = await execute(root, process.execPath, [...cli, action, id])
    if (r.code) throw Error(tr('activity.pause_the_task_and_wait_for'))
    return { id }
  }
  if (action === 'run' && (t.hold || t.phase !== 'PENDING'))
    throw Error(tr('activity.refresh_the_task_status'))
  if (t.hold === 'NEEDS_INPUT' && !input.answer)
    throw Error(tr('activity.enter_your_response'))
  const state = await live(workspace, id)
  if (state.source?.error) throw Error(state.source.error)
  if (t.phase !== 'PENDING' && state.source?.base !== t.base)
    throw Error(tr('activity.project_changed_cancel_the_outdated_task'))
  if (state.busy) throw Error(tr('activity.task_already_running'))
  if (windows && occupied(join(storage(workspace), 'runner.lock')))
    throw Error(tr('activity.another_project_is_running'))
  if (!windows)
    await exec('flock', [
      '-n',
      join(storage(workspace), 'runner.lock'),
      '/bin/true',
    ]).catch(() => {
      throw Error(tr('activity.another_project_is_running'))
    })
  const token = randomUUID()
  save(join(dir, 'launch-' + token + '.json'), {
    automatic,
    extra: input.extra,
    answer: input.answer ?? '',
    attempt: t.attempt,
    phase: t.phase,
    hold: t.hold,
  })
  if (
    windows ||
    process.env.KOSH_MANUAL === '1' ||
    !existsSync('/run/systemd/system') ||
    !process.env.XDG_RUNTIME_DIR
  ) {
    await background(root, [...cli, action], {
      ...process.env,
      KOSH_TARGET: id,
      KOSH_LAUNCH: token,
    })
    return { id }
  }
  const result = await execute(root, 'systemd-run', [
    '--user',
    '--quiet',
    '--collect',
    '--unit=kosh-task-' + projectId(workspace) + '-' + id,
    '--property=Type=exec',
    '--property=UMask=0077',
    '--property=KillMode=control-group',
    '--working-directory=' + root,
    '--setenv=PATH=' + process.env.PATH,
    '--setenv=KOSH_TARGET=' + id,
    '--setenv=KOSH_LAUNCH=' + token,
    process.execPath,
    ...cli,
    action,
  ])
  if (result.code)
    throw Error(tr('activity.could_not_start_the_background_service'))
  return { id }
}

export async function commitFiles(repo: string, hash: string) {
  if (!/^[a-f0-9]{40}$/.test(hash)) throw Error('Invalid hash')
  if (!(await commits(repo)).some((c) => c.hash === hash))
    throw Error('Unknown commit')
  const { stdout } = await exec(
    'git',
    [
      '-c',
      'core.quotepath=false',
      'show',
      '--format=',
      '--stat=130',
      '--no-ext-diff',
      '--no-textconv',
      hash,
      '--',
    ],
    { cwd: repo, maxBuffer: 4000000 },
  )
  return stdout.trim() || tr('activity.no_file_changes')
}

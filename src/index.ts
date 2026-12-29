#!/usr/bin/env node
import { ready } from './auto-resume.ts'
import { decodeFiles, saveTask } from './attachments.ts'
import { reserve, windows } from './platform.ts'
import { tr, language, saveLanguage } from './i18n.ts'
import { browser } from './browser.ts'
import { searchLocal, libraryEnabled } from './library.ts'
import { latest as fresh } from './source.ts'
import {
  selectProject,
  repository,
  defaultProject,
  home,
  editProject,
  listProjects,
} from './projects.ts'
import { replaceArt } from './sections.ts'
import { projectCli } from './intake.ts'
import { approveAndPublish } from './deploy.ts'
import { approved, acceptHead } from './references.ts'
import { rollback } from './rollback.ts'
import { binary, checkArguments } from './isolation.ts'
import { prepareResume, settings, monitored } from './budget.ts'
import { join, resolve } from 'node:path'
import {
  existsSync,
  readFileSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
  watch,
  unlinkSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { idSchema, taskSchema } from './model.ts'
import { agent, execute, probe, required, save } from './runtime.ts'
import { run, terminal } from './pipeline.ts'

process.umask(0o077)
const root = resolve(
  import.meta.dirname,
  import.meta.dirname.endsWith('/dist/src') ? '../..' : '..',
)
const baseDir = resolve(root, '../ai-workspace')
const selected = process.argv[2]?.startsWith('--project=')
  ? process.argv[2].slice(10)
  : defaultProject(baseDir)
const workspace = selectProject(baseDir, selected)
const repo = repository(workspace)
const tasks = join(workspace, 'tasks')
const trees = join(workspace, 'worktrees')
for (const d of [tasks, trees]) mkdirSync(d, { recursive: true })
const [command, ...args] = process.argv.slice(
  process.argv[2]?.startsWith('--project=') ? 3 : 2,
)
const ids = () =>
  readdirSync(tasks)
    .filter((id) => idSchema.safeParse(id).success)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
const load = (id: string) =>
  taskSchema.parse(
    JSON.parse(
      readFileSync(join(tasks, idSchema.parse(id), 'task.json'), 'utf8'),
    ),
  )
const status = () => required(repo, 'git', ['status', '--porcelain'])
const help = tr('index.kosh_kosh_orch_orchestra_kosh_create')
async function main() {
  if (command === 'language') {
    if (args.length) saveLanguage(baseDir, args[0])
    console.log(language())
    return
  }
  if (command === 'index' || command === 'search') {
    if (!libraryEnabled(workspace))
      throw Error(tr('dashboard.the_librarian_is_disabled_in_kosh'))
    const q = command === 'index' ? '' : args.join(' ').trim()
    if (!q && command === 'search')
      throw Error(tr('index.enter_a_search_query'))
    const base = fresh(repo, approved(repo)).base
    const result = await searchLocal(root, workspace, base, q)
    if (fresh(repo, approved(repo)).base !== base)
      throw Error(tr('dashboard.project_changed_repeat_your_search'))
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (command === 'create' || command === 'chat')
    return projectCli(baseDir, command, args)
  if (['add-user', 'remove-user', 'list-users'].includes(command)) {
    const { manageUser } = await import('./users.ts')
    manageUser(command, args)
    return
  }
  if (['dashboard', 'serve', 'history', 'stats'].includes(command)) {
    const { dashboard, serve, stats } = await import('./dashboard.ts')
    if (command === 'serve') return serve(root, baseDir)
    if (command === 'dashboard') return dashboard(baseDir)
    if (command === 'history') {
      const { history } = await import('./metrics.ts')
      console.table(
        history(tasks).tasks.map((t) => ({
          id: t.id,
          status: t.status,
          request: t.request.slice(0, 55),
          checks: t.checks.length,
          tokens: t.total.total,
        })),
      )
      return
    }
    return stats(tasks)
  }

  if (
    [
      'art',
      'accept-head',
      'approve',
      'rollback',
      'edit-project',
      'add',
      'run',
      'resume',
      'verify',
      'cancel',
    ].includes(command) &&
    (windows || !process.env.ORCHESTRA_LOCKED)
  ) {
    if (windows) {
      const locks = [join(workspace, 'lock')]
      if (['run', 'verify', 'resume'].includes(command))
        locks.push(join(baseDir, 'runner.lock'))
      for (const file of locks) {
        const release = reserve(file)
        if (!release) throw Error(tr('index.another_task_is_running'))
        process.once('exit', release)
      }
    } else {
      const r = spawnSync(
        'flock',
        [
          '-n',
          '-E',
          '73',
          join(workspace, 'lock'),
          ...(['run', 'verify', 'resume'].includes(command)
            ? ['flock', '-n', '-E', '73', join(baseDir, 'runner.lock')]
            : []),
          process.execPath,
          ...process.argv.slice(1),
        ],
        { stdio: 'inherit', env: { ...process.env, ORCHESTRA_LOCKED: 'yes' } },
      )
      if (r.error) throw r.error
      if (r.status === 73) throw Error(tr('index.another_task_is_running'))
      process.exitCode = r.status ?? 1
      return
    }
  }
  if (command === 'doctor') {
    console.log(
      repo,
      (await status()) || 'clean',
      await required(repo, binary, ['--version']),
    )
    await probe(root)
    console.log(tr('cli.sandbox'))
    return
  }
  if (command === 'rollback') {
    if (
      load(args[0]).approvedAt &&
      ids()
        .map(load)
        .some((t) => !terminal(t))
    )
      throw Error(tr('index.finish_or_cancel_the_current_task'))
    console.log(JSON.stringify(rollback(workspace, args[0], args[1])))
    return
  }
  if (command === 'edit-project') {
    console.log(
      JSON.stringify({
        updated: editProject(workspace, JSON.parse(readFileSync(0, 'utf8'))),
      }),
    )
    return
  }
  const list = ids().map(load)
  const active = list.find((t) => !terminal(t))
  if (command === 'art') {
    if (active) throw Error(tr('index.finish_the_current_task_first'))
    const id =
      'SOH-' +
      String(Number(list.at(-1)?.id.slice(4) ?? 0) + 1).padStart(4, '0')
    console.log(
      JSON.stringify(
        replaceArt(workspace, id, JSON.parse(readFileSync(0, 'utf8'))),
      ),
    )
    return
  }
  if (command === 'accept-head') {
    if (active) throw Error(tr('index.finish_or_cancel_the_current_task'))
    console.log(JSON.stringify(acceptHead(workspace, args[0], args[1])))
    return
  }
  if (command === 'approve') {
    if (active) throw Error(tr('index.finish_or_cancel_the_current_task'))
    console.log(
      JSON.stringify(await approveAndPublish(workspace, args[0], args[1])),
    )
    return
  }
  if (command === 'add') {
    if (active) throw Error(tr('index.unfinished_task') + active.id)
    const id =
      'SOH-' +
      String(Number(list.at(-1)?.id.slice(4) ?? 0) + 1).padStart(4, '0')
    if (args.includes('--head'))
      throw Error(tr('index.the_head_flag_is_obsolete_check'))
    const source = fresh(repo, approved(repo, true)),
      base = source.base
    const origin =
      args[0] === '--codex' ? 'codex' : args[0] === '--web' ? 'web' : 'cli'
    if (origin === 'codex' && args.length !== 1)
      throw Error(tr('index.pass_the_task_text_via_stdin'))
    const payload =
      origin === 'web' && args[1] === '--files'
        ? JSON.parse(readFileSync(0, 'utf8'))
        : undefined
    const files = decodeFiles(payload ? payload.attachments : [])
    const task = taskSchema.parse({
      attachments: files.length ? files.map((f) => f.info) : undefined,
      origin,
      budget: { caps: settings(workspace) },
      id,
      base,
      sourceApproved: source.approved,
      sourceFiles: source.paths,
      request: payload
        ? payload.request
        : origin !== 'cli'
          ? readFileSync(0, 'utf8')
          : args.join(' '),
      phase: 'PENDING',
      fixes: 0,
      attempt: 0,
      checks: [],
      answers: [],
      files: [],
    })
    saveTask(tasks, task, files)
    console.log(id, base)
    return
  }
  const task =
    command === 'report' && args[0] ? load(args[0]) : (active ?? list.at(-1))
  if (
    ![
      'run',
      'verify',
      'resume',
      'cancel',
      'pause',
      'status',
      'watch',
      'report',
    ].includes(command)
  ) {
    console.log(help)
    return
  }
  if (!task) {
    console.log(tr('index.no_tasks'))
    return
  }
  const dir = join(tasks, task.id)
  const cwd = join(trees, task.id)
  const show = () => {
    const t = load(task.id)
    console.log(
      t.id,
      t.rollback ? 'ROLLED_BACK' : (t.hold ?? t.phase),
      t.phase,
      t.request,
      tr('cli.fixes'),
      t.fixes,
      t.reason ?? '',
    )
  }
  if (command === 'report') {
    console.log(JSON.stringify({ ...task, worktree: cwd }, null, 2))
    return
  }
  if (command === 'status') {
    show()
    return
  }
  if (command === 'watch') {
    show()
    if (!terminal(task))
      watch(dir, (_, file) => {
        if (file === 'task.json') show()
      })
    return
  }
  if (!active) throw Error(tr('index.no_active_task'))
  let extension: unknown
  if (process.env.KOSH_TARGET) {
    if (
      process.env.KOSH_TARGET !== task.id ||
      !/^[-a-f0-9]{36}$/.test(process.env.KOSH_LAUNCH ?? '')
    )
      throw Error(tr('index.request_mismatch'))
    const file = join(dir, 'launch-' + process.env.KOSH_LAUNCH + '.json')
    const { answer, attempt, phase, hold, extra, automatic } = JSON.parse(
      readFileSync(file, 'utf8'),
    )
    unlinkSync(file)
    if (task.attempt !== attempt || task.phase !== phase || task.hold !== hold)
      throw Error(tr('index.task_state_changed'))
    if (automatic !== undefined) {
      if (
        command !== 'resume' ||
        extra ||
        answer ||
        automatic !== task.quotaRetryAt ||
        !(await ready(workspace, task))
      )
        return
      console.log('KOSH: quota restored', task.id)
    }
    extension = extra
    if (answer) args.push(answer)
  } else if (command === 'resume') {
    const extra = { attempt: task.attempt, five: 0, week: 0 }
    while (args[0]?.startsWith('--add-')) {
      const m = /^--add-(five|week)=([1-9]\d?)$/.exec(args.shift()!)
      if (!m) throw Error(tr('index.use_add_five_5_or_add'))
      extra[m[1] as 'five' | 'week'] = Number(m[2])
      extension = extra
    }
  }
  if (command === 'cancel') {
    if (args[0] !== active.id) throw Error(tr('index.expected_id') + active.id)
    delete active.quotaRetryAt
    delete active.hold
    active.phase = 'CANCELLED'
    save(join(dir, 'task.json'), active)
    console.log(active.id, 'CANCELLED')
    return
  }
  if (command === 'pause') {
    if (args[0] && args[0] !== active.id) throw Error(tr('index.task_mismatch'))
    writeFileSync(join(dir, 'pause'), '')
    console.log(tr('index.pause_after_the_current_stage'))
    return
  }
  const source = fresh(repo, approved(repo, true))
  if (task.phase === 'PENDING' && !existsSync(cwd)) {
    task.base = source.base
    task.sourceApproved = source.approved
    task.sourceFiles = source.paths
    save(join(dir, 'task.json'), task)
  } else if (task.base !== source.base)
    throw Error(tr('index.files_changed_cancel_the_outdated_task'))
  const verifyOnly = command === 'verify'
  if (verifyOnly) {
    if (
      selected !== home ||
      args[0] !== task.id ||
      !task.hold ||
      !task.tree ||
      !['DEVELOPING', 'TESTING', 'REVIEWING'].includes(task.phase)
    )
      throw Error(tr('index.a_paused_game_task_with_a'))
    task.phase = 'TESTING'
    delete task.hold
  }
  if (task.hold && command !== 'resume')
    throw Error(tr('index.use_orchestra_resume'))
  if (task.hold === 'NEEDS_INPUT' && !args.length)
    throw Error(tr('index.add_your_response_after_resume'))
  if (command === 'resume') prepareResume(task, extension)
  if (command === 'resume' && args.length) task.answers.push(args.join(' '))
  delete task.hold
  delete task.quotaRetryAt
  delete task.reason
  const requestPause = () => writeFileSync(join(dir, 'pause'), '')
  process.on('SIGINT', requestPause)
  process.on('SIGTERM', requestPause)
  process.on('SIGHUP', requestPause)
  const project = listProjects(workspace)
  const mobile = project.template === 'android'
  await run(task, repo, dir, cwd, {
    mobile,
    verifyOnly,
    preview:
      selected === home &&
      process.platform === 'linux' &&
      existsSync(join(workspace, 'enable-preview'))
        ? async (commit) =>
            (await import('./preview.ts')).makePreview(cwd, dir, commit)
        : undefined,
    browser: selected === home ? (log) => browser(cwd, log) : undefined,
    generic: selected !== home,
    ensureCurrent: () => {
      if (fresh(repo, approved(repo)).stamp !== source.stamp)
        throw Error(tr('index.project_files_changed_check_them_before'))
    },
    preflight: () => probe(root),
    ask: (role, t) =>
      monitored(t, dir, (signal) =>
        agent(
          root,
          dir,
          cwd,
          repo,
          project.description,
          workspace,
        )(role, t, signal),
      ),
    check: (args, log) =>
      execute(cwd, binary, checkArguments(args, repo, mobile), '', log),
  })
  try {
    ;(await import('./push.ts')).enqueueNotice(baseDir, selected, task)
  } catch {
    console.warn('KOSH: notification queue unavailable')
  }
  if (task.phase !== 'COMPLETED' && !(verifyOnly && task.phase === 'REVIEWING'))
    process.exitCode = 1
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})

import { QuotaPause } from './quota.ts'
import { tr } from './i18n.ts'
import { browserSkip } from './browser-scope.ts'
import { browserCounts } from './browser.ts'
import { writeEntry } from './changelog.ts'
import { summary } from './metrics.ts'
import {
  existsSync,
  readFileSync,
  appendFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, normalize } from 'node:path'
import { retry, type Task, type Role, type Reply } from './model.ts'
import { required, execute, save } from './runtime.ts'

export interface Runner {
  ensureCurrent?: () => void
  generic?: boolean
  mobile?: boolean
  verifyOnly?: boolean
  preview?: (commit: string) => Promise<void>
  browser?: (log: string) => ReturnType<typeof execute>
  preflight: () => Promise<void>
  ask: (role: Role, t: Task) => Promise<Reply>
  check: (args: string[], log: string) => ReturnType<typeof execute>
}
export const terminal = (t: Task) =>
  t.phase === 'CANCELLED' || t.phase === 'FAILED' || t.phase === 'COMPLETED'
export async function run(
  t: Task,
  repo: string,
  dir: string,
  cwd: string,
  runner: Runner,
) {
  const branch = 'ai/' + t.id
  const git = (...args: string[]) => required(cwd, 'git', args)
  const checkpoint = () => {
    save(join(dir, 'task.json'), t)
    const line = [
      new Date().toISOString(),
      t.id,
      t.hold ?? t.phase,
      'fix=' + t.fixes,
      t.reason ?? '',
    ].join(' ')
    console.log(line)
    appendFileSync(join(dir, 'events.log'), line + '\n')
  }
  const verify = async () => {
    if (
      normalize(await git('rev-parse', '--show-toplevel')) !== cwd ||
      (await git('branch', '--show-current')) !== branch ||
      (await git('rev-parse', 'HEAD')) !== t.base
    )
      throw Error(tr('pipeline.worktree_branch_or_head_changed'))
  }
  const allowed = runner.mobile
    ? /^(app\/src\/|docs\/|CHANGELOG\.md$)/
    : runner.generic
      ? /^(src\/|tests\/|docs\/|CHANGELOG\.md$)/
      : /^(README\.md$|apps\/game\/index\.html$|apps\/game\/src\/|packages\/game-engine\/src\/|apps\/game\/e2e\/|docs\/|CHANGELOG\.md$)/
  const stage = async () => {
    await verify()
    const files = await git(
      'ls-files',
      '-z',
      '--modified',
      '--others',
      '--exclude-standard',
    )
    const staged = await git('diff', '--cached', '--name-only', '-z')
    const all = [
      ...new Set([...files.split('\0'), ...staged.split('\0')].filter(Boolean)),
    ]
    if (
      files.length + staged.length > 100000 ||
      all.some(
        (f) =>
          (f !== 'MEMORY.md' &&
            !allowed.test(f) &&
            !/^assets\/references\/.+\.(png|webp|jpe?g)$/i.test(f)) ||
          /original-photo/i.test(f) ||
          /(^|\/)\.env|\.(pem|key)$/.test(f),
      )
    )
      throw Error(tr('pipeline.changes_outside_allowed_paths_check_git'))
    if (
      !existsSync(join(cwd, 'MEMORY.md')) ||
      !existsSync(join(cwd, 'AGENTS.md'))
    )
      throw Error(tr('pipeline.project_memory_and_rules_cannot_be'))
    if (all.length) await git('--literal-pathspecs', 'add', '--', ...all)
    t.files = (await git('diff', '--cached', '--name-only', '-z'))
      .split('\0')
      .filter(Boolean)
    if (
      !(await git('ls-files', '--stage', '--', 'MEMORY.md')).startsWith('100')
    )
      throw Error(tr('pipeline.memory_md_must_be_a_regular'))
    t.tree = await git('write-tree')
  }
  const unchanged = async () => {
    await verify()
    if (
      (await git('write-tree')) !== t.tree ||
      (await git('diff', '--name-only')) ||
      (await git('ls-files', '--others', '--exclude-standard'))
    )
      throw Error(tr('pipeline.code_changed_after_staging_recheck_required'))
  }
  const ask = async (role: Role) => {
    const reply = await runner.ask(role, t)
    if (reply.decision === 'input') {
      t.hold = 'NEEDS_INPUT'
      t.reason = reply.summary
      return
    }
    return reply
  }
  try {
    await runner.preflight()
    while (!terminal(t) && !t.hold) {
      if (existsSync(join(dir, 'cancel'))) break
      if (existsSync(join(dir, 'pause'))) {
        unlinkSync(join(dir, 'pause'))
        t.hold = 'PAUSED'
        t.reason = tr('pipeline.paused_by_request')
        break
      }
      runner.ensureCurrent?.()
      t.attempt++
      checkpoint()
      switch (t.phase) {
        case 'PENDING':
          if (!existsSync(cwd))
            await required(repo, 'git', [
              'worktree',
              'add',
              '-b',
              branch,
              cwd,
              t.base,
            ])
          await verify()
          t.phase = 'SETUP'
          break
        case 'SETUP':
          await verify()
          for (const file of [
            'AGENTS.md',
            runner.generic ? 'docs/PROJECT.md' : 'docs/SHELTER_OF_HOPE_SPEC.md',
          ])
            readFileSync(join(cwd, file))
          if (!existsSync(join(cwd, 'MEMORY.md')))
            writeFileSync(
              join(cwd, 'MEMORY.md'),
              tr('pipeline.project_memory_decisions_open_questions'),
              { flag: 'wx' },
            )
          if (!runner.mobile)
            await required(
              cwd,
              'npm',
              [
                'ci',
                '--offline',
                '--ignore-scripts',
                '--no-audit',
                '--no-fund',
              ],
              '',
              join(dir, 'setup.log'),
            )
          t.phase = 'PLANNING'
          break
        case 'PLANNING': {
          await verify()
          const reply = await ask('conductor')
          if (reply) {
            t.plan = reply.summary
            t.phase = 'DEVELOPING'
          }
          break
        }
        case 'DEVELOPING': {
          await verify()
          const reply = await ask('developer')
          if (!reply) break
          t.changes = reply.summary
          t.checks = []
          delete t.review
          await verify()
          writeEntry(cwd, t.base, t.id, reply.changelog ?? reply.summary)
          await stage()
          if (
            !t.files.some((f) => f !== 'CHANGELOG.md' && f !== 'MEMORY.md') ||
            !t.files.includes('CHANGELOG.md')
          )
            retry(t, tr('pipeline.implement_the_project_changes_and_summarize'))
          else t.phase = 'TESTING'
          break
        }
        case 'TESTING': {
          await unchanged()
          t.checks = []
          const skip =
            runner.browser && !runner.mobile && !runner.verifyOnly
              ? browserSkip(cwd, [...t.files, ...(t.sourceFiles ?? [])])
              : undefined
          for (const script of runner.mobile
            ? [
                ':app:compileDebugKotlin',
                ':app:testDebugUnitTest',
                ':app:assembleDebug',
              ]
            : [
                'typecheck',
                'test',
                'build',
                ...(runner.browser && !skip ? ['test:e2e'] : []),
              ]) {
            const e2e = script === 'test:e2e'
            const started = Date.now()
            const log = join(dir, t.attempt + '-' + script + '.log')
            const record = (code: number | null, output: string) =>
              appendFileSync(
                join(dir, 'checks.jsonl'),
                JSON.stringify({
                  name: script,
                  attempt: t.attempt,
                  fix: t.fixes,
                  started,
                  ms: Date.now() - started,
                  code,
                  tests: e2e
                    ? browserCounts(output)
                    : script === 'test'
                      ? summary(output)
                      : undefined,
                }) + '\n',
              )
            const r = await (
              e2e
                ? runner.browser!(log)
                : runner.check(runner.mobile ? [script] : ['run', script], log)
            ).catch((e) => {
              record(null, '')
              throw e
            })
            const counts = browserCounts(r.output)
            if (
              e2e &&
              (/EACCES|EPERM|EADDRINUSE|browserType.launch|Executable doesn't exist|error while loading shared libraries|sudo:|Failed to start transient/i.test(
                r.output,
              ) ||
                (!counts.failed && (r.code || !counts.passed)) ||
                (!r.code && counts.failed) ||
                /[ℹ#] cancelled [1-9]/i.test(r.output))
            ) {
              record(null, r.output)
              throw Error(
                tr('pipeline.e2e_environment_could_not_confirm_the') +
                  r.output.slice(-600),
              )
            }
            record(r.code, r.output)
            t.checks.push(
              script +
                ': ' +
                r.code +
                (e2e
                  ? ' Chromium ' +
                    JSON.stringify(counts) +
                    (r.output.includes('Controller timeout:')
                      ? ' (pointer controls timeout 480s)'
                      : '')
                  : ''),
            )
            if (r.code) {
              if (runner.verifyOnly)
                throw Error(script + ' failed ' + r.output.slice(-1200))
              if (runner.mobile)
                throw Error(
                  tr('pipeline.android_check') +
                    script +
                    tr('pipeline.failed_check_gradle_jdk_17_sdk') +
                    r.output.slice(-400),
                )
              if (/bwrap:|usage limit|insufficient quota/i.test(r.output))
                throw Error(r.output.slice(-400))
              retry(t, script + ' failed\n' + r.output.slice(-4000))
              break
            }
          }
          if (t.phase === 'TESTING') {
            await unchanged()
            runner.ensureCurrent?.()
            if (skip) {
              t.checks.push(skip)
              appendFileSync(
                join(dir, 'events.log'),
                new Date().toISOString() +
                  ' ' +
                  t.id +
                  ' TESTING ' +
                  skip +
                  '\n',
              )
            }
            t.phase = 'REVIEWING'
            if (runner.verifyOnly) {
              t.hold = 'PAUSED'
              t.reason =
                tr('pipeline.all_checks_passed') +
                t.checks.at(-1) +
                tr('pipeline.click_resume_for_simba_to_review')
            }
          }
          break
        }
        case 'REVIEWING': {
          await unchanged()
          const reply = await ask('reviewer')
          if (!reply) break
          t.review = reply.summary
          if (reply.decision === 'approved') t.phase = 'COMMITTING'
          else retry(t, reply.summary)
          break
        }
        case 'COMMITTING':
          await unchanged()
          runner.ensureCurrent?.()
          await git(
            'commit',
            '-m',
            t.id + ' ' + t.request.split('\n')[0].slice(0, 100),
          )
          t.commit = await git('rev-parse', 'HEAD')
          if (runner.preview)
            try {
              await runner.preview(t.commit)
            } catch {
              appendFileSync(
                join(dir, 'events.log'),
                new Date().toISOString() + ' Preview build failed\n',
              )
            }
          t.phase = 'COMPLETED'
          break
      }
    }
  } catch (e) {
    t.hold = 'PAUSED'
    t.reason = e instanceof Error ? e.message : String(e)
    if (e instanceof QuotaPause && !existsSync(join(dir, 'pause')))
      t.quotaRetryAt = e.retryAt
  }
  if (!terminal(t) && existsSync(join(dir, 'cancel'))) {
    t.phase = 'CANCELLED'
    delete t.hold
    delete t.quotaRetryAt
    delete t.reason
  }
  checkpoint()
}

import { scheduleResume } from './auto-resume.ts'
import { attachmentLimit, readAttachment } from './attachments.ts'
import { providers } from './providers.ts'
import {
  tr,
  publicMessage,
  language,
  saveLanguage,
  renderAsset,
  refreshLanguage,
} from './i18n.ts'
import { teach, type Target } from './learning.ts'
import { monitor } from './resources.ts'
import {
  searchLocal,
  modelFile,
  libraryEnabled,
  libraryConfig,
} from './library.ts'
import { latest as fresh } from './source.ts'
import { deployment } from './deploy.ts'
import { pushService } from './push.ts'
import { home } from './projects.ts'
import { createReadStream, globSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { idSchema, taskSchema } from './model.ts'
import { approved } from './references.ts'
import { binary } from './isolation.ts'
import { execFile } from 'node:child_process'
import { pastArt, artHistory, taskReport, artSchema } from './sections.ts'
import {
  selectProject,
  repository,
  projectCommand,
  listProjects,
  createProject,
  defaultProject,
  projectId,
} from './projects.ts'
import { catalog, readReference } from './references.ts'
import { chatCommand, chatTurn } from './intake.ts'
import { execute } from './runtime.ts'
import {
  activity,
  commitFiles,
  live,
  commits,
  control,
  commandSchema,
} from './activity.ts'
import { preferences } from './budget.ts'
import { preferencesSchema } from './model.ts'
import { save } from './runtime.ts'
import { createServer } from 'node:http'
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fetchLimits, history, sessions } from './metrics.ts'

const host = '127.0.0.1:8787'
function secret(dir: string) {
  const path = join(dir, 'dashboard.key')
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32).toString('hex'), {
      flag: 'wx',
      mode: 0o600,
    })
  const token = readFileSync(path, 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid dashboard key')
  return token
}
export function dashboard(workspace: string) {
  console.log(
    tr('dashboard.private_link_do_not_share_it') +
      host +
      '/#' +
      secret(workspace),
  )
}
export async function stats(tasks: string) {
  const { days, ...local } = sessions()
  console.log(
    JSON.stringify(
      {
        local,
        tasks: history(tasks).tasks.length,
        limits: await fetchLimits().catch(() => null),
      },
      null,
      2,
    ),
  )
}
export function serve(root: string, baseDir: string) {
  const resources = monitor(root, baseDir)
  const key = secret(baseDir)
  const origins = new Set(['http://' + host])
  const file = join(baseDir, 'https-origin')
  if (existsSync(file)) {
    const origin = readFileSync(file, 'utf8').trim()
    if (!origin.startsWith('https://') || new URL(origin).origin !== origin)
      throw Error('Invalid HTTPS origin')
    origins.add(origin)
  }
  const owner = createHash('sha256').update(key).digest('hex')
  const push = pushService(
    baseDir,
    [...origins].find((s) => s.startsWith('https:')) ??
      'https://github.com/esiteq/kosh',
    undefined,
    (value) => value === owner,
  )
  const pushTimer = setInterval(
    () => push.flush().catch(() => console.warn('KOSH: push queue error')),
    5000,
  )
  pushTimer.unref()
  const resumeTimer = scheduleResume(baseDir, (ws, t) =>
    control(root, ws, { action: 'resume', id: t.id }, t.quotaRetryAt),
  )
  let limits: Awaited<ReturnType<typeof fetchLimits>> | undefined
  let next = 0,
    stale = false,
    loading: Promise<void> | undefined
  const authProviders = providers(baseDir, () => {
    next = 0
    limits = undefined
    stale = false
    loading?.finally(() => {
      next = 0
      limits = undefined
    })
  })
  const tickets = new Map<
    string,
    {
      ws: string
      base: string
      expires: number
      vector: Buffer
      targets: Target[]
    }
  >()
  let searching = false
  const assets = new Map([
    ['/', ['index.html', 'text/html']],
    [
      '/manifest.webmanifest',
      ['manifest.webmanifest', 'application/manifest+json'],
    ],
    ['/sw.js', ['sw.js', 'application/javascript']],
    ['/mobile.js', ['mobile.js', 'application/javascript']],
    ['/work.js', ['work.js', 'application/javascript']],
    ['/app.js', ['app.js', 'application/javascript']],
    ['/conductor.png', ['conductor.png', 'image/png']],
    ['/sonya.png', ['sonya.png', 'image/png']],
    ['/vasyl.png', ['vasyl.png', 'image/png']],
    ['/team.png', ['team.png', 'image/png']],
    ['/kosh.png', ['kosh.png', 'image/png']],
    ['/app.css', ['app.css', 'text/css']],
  ])
  return createServer(async (req, res) => {
    refreshLanguage(baseDir)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const fail = (n: number) => {
      res.statusCode = n
      res.end()
    }
    try {
      if (
        req.headers.host !== host ||
        !(
          req.method === 'GET' ||
          (req.method === 'POST' &&
            [
              '/api/library',
              '/api/push',
              '/api/feedback',
              '/api/search',
              '/api/providers',
              '/api/language',
              '/api/settings',
              '/api/tasks',
              '/api/projects',
              '/api/art',
            ].includes(req.url ?? ''))
        )
      )
        return fail(403)
      const asset = assets.get(req.url?.split('?')[0] ?? '')
      if (asset) {
        res.setHeader(
          'Content-Type',
          asset[1] === 'image/png' ? asset[1] : asset[1] + '; charset=utf-8',
        )
        const file = join(root, 'web', asset[0])
        return res.end(
          asset[1] === 'image/png'
            ? readFileSync(file)
            : renderAsset(asset[0], readFileSync(file, 'utf8')),
        )
      }
      const url = new URL(req.url ?? '/', 'http://' + host)
      if (
        ![
          '/api',
          '/api/push',
          '/api/feedback',
          '/api/search',
          '/api/library',
          '/api/attachment',
          '/api/preview',
          '/api/resources',
          '/api/about',
          '/api/providers',
          '/api/language',
          '/api/settings',
          '/api/tasks',
          '/api/projects',
          '/api/live',
          '/api/references',
          '/api/art',
          '/api/report',
          '/api/commits',
        ].includes(url.pathname)
      )
        return fail(404)
      if (req.headers.authorization !== 'Bearer ' + key) return fail(401)
      res.setHeader('Content-Type', 'application/json')
      if (url.pathname === '/api/push' && req.method === 'GET')
        return res.end(JSON.stringify({ publicKey: push.publicKey }))
      if (url.pathname === '/api/about') {
        const { version } = JSON.parse(
          readFileSync(join(root, 'package.json'), 'utf8'),
        )
        const changes = readFileSync(
          join(root, language() === 'en' ? 'CHANGELOG.en.md' : 'CHANGELOG.md'),
          'utf8',
        )
          .split('\n')
          .filter((line) => /^- \d{4}-\d{2}-\d{2} · /.test(line))
          .map((line) => line.slice(2))
        const roles = ['conductor', 'developer', 'reviewer'].map((role) => ({
          role,
          configured: existsSync(join(root, 'agents', role + '.md')),
        }))
        const cli = await new Promise<string | null>((resolve) =>
          execFile(binary, ['--version'], { timeout: 3000 }, (err, out) =>
            resolve(err ? null : out.trim()),
          ),
        )
        return res.end(
          JSON.stringify({
            version,
            changes,
            roles,
            cli,
            localModel: existsSync(modelFile(baseDir)),
          }),
        )
      }
      let workspace: string
      try {
        workspace = selectProject(
          baseDir,
          String(req.headers['x-kosh-project'] ?? defaultProject(baseDir)),
        )
      } catch {
        return fail(404)
      }
      if (url.pathname === '/api/attachment') {
        const id = idSchema.safeParse(url.searchParams.get('id'))
        const index = url.searchParams.get('index') ?? ''
        if (req.method !== 'GET' || !id.success || !/^[0-7]$/.test(index))
          return fail(404)
        const dir = join(workspace, 'tasks', id.data)
        if (!existsSync(join(dir, 'task.json'))) return fail(404)
        const task = taskSchema.parse(
          JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')),
        )
        const info = task.attachments?.[Number(index)]
        if (task.id !== id.data || !info) return fail(404)
        const { bytes } = readAttachment(dir, Number(index), info)
        res.setHeader('Cache-Control', 'private, no-store')
        res.setHeader('Content-Type', 'application/octet-stream')
        res.setHeader(
          'Content-Disposition',
          "attachment; filename*=UTF-8''" +
            encodeURIComponent(info.name).replace(
              /['()*]/g,
              (c) => '%' + c.charCodeAt(0).toString(16),
            ),
        )
        return res.end(bytes)
      }
      if (url.pathname === '/api/preview') {
        const id = idSchema.safeParse(url.searchParams.get('id'))
        if (!id.success || projectId(workspace) !== home) return fail(404)
        const dir = join(workspace, 'tasks', id.data)
        const file = join(dir, 'task.json')
        if (!existsSync(file)) return fail(404)
        const task = taskSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
        if (
          task.id !== id.data ||
          task.phase !== 'COMPLETED' ||
          task.rollback ||
          !task.commit ||
          !/^[a-f0-9]{40}$/.test(task.commit) ||
          task.commit !== url.searchParams.get('commit')
        )
          return fail(404)
        const path = join(dir, task.commit + '.html.gz')
        if (!existsSync(path)) return fail(404)
        res.setHeader(
          'Content-Security-Policy',
          "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        )
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Content-Encoding', 'gzip')
        return createReadStream(path)
          .on('error', () => res.destroy())
          .pipe(res)
      }
      if (url.pathname === '/api/resources')
        return res.end(
          JSON.stringify({
            ...(await resources.report(workspace)),
            enabled: libraryEnabled(workspace),
          }),
        )
      if (url.pathname === '/api/projects' && req.method === 'GET')
        return res.end(JSON.stringify(listProjects(workspace)))
      if (url.pathname === '/api/art' && req.method === 'GET') {
        const commit = url.searchParams.get('commit')
        try {
          return res.end(
            JSON.stringify(
              commit
                ? pastArt(
                    repository(workspace),
                    url.searchParams.get('path') ?? '',
                    commit,
                  )
                : artHistory(repository(workspace)),
            ),
          )
        } catch {
          return fail(404)
        }
      }
      if (url.pathname === '/api/report') {
        try {
          return res.end(
            JSON.stringify(
              taskReport(
                workspace,
                url.searchParams.get('id') ?? '',
                url.searchParams.get('check'),
              ),
            ),
          )
        } catch {
          return fail(404)
        }
      }
      if (url.pathname === '/api/references') {
        const path = url.searchParams.get('path'),
          commit = url.searchParams.get('commit')
        try {
          return res.end(
            JSON.stringify(
              commit && path
                ? readReference(repository(workspace), path, commit)
                : catalog(repository(workspace), path),
            ),
          )
        } catch {
          return fail(404)
        }
      }
      if (url.pathname === '/api/live')
        return res.end(
          JSON.stringify({
            ...(await live(workspace, url.searchParams.get('id'))),
            deployment: deployment(workspace),
            previews:
              projectId(workspace) === home
                ? globSync('SOH-*/*.html.gz', { cwd: join(workspace, 'tasks') })
                : [],
          }),
        )
      if (url.pathname === '/api/commits' && url.searchParams.has('hash')) {
        const hash = url.searchParams.get('hash')!
        if (!/^[a-f0-9]{40}$/.test(hash)) return fail(400)
        return res.end(
          JSON.stringify({
            files: await commitFiles(repository(workspace), hash),
          }),
        )
      }
      if (url.pathname === '/api/commits')
        return res.end(JSON.stringify(await commits(repository(workspace))))
      if (
        [
          '/api/library',
          '/api/push',
          '/api/feedback',
          '/api/search',
          '/api/providers',
          '/api/language',
          '/api/settings',
          '/api/tasks',
          '/api/projects',
          '/api/art',
        ].includes(url.pathname)
      ) {
        const projects = url.pathname === '/api/projects'
        const creating = url.pathname === '/api/tasks'
        if (
          req.method !== 'POST' ||
          req.headers['content-type'] !== 'application/json' ||
          req.headers['x-orchestra'] !== url.pathname.slice(5) ||
          !origins.has(req.headers.origin ?? '')
        )
          return fail(403)
        let body = ''
        req.setEncoding('utf8')
        for await (const part of req) {
          body += part
          if (
            body.length >
            (url.pathname === '/api/push'
              ? 6000
              : url.pathname === '/api/art'
                ? 16008000
                : url.pathname === '/api/search'
                  ? 4096
                  : creating
                    ? 4 * Math.ceil(attachmentLimit / 3) + 250000
                    : projects
                      ? 85000
                      : 256)
          )
            return fail(413)
        }
        try {
          if (url.pathname === '/api/push')
            return res.end(
              JSON.stringify(await push.manage(owner, JSON.parse(body))),
            )
          if (url.pathname === '/api/providers') {
            const action = JSON.parse(body)?.action
            if (!['status', 'login', 'logout', 'cancel'].includes(action))
              return fail(400)
            return res.end(JSON.stringify(await authProviders.perform(action)))
          }
          if (url.pathname === '/api/library') {
            const enabled = JSON.parse(body)?.enabled
            if (typeof enabled !== 'boolean') return fail(400)
            save(libraryConfig(workspace), { enabled })
            return res.end(JSON.stringify({ enabled }))
          }
          if (url.pathname === '/api/feedback') {
            if (!libraryEnabled(workspace)) return fail(409)
            const { ticket, index, label } = JSON.parse(body) ?? {}
            const item = tickets.get(ticket)
            if (
              !item ||
              item.ws !== workspace ||
              Date.now() > item.expires ||
              !Number.isInteger(index) ||
              !item.targets[index] ||
              ![0, 1, null].includes(label)
            )
              return fail(400)
            const repo = repository(workspace)
            if (fresh(repo, approved(repo)).base !== item.base) return fail(409)
            try {
              const examples = teach(
                workspace,
                item.vector,
                item.targets[index],
                label,
              )
              return res.end(JSON.stringify({ examples }))
            } catch {
              return fail(409)
            }
          }
          if (url.pathname === '/api/search') {
            if (!libraryEnabled(workspace)) {
              res.statusCode = 409
              return res.end(
                JSON.stringify({
                  error: tr('dashboard.the_librarian_is_disabled_in_kosh'),
                }),
              )
            }
            const query = JSON.parse(body)?.query
            if (
              typeof query !== 'string' ||
              !query.trim() ||
              query.length > 500
            )
              return fail(400)
            if (searching) {
              res.statusCode = 409
              return res.end(
                JSON.stringify({
                  error: tr('dashboard.the_librarian_is_busy_try_again'),
                }),
              )
            }
            searching = true
            try {
              const repo = repository(workspace)
              const base = fresh(repo, approved(repo)).base
              const result = await searchLocal(
                root,
                workspace,
                base,
                query,
                undefined,
                50000,
                true,
              )
              if (fresh(repo, approved(repo)).base !== base) {
                res.statusCode = 409
                return res.end(
                  JSON.stringify({
                    error: tr('dashboard.project_changed_repeat_your_search'),
                  }),
                )
              }
              const { feedback, ...visible } = result
              let ticket
              if (feedback) {
                for (const [id, t] of tickets)
                  if (t.expires < Date.now()) tickets.delete(id)
                if (tickets.size >= 64)
                  tickets.delete(tickets.keys().next().value!)
                ticket = randomBytes(20).toString('hex')
                tickets.set(ticket, {
                  ws: workspace,
                  base,
                  expires: Date.now() + 900000,
                  vector: Buffer.from(feedback.vector, 'base64'),
                  targets: feedback.targets,
                })
              }
              return res.end(JSON.stringify({ ...visible, ticket }))
            } catch {
              res.statusCode = 503
              return res.end(
                JSON.stringify({
                  error: tr(
                    'dashboard.search_failed_check_the_project_version',
                  ),
                }),
              )
            } finally {
              searching = false
            }
          }
          if (url.pathname === '/api/art') {
            if (!artSchema.safeParse(JSON.parse(body)).success) return fail(400)
            const r = await execute(
              root,
              process.execPath,
              [
                join(root, 'src/index.ts'),
                '--project=' + projectId(workspace),
                'art',
              ],
              body,
            )
            if (r.code) {
              res.statusCode = 409
              return res.end(
                JSON.stringify({
                  error: publicMessage(r.output)
                    ? r.output
                    : tr('dashboard.could_not_create_a_version_check'),
                }),
              )
            }
            return res.end(JSON.stringify(JSON.parse(r.output)))
          }
          if (projects) {
            const raw = JSON.parse(body)
            const chat = chatCommand.safeParse(raw)
            if (chat.success) {
              try {
                return res.end(JSON.stringify(chatTurn(baseDir, chat.data)))
              } catch (e) {
                res.statusCode = 400
                return res.end(
                  JSON.stringify({
                    error:
                      e instanceof Error && publicMessage(e.message)
                        ? e.message
                        : tr(
                            'dashboard.check_the_project_name_and_description',
                          ),
                  }),
                )
              }
            }
            const parsed = projectCommand.safeParse(raw)
            if (!parsed.success) return fail(400)
            try {
              if (parsed.data.action === 'create')
                return res.end(
                  JSON.stringify({
                    id: createProject(
                      baseDir,
                      parsed.data.name,
                      parsed.data.description,
                      parsed.data,
                    ),
                  }),
                )
              const result = await execute(
                root,
                process.execPath,
                [
                  join(root, 'src/index.ts'),
                  '--project=' + projectId(workspace),
                  'edit-project',
                ],
                body,
              )
              if (result.code)
                throw Error(
                  tr('dashboard.project_busy_or_description_changed_refresh'),
                )
              return res.end(JSON.stringify(JSON.parse(result.output)))
            } catch (e) {
              res.statusCode = 409
              return res.end(
                JSON.stringify({
                  error:
                    e instanceof Error && publicMessage(e.message)
                      ? e.message
                      : tr('dashboard.could_not_save_the_project'),
                }),
              )
            }
          }
          if (creating) {
            const data = commandSchema.safeParse(JSON.parse(body))
            if (!data.success) return fail(400)
            try {
              return res.end(
                JSON.stringify(await control(root, workspace, data.data)),
              )
            } catch (e) {
              res.statusCode = 409
              return res.end(
                JSON.stringify({
                  error:
                    e instanceof Error && publicMessage(e.message)
                      ? e.message
                      : tr('dashboard.execution_failed_refresh_the_page'),
                }),
              )
            }
          }
          if (url.pathname === '/api/language') {
            const locale = JSON.parse(body)?.language
            if (locale !== 'uk' && locale !== 'en') return fail(400)
            saveLanguage(baseDir, locale)
            res.writeHead(204)
            return res.end()
          }
          const parsed = preferencesSchema.safeParse(JSON.parse(body))
          if (!parsed.success) return fail(400)
          save(join(workspace, 'limits.json'), {
            ...preferences(workspace),
            ...parsed.data,
          })
        } catch (e) {
          if (e instanceof SyntaxError) return fail(400)
          throw e
        }
        res.writeHead(204)
        res.end()
        return
      }
      if (Date.now() > next && !loading) {
        next = Date.now() + 60000
        loading = fetchLimits()
          .then((data) => {
            limits = data
            stale = false
          })
          .catch(() => {
            stale = true
          })
          .finally(() => {
            loading = undefined
          })
      }
      await loading
      const base = join(workspace, 'tasks')
      const records = history(base)
      const tasks = records.tasks.map((t) => {
        try {
          return {
            ...t,
            agents: activity(join(base, t.id), false, true).agents,
          }
        } catch {
          return { ...t, agents: [] }
        }
      })
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          limits,
          stale,
          libraryEnabled: libraryEnabled(workspace),
          settings: preferences(workspace),
          history: { ...records, tasks },
          local: sessions(),
        }),
      )
    } catch {
      fail(500)
    }
  })
    .once('close', () => {
      clearInterval(resumeTimer)
      clearInterval(pushTimer)
      clearInterval(resources.timer)
      authProviders.close()
    })
    .listen(8787, '127.0.0.1', () => {
      if (
        (process.platform === 'win32' || process.env.KOSH_MANUAL === '1') &&
        process.stdout.isTTY
      )
        dashboard(baseDir)
    })
}

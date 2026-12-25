import { tr } from './i18n.ts'
import { join, dirname, basename } from 'node:path'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { android } from './android.ts'
import { taskSchema } from './model.ts'
import { settings } from './budget.ts'
import { save } from './runtime.ts'

export const home = 'shelter-of-hope'
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^/\\\x00-\x1f]+$/)
const description = z.string().trim().min(1).max(20000)
export const projectCommand = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    name,
    description,
    slug: z.union([slug, z.literal('')]).optional(),
    template: z.enum(['auto', 'android', 'node']).optional(),
  }),
  z.strictObject({
    action: z.literal('edit'),
    description,
    revision: z.number().int().nonnegative(),
  }),
])
const letters: Record<string, string> = Object.fromEntries(
  [...'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя'].map((x, i) => [
    x,
    'a b v h g d e ye zh z y i yi y k l m n o p r s t u f kh ts ch sh shch  yu ya'.split(
      ' ',
    )[i],
  ]),
)
function folder(title: string) {
  const id = title
    .toLowerCase()
    .replace(/[а-яіїєґ]/g, (x) => letters[x] ?? '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 63)
    .replace(/^-|-$/g, '')
  if (!slug.safeParse(id).success)
    throw Error(tr('projects.include_ukrainian_or_latin_letters_or'))
  return id
}
export function projectId(ws: string) {
  return basename(dirname(ws)) === 'projects' && basename(ws) !== 'ai-workspace'
    ? basename(ws)
    : home
}
export function storage(ws: string) {
  return projectId(ws) === home ? ws : dirname(dirname(ws))
}
export function repository(ws: string) {
  return join(storage(ws), '..', projectId(ws))
}
function meta(ws: string) {
  const file = join(ws, 'project.json')
  if (!existsSync(file) && projectId(ws) === home)
    return {
      name: 'Shelter of Hope',
      description: '',
      revision: 0,
      template: 'node' as const,
    }
  return JSON.parse(readFileSync(file, 'utf8')) as {
    name: string
    description: string
    revision: number
    template?: 'node' | 'android'
  }
}
export function defaultProject(base: string) {
  const file = join(base, 'default-project')
  return existsSync(file) ? slug.parse(readFileSync(file, 'utf8').trim()) : home
}
export function selectProject(base: string, id: string) {
  if (id === home) return base
  const ws = join(base, 'projects', slug.parse(id))
  const repo = repository(ws)
  if (
    id === 'ai-workspace' ||
    !existsSync(join(ws, 'project.json')) ||
    realpathSync(ws) !== ws ||
    realpathSync(repo) !== repo ||
    !existsSync(join(repo, '.git'))
  )
    throw Error(tr('projects.project_unavailable'))
  return ws
}
export function listProjects(ws: string) {
  const base = storage(ws),
    dir = join(base, 'projects')
  const ids = [
    ...(existsSync(join(base, '..', home, '.git')) ? [home] : []),
    ...(existsSync(dir)
      ? readdirSync(dir).filter(
          (id) =>
            slug.safeParse(id).success &&
            existsSync(join(dir, id, 'project.json')),
        )
      : []),
  ]
  return {
    current: projectId(ws),
    ...meta(ws),
    path: repository(ws),
    projects: ids.map((id) => ({
      id,
      name: meta(id === home ? base : join(dir, id)).name,
    })),
  }
}
type Options = { slug?: string; template?: 'auto' | 'android' | 'node' }
export function projectDefaults(
  title: string,
  text: string,
  options: Options = {},
) {
  const label = name.parse(title)
  const template =
    options.template && options.template !== 'auto'
      ? options.template
      : /андро[їи]д|android/iu.test(label + ' ' + text)
        ? 'android'
        : 'node'
  const suggested =
    /^мій (?:додаток|застосунок) (?:для|під) (?:андро[їи]д|android)$/iu.test(
      label,
    )
      ? 'my-android-app'
      : undefined
  if (options.slug && !slug.safeParse(options.slug).success)
    throw Error(tr('projects.use_lowercase_latin_letters_digits_and'))
  return { slug: options.slug || suggested || folder(label), template }
}
export function createProject(
  base: string,
  title: string,
  text: string,
  options: Options = {},
) {
  const label = name.parse(title),
    request = description.parse(text),
    { slug: id, template } = projectDefaults(label, request, options)
  const ws = join(base, 'projects', id),
    repo = join(base, '..', id)
  if (
    [home, 'ai-workspace', 'ai-orchestra'].includes(id) ||
    existsSync(ws) ||
    existsSync(repo)
  )
    throw Error(tr('projects.folder_already_exists_choose_another_name'))
  mkdirSync(join(base, 'projects'), { recursive: true })
  mkdirSync(ws, { mode: 0o700 })
  let created = false
  try {
    mkdirSync(repo, { mode: 0o700 })
    created = true
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'KOSH')
    git('config', 'user.email', 'kosh@localhost')
    mkdirSync(join(repo, 'docs'))
    const write = (f: string, s: string) =>
      writeFileSync(join(repo, f), s + '\n', { flag: 'wx' })
    const mobile = template === 'android'
    const setup = mobile
      ? tr('projects.android_kotlin_requires_jdk_17_android')
      : tr('projects.node_js_run_npm_ci_npm')
    write(
      'README.md',
      '# ' +
        label +
        '\n\n' +
        setup +
        tr('projects.see_the_project_description_docs_project'),
    )
    write(
      'MEMORY.md',
      '# ' +
        label +
        tr('projects.project_memory_decisions_platform') +
        (mobile ? 'Android · Kotlin' : 'Node.js') +
        tr('projects.open_questions'),
    )
    write(
      'AGENTS.md',
      '# ' +
        label +
        '\n\nRead MEMORY.md, CHANGELOG.md and docs/PROJECT.md first. Work in ' +
        (mobile ? 'app/src/' : 'src/ and tests/') +
        ' and docs/. Record durable project decisions in MEMORY.md. Never record secrets. KOSH maintains CHANGELOG.md. Do not push or deploy.',
    )
    write(
      'docs/PROJECT.md',
      '# ' +
        label +
        tr('projects.kosh_stores_the_original_description_document'),
    )
    write('CHANGELOG.md', tr('projects.changelog'))
    if (mobile) android(repo, id, label)
    else {
      mkdirSync(join(repo, 'src'))
      mkdirSync(join(repo, 'tests'))
      write('tests/.gitkeep', '')
      write('src/index.js', 'export {}')
      write('.gitignore', 'node_modules/\ndist/\n.env*')
      const pkg = {
        name: id,
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: {
          typecheck: 'node --check src/index.js',
          test: 'node --test',
          build:
            "node -e \"require('node:fs').cpSync('src','dist',{recursive:true})\"",
        },
      }
      save(join(repo, 'package.json'), pkg)
      save(join(repo, 'package-lock.json'), {
        name: id,
        version: pkg.version,
        lockfileVersion: 3,
        requires: true,
        packages: { '': { name: id, version: pkg.version } },
      })
    }
    git('add', '.')
    git('commit', '-qm', 'Initial project')
    const task = taskSchema.parse({
      id: 'SOH-0001',
      request,
      base: git('rev-parse', 'HEAD'),
      phase: 'PENDING',
      fixes: 0,
      attempt: 0,
      answers: [],
      files: [],
      checks: [],
      budget: { caps: settings(base) },
    })
    git('update-ref', '--create-reflog', 'refs/kosh/approved', task.base)
    mkdirSync(join(ws, 'tasks', task.id), { recursive: true })
    mkdirSync(join(ws, 'worktrees'))
    save(join(ws, 'limits.json'), task.budget!.caps)
    save(join(ws, 'tasks', task.id, 'task.json'), task)
    save(join(ws, 'project.json'), {
      name: label,
      template,
      description: request,
      revision: 1,
    })
    return id
  } catch (e) {
    if (created) rmSync(repo, { recursive: true, force: true })
    rmSync(ws, { recursive: true, force: true })
    throw e
  }
}
// Called by the CLI under the workspace lock.
export function editProject(ws: string, raw: unknown) {
  const input = projectCommand.parse(raw),
    old = meta(ws)
  if (input.action !== 'edit' || old.revision !== input.revision)
    throw Error(tr('projects.refresh_the_page'))
  const file = join(ws, 'tasks', 'SOH-0001', 'task.json')
  let updated = false
  if (projectId(ws) !== home && existsSync(file)) {
    const task = taskSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
    if (task.phase === 'PENDING' && !task.attempt) {
      save(file, { ...task, request: input.description })
      updated = true
    }
  }
  save(join(ws, 'project.json'), {
    ...old,
    description: input.description,
    revision: old.revision + 1,
  })
  return updated
}

import { tr } from './i18n.ts'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: 16000000,
  })
}
export function previousLog(cwd: string, base: string) {
  if (!/^[a-f0-9]{40}$/.test(base))
    throw Error(tr('changelog.unknown_changelog_version'))
  const entry = git(cwd, 'ls-tree', base, '--', 'CHANGELOG.md')
  if (!entry) return tr('changelog.changelog')
  if (!entry.startsWith('100'))
    throw Error(tr('changelog.changelog_md_must_be_a_regular'))
  return git(cwd, 'show', base + ':CHANGELOG.md')
}
export function projectMemory(cwd: string, base: string) {
  if (!/^[a-f0-9]{40}$/.test(base))
    throw Error(tr('changelog.unknown_memory_version'))
  const entry = git(cwd, 'ls-tree', base, '--', 'MEMORY.md')
  if (!entry) return ''
  if (!entry.startsWith('100'))
    throw Error(tr('changelog.memory_md_must_be_a_regular'))
  return git(cwd, 'show', base + ':MEMORY.md').slice(0, 24000)
}
export function historyContext(cwd: string, base: string) {
  const log = previousLog(cwd, base)
  return {
    changelog:
      log.length <= 32000
        ? log
        : log.slice(0, 24000) +
          tr('changelog.see_the_complete_changelog_md') +
          log.slice(-8000),
    recentCommits: git(
      cwd,
      'log',
      '--first-parent',
      '-12',
      '--format=%h %s',
      base,
    ).slice(0, 4000),
  }
}
export function writeEntry(
  cwd: string,
  base: string,
  id: string,
  description: string,
) {
  const old = previousLog(cwd, base)
  const text = description.replace(/\s+/gu, ' ').trim()
  if (!text) throw Error(tr('changelog.empty_changelog_md_entry'))
  const nl = old.includes('\r\n') ? '\r\n' : '\n'
  const day = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Kyiv',
  }).format(new Date())
  const entry = '- ' + day + ' · ' + id + ' — ' + text + nl
  const section = /^##[ \t]+(?:Без релізу|\[?Unreleased\]?)[ \t]*\r?\n/im.exec(
    old,
  )
  const pos = section ? section.index + section[0].length : 0
  const updated = section
    ? old.slice(0, pos) + nl + entry + old.slice(pos)
    : old +
      (old.endsWith(nl) ? '' : nl) +
      nl +
      tr('changelog.unreleased') +
      nl +
      nl +
      entry
  const file = join(cwd, 'CHANGELOG.md'),
    tmp = file + '.' + randomUUID()
  writeFileSync(tmp, updated, { flag: 'wx' })
  renameSync(tmp, file)
}

import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
const root = resolve(
  import.meta.dirname,
  import.meta.dirname.endsWith('/dist/src') ? '../..' : '..',
)
const load = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(join(root, 'src/locales', lang + '.json'), 'utf8'))
const catalogs = { en: load('en'), uk: load('uk') }
export type Language = keyof typeof catalogs
let current: Language = 'en'
export const language = () => current
export function refreshLanguage(base: string) {
  const file = join(base, 'language')
  current =
    existsSync(file) && readFileSync(file, 'utf8').trim() === 'uk' ? 'uk' : 'en'
}
refreshLanguage(join(root, '../ai-workspace'))
export function saveLanguage(base: string, lang: unknown) {
  if (lang !== 'en' && lang !== 'uk') throw Error(tr('languageError'))
  const file = join(base, 'language'),
    tmp = file + '.' + randomUUID()
  writeFileSync(tmp, lang + '\n', { flag: 'wx', mode: 0o600 })
  renameSync(tmp, file)
  current = lang
}
export function tr(key: string) {
  const value = catalogs[current][key]
  if (typeof value !== 'string') throw Error('Missing translation ' + key)
  return value
}
export function publicMessage(s: string) {
  return Object.values(catalogs[current]).some(
    (text) => text.length > 6 && s === text,
  )
}
export function agentInstructions(text: string) {
  return text
    .replaceAll('{{language}}', current === 'uk' ? 'Ukrainian' : 'English')
    .replaceAll(
      '{{pending}}',
      current === 'uk' ? 'Очікує уточнення' : 'Awaiting clarification',
    )
}
export function renderAsset(file: string, s: string) {
  if (file === 'app.js') {
    const messages = JSON.stringify(catalogs[current])
    return (
      'const messages=' + messages + ';\nconst tr=key=>messages[key];\n' + s
    )
  }
  if (file.endsWith('.js')) return s
  return s.replace(/\{\{([\w.]+)\}\}/g, (_, k: string) => {
    if (k === 'lang') return current
    const value = tr(k)
    return file.endsWith('.css')
      ? value.replaceAll("'", "\\'")
      : value
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
  })
}

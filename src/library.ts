import { tr } from './i18n.ts'
import { readFileSync } from 'node:fs'
export const libraryConfig = (ws: string) =>
  join(storage(ws), 'library-settings.json')
export function libraryEnabled(ws: string) {
  try {
    return JSON.parse(readFileSync(libraryConfig(ws), 'utf8')).enabled === true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
}
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { storage, repository } from './projects.ts'

export const modelFile = (ws: string) =>
  join(storage(ws), 'models', 'qwen3-embedding-0.6b-q8.gguf')
export interface SearchResult {
  mode: 'fts5' | 'qwen3+fts5'
  files: number
  changed: number
  embedded: number
  examples: number
  feedback?: { vector: string; targets: import('./learning.ts').Target[] }
  remaining: number
  results: { path: string; line: number; preview: string }[]
}

export function searchLocal(
  root: string,
  ws: string,
  base: string,
  query: string,
  signal?: AbortSignal,
  timeout = 600000,
  feedback = false,
) {
  if (!libraryEnabled(ws))
    return Promise.reject(
      Error(tr('dashboard.the_librarian_is_disabled_in_kosh')),
    )
  return new Promise<SearchResult>((resolve, reject) => {
    const child = execFile(
      process.platform === 'win32' ? process.execPath : 'nice',
      [
        ...(process.platform === 'win32' ? [] : ['-n', '10', process.execPath]),
        join(root, 'scripts/library.mjs'),
        ws,
        modelFile(ws),
        base,
        String(timeout - 15000),
        feedback ? 'feedback' : '',
      ],
      { cwd: repository(ws), signal, timeout, encoding: 'utf8' },
      (error, out) => {
        if (error)
          return reject(
            Error(tr('library.local_search_unavailable_check_the_index')),
          )
        try {
          resolve(JSON.parse(out))
        } catch {
          reject(Error(tr('library.unexpected_librarian_response')))
        }
      },
    )
    const watch = setInterval(() => {
      if (!libraryEnabled(ws)) child.kill('SIGTERM')
    }, 1000)
    watch.unref()
    child.once('close', () => clearInterval(watch))
    child.stdin?.on('error', () => {})
    child.stdin?.end(query.slice(0, 2000))
  })
}

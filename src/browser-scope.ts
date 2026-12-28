import { tr } from './i18n.ts'
import { spawnSync } from 'node:child_process'
import { basename } from 'node:path'

const documentation = /^(?:(?:CHANGELOG|MEMORY|README)\.md|docs\/.*\.md)$/
const media =
  /^(?:apps\/game\/src\/|assets\/references\/).+\.(png|jpe?g|webp|gif|avif|svg|mp3|wav|ogg|m4a|mp4|webm|woff2?|ttf)$/i
const sources = [
  'apps/game/src',
  'apps/game/index.html',
  'apps/game/public',
  'packages',
  'apps/game/vite.config.ts',
  ':(exclude)**/*.test.*',
  ':(exclude)**/*.spec.*',
  ':(exclude)**/*.md',
]
// Search the same staged snapshot that the controller verified. A failed
// search, dynamic lookup or ambiguous filename must never suppress Chromium.
export function browserSkip(cwd: string, files: string[]): string | undefined {
  if (!files.length) return
  const assets = files.filter((path) => !documentation.test(path))
  if (!assets.length) return tr('updates.browserscope0')
  if (assets.some((path) => !media.test(path) || /[\r\n]/.test(path))) return
  const names = new Set<string>()
  for (const path of assets) {
    const name = basename(path)
    names.add(name)
    names.add(encodeURIComponent(name))
  }
  const grep = (args: string[], input?: string) =>
    spawnSync(
      'git',
      ['grep', '--cached', '-q', '-i', '-I', ...args, '--', ...sources],
      { cwd, input, timeout: 10000 },
    ).status
  if (grep(['-F', '-f', '-'], [...names].join('\n') + '\n') !== 1) return
  if (
    grep([
      '-E',
      '-e',
      String.raw`import\.meta\.glob|require\.context|new URL\([^'"]|(^|[/."'[:space:]])assets/.*(\$\{|[+])|\$\{[^}]*\}[^ ]*\.(png|jpe?g|webp|gif|avif|svg|mp3|wav|ogg|m4a|mp4|webm|woff2?|ttf)`,
    ]) !== 1
  )
    return
  return tr('updates.browserscope1')
}

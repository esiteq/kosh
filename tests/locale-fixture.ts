import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveLanguage } from '../src/i18n.ts'
export function useUkrainian() {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-uk-'))
  try {
    saveLanguage(dir, 'uk')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

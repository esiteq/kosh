import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

export const windows = process.platform === 'win32'

// SQLite releases the OS lock on crash. Keep project and runner locks separate.
export function reserve(file: string) {
  const db = new DatabaseSync(file + '.sqlite')
  try {
    db.exec('BEGIN IMMEDIATE')
    return () => db.close()
  } catch (error) {
    db.close()
    if ((error as { errcode?: number }).errcode === 5) return null
    throw error
  }
}
export function occupied(file: string) {
  const release = reserve(file)
  if (!release) return true
  release()
  return false
}

export function background(
  root: string,
  args: string[],
  env: NodeJS.ProcessEnv,
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

export const tools = join(import.meta.dirname, '..', '..', 'tools')

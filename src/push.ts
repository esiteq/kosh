import { tr } from './i18n.ts'
import { generateVAPIDKeys, sendNotification } from 'web-push'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

const labels = {
  COMPLETED: () => tr('updates.push0'),
  NEEDS_INPUT: () => tr('updates.push1'),
  PAUSED: () => tr('updates.push2'),
  FAILED: () => tr('updates.push3'),
}
type Notice = {
  project: string
  id: string
  status: keyof typeof labels
  at: number
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
function write(file: string, data: unknown) {
  const temp = file + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
  renameSync(temp, file)
}
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
export function enqueueNotice(
  base: string,
  project: string,
  t: { id: string; phase: string; hold?: string },
) {
  const status = t.hold ?? t.phase
  const queue = join(base, 'push-queue')
  if (!Object.hasOwn(labels, status) || !existsSync(queue)) return
  write(join(queue, randomUUID() + '.json'), {
    project,
    id: t.id,
    status,
    at: Date.now(),
  })
}
const endpoint = z
  .string()
  .max(4096)
  .url()
  .refine((value) => {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      return false
    }
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)$/.test(
        url.hostname,
      )
    )
  })
const subscription = z.object({
  endpoint,
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^B[\w-]{86}$/),
  }),
})
type Device = {
  sub: z.infer<typeof subscription>
  owner: string
  since: number
}
export function pushService(
  base: string,
  subject: string,
  send = sendNotification,
  valid = (_owner: string) => false,
) {
  const file = join(base, 'push-devices.json'),
    queue = join(base, 'push-queue')
  mkdirSync(queue, { recursive: true, mode: 0o700 })
  const state: {
    keys: ReturnType<typeof generateVAPIDKeys>
    devices: Device[]
  } = existsSync(file) ? read(file) : { keys: generateVAPIDKeys(), devices: [] }
  if (!existsSync(file)) write(file, state)
  const options = {
    vapidDetails: { subject, ...state.keys },
    TTL: 3600,
    timeout: 10000,
  }
  function remove(device: Device) {
    state.devices = state.devices.filter((d) => d !== device)
    write(file, state)
  }
  async function deliver(d: Device, payload: object) {
    try {
      if (!valid(d.owner)) {
        remove(d)
        return true
      }
      await send(d.sub, JSON.stringify(payload), options)
      return true
    } catch (e) {
      if ([404, 410].includes((e as { statusCode: number }).statusCode)) {
        remove(d)
        return true
      }
      return false
    }
  }
  async function manage(owner: string, raw: unknown) {
    if (!owner) throw Error('Authentication required')
    const { action, sub } = z
      .object({
        action: z.enum(['enable', 'disable', 'status', 'test']),
        sub: subscription,
      })
      .parse(raw)
    const existing = state.devices.find((d) => d.sub.endpoint === sub.endpoint)
    const mine =
      existing?.owner === owner && existing.sub.keys.auth === sub.keys.auth
    if (action === 'enable' && !mine) {
      if (existing || state.devices.length >= 100) throw Error('Unavailable')
      const device = { sub, owner, since: Date.now() }
      write(file, { ...state, devices: [...state.devices, device] })
      state.devices.push(device)
    }
    if (action === 'disable' && mine) remove(existing!)
    if (action === 'test' && mine) {
      if (
        !(await deliver(existing!, {
          title: 'KOSH',
          body: tr('updates.push4'),
        }))
      )
        throw Error('Delivery failed')
    }
    return {
      enabled: state.devices.some(
        (d) =>
          d.owner === owner &&
          d.sub.endpoint === sub.endpoint &&
          d.sub.keys.auth === sub.keys.auth,
      ),
    }
  }
  let busy = false
  async function flush() {
    if (busy) return
    busy = true
    try {
      for (const name of readdirSync(queue)
        .filter((n) => n.endsWith('.json'))
        .slice(0, 100)) {
        const path = join(queue, name)
        const event: Notice & { done?: string[]; next?: number } = read(path)
        if (Date.now() - event.at > 3600000) {
          unlinkSync(path)
          continue
        }
        if (event.next && event.next > Date.now()) continue
        const done = event.done ?? []
        const targets = state.devices.filter(
          (d) => d.since <= event.at && !done.includes(hash(d.sub.endpoint)),
        )
        const results = await Promise.all(
          targets.map((d) =>
            deliver(d, {
              title: 'KOSH · ' + labels[event.status](),
              body: event.project + ' · ' + event.id,
              project: event.project,
              id: event.id,
            }),
          ),
        )
        if (results.every(Boolean)) unlinkSync(path)
        else
          write(path, {
            ...event,
            next: Date.now() + 60000,
            done: [
              ...done,
              ...targets
                .filter((_, i) => results[i])
                .map((d) => hash(d.sub.endpoint)),
            ],
          })
      }
    } finally {
      busy = false
    }
  }
  return { publicKey: state.keys.publicKey, manage, flush }
}

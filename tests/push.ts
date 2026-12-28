import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateVAPIDKeys, generateRequestDetails } from 'web-push'
import { enqueueNotice, pushService } from '../src/push.ts'

test('push validates destinations, encrypts minimal task notices, persists devices and drops expired subscriptions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-push-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const messages: string[] = []
  let expired = false
  const fake: typeof import('web-push').sendNotification = async (
    sub,
    body,
    options,
  ) => {
    if (expired) throw { statusCode: 410 }
    const request = generateRequestDetails(sub, String(body), options)
    assert.ok(request.headers?.Authorization)
    assert.ok(!String(request.body).includes('SOH-'))
    messages.push(String(body))
    return { statusCode: 201, headers: {}, body: '' }
  }
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test',
    keys: { auth: 'a'.repeat(22), p256dh: generateVAPIDKeys().publicKey },
  }
  const init = () => pushService(dir, 'https://example.org', fake, () => true)
  const server = init()
  for (const address of [
    'http://fcm.googleapis.com/x',
    'https://127.0.0.1/x',
    'https://fcm.googleapis.com.example.org/x',
    'https://fcm.googleapis.com:1234/x',
  ]) {
    await assert.rejects(
      server.manage('owner', {
        action: 'enable',
        sub: { ...sub, endpoint: address },
      }),
    )
  }
  await server.manage('owner', { action: 'enable', sub })
  assert.equal(
    (await server.manage('other', { action: 'status', sub })).enabled,
    false,
  )
  const restarted = init()
  assert.equal(server.publicKey, restarted.publicKey)
  for (const state of [
    'TESTING',
    'COMPLETED',
    'FAILED',
    'PAUSED',
    'NEEDS_INPUT',
  ]) {
    const task = {
      id: 'SOH-0007',
      phase: state,
      hold: state === 'NEEDS_INPUT' ? state : undefined,
      request: 'private task',
      reason: 'private reason',
    }
    enqueueNotice(dir, 'test-project', task)
    await restarted.flush()
  }
  await restarted.flush()
  assert.equal(messages.length, 4)
  assert.match(
    messages.join(''),
    /Потрібна ваша відповідь|Your response is needed/,
  )
  assert.doesNotMatch(messages.join(''), /private/)
  await restarted.manage('owner', { action: 'disable', sub })
  assert.equal(
    (await restarted.manage('owner', { action: 'status', sub })).enabled,
    false,
  )
  await restarted.manage('owner', { action: 'enable', sub })
  expired = true
  await restarted.manage('owner', { action: 'test', sub })
  assert.equal(
    (await restarted.manage('owner', { action: 'status', sub })).enabled,
    false,
  )
})

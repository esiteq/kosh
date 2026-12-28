// The dashboard and its authenticated responses stay network-only.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
)
self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data.json()
  } catch {}
  const url = new URL('/', self.location.origin)
  if (payload.project && /^[-a-z0-9]+$/.test(payload.project))
    url.searchParams.set('project', payload.project)
  if (/^SOH-\d+$/.test(payload.id)) url.searchParams.set('task', payload.id)
  event.waitUntil(
    self.registration.showNotification(payload.title || 'KOSH', {
      body: payload.body || 'Відкрийте панель, щоб переглянути оновлення.',
      icon: '/kosh.png',
      tag: url.href,
      data: url.href,
    }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const url = new URL(event.notification.data || '/', self.location.origin)
      if (url.origin !== self.location.origin) return
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      const open = windows.find((c) => c.url === url.href)
      if (open) return open.focus()
      return self.clients.openWindow(url.href)
    })(),
  )
})

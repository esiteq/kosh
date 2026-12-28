;(() => {
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const mobile =
    apple ||
    /Android|Mobile/.test(navigator.userAgent) ||
    matchMedia('(pointer:coarse)').matches
  const display = matchMedia('(display-mode:standalone)')
  const installed = () => display.matches || navigator.standalone
  const panel = $('mobile-panel')
  const install = $('install-app')
  const hint = $('install-help')
  const toggle = $('push-toggle')
  const test = $('push-test')
  const status = $('push-state')
  const controls = $('mobile-controls')
  let promptEvent,
    reg,
    enabled = false,
    key,
    working = false
  const dismissed = 'kosh.mobile.dismissed'
  function showInstall() {
    install.hidden = !!installed()
    hint.hidden = true
  }
  function showPanel() {
    panel.hidden = false
    showInstall()
    panel.scrollIntoView({ block: 'nearest' })
  }
  $('open-mobile').onclick = showPanel
  $('hide-mobile').onclick = () => {
    panel.hidden = true
    try {
      localStorage.setItem(dismissed, 'yes')
    } catch {}
  }
  let hidden = false
  try {
    hidden = localStorage.getItem(dismissed) === 'yes'
  } catch {}
  if (mobile && !hidden) panel.hidden = false
  showInstall()
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    promptEvent = event
    showInstall()
  })
  window.addEventListener('appinstalled', () => {
    promptEvent = null
    install.hidden = hint.hidden = true
    if (!enabled) status.textContent = tr('updates.mobile0')
  })
  display.addEventListener('change', showInstall)
  install.onclick = withButtonFeedback(async () => {
    if (promptEvent) {
      const event = promptEvent
      promptEvent = null
      try {
        await event.prompt()
        await event.userChoice
        return
      } catch {}
    }
    hint.hidden = false
    hint.textContent = apple ? tr('updates.mobile1') : tr('updates.mobile2')
  })
  function render(value) {
    enabled = value
    toggle.textContent = value ? tr('updates.mobile3') : tr('updates.mobile4')
    test.hidden = !value
    status.textContent = value ? tr('updates.mobile5') : tr('updates.mobile6')
  }
  const action = (action, sub) =>
    requestApi('push', { action, sub: sub.toJSON() })
  function lock(value) {
    working = value
    test.disabled = toggle.disabled = value
  }
  function problem() {
    status.textContent =
      Notification.permission === 'denied'
        ? tr('updates.mobile7')
        : tr('updates.mobile8')
  }
  toggle.onclick = withButtonFeedback(async () => {
    if (working) return
    lock(true)
    try {
      if (!enabled && (await Notification.requestPermission()) !== 'granted') {
        if (Notification.permission === 'denied') problem()
        else status.textContent = tr('updates.mobile9')
        return
      }
      let sub = await reg.pushManager.getSubscription()
      if (enabled) {
        if (sub) {
          await action('disable', sub)
          await sub.unsubscribe()
        }
        render(false)
      } else {
        if (!sub)
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: key,
          })
        const r = await action('enable', sub)
        render(r.enabled)
      }
    } catch {
      problem()
    } finally {
      lock(false)
    }
  })
  test.onclick = withButtonFeedback(async () => {
    if (working) return
    lock(true)
    try {
      const sub = await reg.pushManager.getSubscription()
      if (!sub || !(await action('test', sub)).enabled) return render(false)
      status.textContent = tr('updates.mobile10')
    } catch {
      problem()
    } finally {
      lock(false)
    }
  })
  async function setup() {
    if (!isSecureContext || !('serviceWorker' in navigator)) {
      status.textContent = tr('updates.mobile11')
      return
    }
    await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    if (apple && !installed()) {
      status.textContent = tr('updates.mobile12')
      return
    }
    if (!('Notification' in window) || !('PushManager' in window)) {
      status.textContent = tr('updates.mobile13')
      return
    }
    reg = await navigator.serviceWorker.ready
    key = (await requestApi('push')).publicKey
    const sub = await reg.pushManager.getSubscription()
    render(sub && (await action('status', sub)).enabled)
    if (enabled && mobile && installed()) panel.hidden = true
    if (Notification.permission === 'denied') problem()
    controls.hidden = false
  }
  setup().catch(() => {
    status.textContent = tr('updates.mobile14')
  })
  const task = new URLSearchParams(location.search).get('task')
  if (task && /^SOH-\d+$/.test(task)) {
    const observer = new MutationObserver(() => {
      const card = document.querySelector('article[data-id="' + task + '"]')
      if (card) {
        observer.disconnect()
        card.scrollIntoView({ block: 'start' })
        card.classList.add('notified-task')
      }
    })
    observer.observe($('task-grid'), { childList: true })
    setTimeout(() => observer.disconnect(), 30000)
  }
})()

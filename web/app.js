const $ = (id) => document.getElementById(id)
if (location.hash) {
  sessionStorage.keyToken = location.hash.slice(1)
  history.replaceState(null, '', '/')
}
const esc = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
const num = (x) =>
  Number(x).toLocaleString(
    document.documentElement.lang === 'uk' ? 'uk-UA' : 'en-GB',
  )
const date = (x) =>
  new Date(x).toLocaleString(
    document.documentElement.lang === 'uk' ? 'uk-UA' : 'en-GB',
    {
      timeZone: 'Europe/Kyiv',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    },
  )
const metric = (label, x) =>
  '<div><span>' + label + '</span><strong>' + num(x) + '</strong></div>'
const usage = (u) =>
  metric(tr('app.total'), u.total) +
  metric(tr('app.input'), u.input) +
  metric(tr('app.cached_input'), u.cached) +
  metric(tr('app.uncached_input'), u.input - u.cached) +
  metric(tr('app.output'), u.output) +
  metric(tr('app.reasoning_tokens'), u.reasoning)
let data
function renderLimits() {
  const { limits, stale } = data
  $('limits').innerHTML = (limits?.groups ?? [])
    .map((g) =>
      [g.primary, g.secondary]
        .filter(Boolean)
        .map((w) => {
          const m = w.windowDurationMins
          const title =
            m === 300
              ? tr('budget.5_hours')
              : m === 10080
                ? tr('app.week')
                : m
                  ? m + tr('app.min')
                  : tr('app.period')
          const reset = w.resetsAt * 1000
          const left = Math.max(0, 100 - w.usedPercent)
          const mins = Math.ceil((reset - Date.now()) / 60000)
          const eta =
            mins > 0
              ? Math.floor(mins / 60) +
                tr('app.h') +
                (mins % 60) +
                tr('app.min')
              : tr('app.waiting_for_reset')
          return (
            '<article><div class="split"><b>' +
            title +
            '</b><small>' +
            esc(g.limitId) +
            ' · ' +
            esc(g.planType) +
            '</small></div><div class="split"><strong>' +
            num(left) +
            tr('app.remaining_i_style_width') +
            left +
            tr('app.used') +
            num(w.usedPercent) +
            '%' +
            (reset ? tr('app.resets') + date(reset) + ' · ' + eta : '') +
            '</span></article>'
          )
        })
        .join(''),
    )
    .join('')
  $('quota').textContent = limits
    ? (stale ? tr('app.last_known_data') : '') +
      tr('app.account_limits_as_of') +
      date(limits.at) +
      tr('app.kyiv_time_codex_does_not_report')
    : tr('app.codex_limits_temporarily_unavailable')
}
function renderUsage() {
  const s = data.local
  $('counts').innerHTML = usage(s[$('range').value])
  const keys = Object.keys(s.days).sort().reverse()
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' })
  const dates = Array.from({ length: 7 }, (_, i) =>
    day.format(Date.now() - (6 - i) * 86400000),
  )
  const max = Math.max(1, ...dates.map((d) => s.days[d]?.total ?? 0))
  $('chart').innerHTML = dates
    .map((d) => {
      const v = s.days[d]?.total ?? 0
      return (
        '<div title="' +
        d +
        ' · ' +
        num(v) +
        '"><i style="height:' +
        Math.max(1, (95 * v) / max) +
        'px"></i><span>' +
        d.slice(8) +
        '.' +
        d.slice(5, 7) +
        '</span></div>'
      )
    })
    .join('')
  $('note').textContent =
    tr('app.7_calendar_days_kyiv_local_codex') +
    s.count +
    tr('app.these_figures_are_separate_from_account') +
    (s.errors ? tr('app.read_errors') + s.errors : '')
  $('days').innerHTML =
    tr('app.date_total_input_cache_cache_writes') +
    keys
      .map(
        (d) =>
          '<tr><td>' +
          d +
          '</td>' +
          ['total', 'input', 'cached', 'write', 'output', 'reasoning']
            .map((k) => '<td>' + num(s.days[d][k]) + '</td>')
            .join('') +
          '</tr>',
      )
      .join('') +
    '</table>'
}
const states = {
  COMPLETED: tr('activity.done'),
  ROLLED_BACK: tr('app.rolled_back'),
  FAILED: tr('intake.error'),
  CANCELLED: tr('activity.cancelled'),
  PENDING: tr('activity.waiting'),
  PAUSED: tr('activity.paused'),
  NEEDS_INPUT: tr('activity.response_required'),
  PLANNING: tr('app.planning'),
  SETUP: tr('app.setup'),
  DEVELOPING: tr('app.development'),
  TESTING: tr('app.checks'),
  REVIEWING: tr('app.review'),
  COMMITTING: tr('app.commit'),
}
function tasks() {
  window.renderGrid?.()
  const items = data.history.tasks,
    q = $('search').value.toLowerCase()
  const sum = (f) => items.reduce((s, t) => s + f(t), 0)
  const checks = items.flatMap((t) => t.checks)
  const tests = (key) =>
    checks.reduce((sum, c) => sum + (c.tests?.[key] ?? 0), 0)
  $('totals').innerHTML =
    metric(tr('app.total'), items.length) +
    metric(
      tr('activity.done'),
      sum((t) => Number(t.status === 'COMPLETED')),
    ) +
    metric(
      tr('app.errors'),
      sum((t) => Number(t.status === 'FAILED')),
    ) +
    metric(
      tr('app.fixes'),
      sum((t) => t.fixes),
    ) +
    metric(
      tr('app.rolled_back'),
      sum((t) => Number(t.status === 'ROLLED_BACK')),
    ) +
    metric(tr('app.tests_passed'), tests('passed')) +
    metric(tr('app.tests_failed'), tests('failed')) +
    metric(tr('app.tests_skipped'), tests('skipped')) +
    metric(
      tr('app.check_time_s'),
      checks.reduce((s, c) => s + (c.ms ?? 0), 0) / 1000,
    ) +
    metric(tr('app.failed_checks'), checks.filter((c) => c.code !== 0).length) +
    metric(
      tr('activity.cancelled'),
      sum((t) => Number(t.status === 'CANCELLED')),
    ) +
    metric(
      tr('app.successful_checks'),
      checks.filter((c) => c.code === 0).length,
    ) +
    metric(
      tr('app.agent_tokens'),
      sum((t) => t.total.total),
    )
  const open = new Set(
    [...document.querySelectorAll('#tasks details[open]')].map((e) => e.id),
  )
  const html = items
    .filter((t) => (t.id + ' ' + t.request).toLowerCase().includes(q))
    .map((t) => {
      const check = t.checks
        .map(
          (c) =>
            '<p class="' +
            (c.code === 0 ? '' : 'bad') +
            '">' +
            (c.code === 0 ? '✓' : '✗') +
            ' ' +
            esc(c.name) +
            tr('activity.exit_code') +
            (c.code ?? tr('app.interrupted')) +
            (c.ms != null
              ? ' · ' + num(c.ms / 1000) + tr('app.s_round') + (c.fix + 1)
              : '') +
            (c.tests
              ? tr('app.passed') +
                c.tests.passed +
                tr('app.failed') +
                c.tests.failed +
                tr('app.skipped') +
                c.tests.skipped
              : '') +
            '</p>',
        )
        .join('')
      const result = [
        [tr('app.plan'), t.plan],
        [tr('app.result'), t.changes],
        [tr('app.review'), t.review],
        [tr('app.stop_reason'), t.reason],
        [tr('app.files'), t.files.join('\n')],
        [tr('app.commit'), t.commit],
        [
          tr('app.rollback'),
          t.rollback &&
            date(t.rollback.at) +
              ' · ' +
              t.rollback.branch +
              ' · ' +
              (t.rollback.reverse ?? tr('app.draft_archived')),
        ],
      ]
        .filter((x) => x[1])
        .map(([title, v]) => '<b>' + title + '</b><pre>' + esc(v) + '</pre>')
        .join('')
      return (
        '<article><details id="' +
        t.id +
        '" ' +
        (open.has(t.id) ? 'open' : '') +
        '><summary><em>' +
        t.id +
        '</em> · ' +
        esc(states[t.status] ?? t.status) +
        ' · ' +
        date(t.started) +
        '<br>' +
        esc(t.request) +
        tr('app.updated') +
        date(t.updated) +
        tr('app.fixes_alt') +
        t.fixes +
        tr('app.tokens') +
        num(t.total.total) +
        '</p>' +
        '<button class="ghost" data-log="' +
        t.id +
        tr('app.agent_log') +
        budgetText(t.budget) +
        check +
        '<hr>' +
        result +
        Object.entries(t.roles)
          .map(
            ([role, u]) =>
              '<h3>' +
              esc(role) +
              '</h3><div class="metrics">' +
              usage(u) +
              '</div>',
          )
          .join('') +
        '</details></article>'
      )
    })
    .join('')
  $('tasks').innerHTML =
    (data.history.errors
      ? tr('app.could_not_read_tasks') + data.history.errors + '</p>'
      : '') +
    (html ||
      '<article>' +
        (q ? tr('app.no_matches') : tr('app.no_tasks_yet_after_the_first')) +
        '</article>')
}
$('range').onchange = renderUsage
$('search').oninput = tasks
const selectedProject = new URLSearchParams(location.search).get('project')
const auth = () => ({
  ...(selectedProject ? { 'X-Kosh-Project': selectedProject } : {}),
  ...(location.hostname === '127.0.0.1'
    ? { Authorization: 'Bearer ' + sessionStorage.keyToken }
    : {}),
})
let editing = false
for (const key of ['five', 'week','auto-resume'])
  $(key).oninput = () => {
    editing = true
    $('saved').textContent = tr('app.unsaved')
  }
$('save').onclick = async () => {
  if (!['five', 'week'].every((k) => $(k).reportValidity())) return
  const values = {
    five: $('five').valueAsNumber,
    week: $('week').valueAsNumber,
    autoResume:$('auto-resume').checked,
  }
  $('save').disabled = true
  try {
    const r = await fetch('/api/settings', {
      method: 'POST',
      headers: {
        ...auth(),
        'Content-Type': 'application/json',
        'X-Orchestra': 'settings',
      },
      body: JSON.stringify(values),
    })
    if (!r.ok) throw Error()
    data.settings=values
    editing = false
    $('saved').textContent = tr('app.quota_saved')
  } catch {
    $('saved').textContent = tr('app.could_not_save')
  } finally {
    $('save').disabled = false
  }
}
function budgetText(b) {
  if (!b) return ''
  return ['five', 'week']
    .filter((k) => b.caps[k])
    .map(
      (k) =>
        '<p>' +
        (k === 'five' ? tr('budget.5_hours') : tr('app.week')) +
        ' · ' +
        num(b[k]?.spent ?? 0) +
        ' / ' +
        b.caps[k] +
        tr('app.pp'),
    )
    .join('')
}
let refreshTimer
async function refresh() {
  clearTimeout(refreshTimer)
  try {
    const r = await fetch('/api', {
      headers: auth(),
    })
    if (!r.ok)
      throw Error(
        r.status === 401
          ? tr('app.run_kosh_dashboard_on_the_server')
          : tr('app.loading_failed'),
      )
    data = await r.json()
    window.syncNotary?.(data.libraryEnabled)
    if (!editing) $('auto-resume').checked=data.settings.autoResume!==false
    if (!editing)
      for (const key of ['five', 'week']) $(key).value = data.settings[key]
    renderLimits()
    renderUsage()
    tasks()
    window.renderTests?.()
    $('error').hidden = true
    $('body').hidden = false
    $('sync').textContent = tr('app.updated_alt') + date(Date.now())
  } catch (e) {
    $('error').hidden = false
    $('error').textContent = e.message
    $('sync').textContent = tr('app.offline')
  }
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(refresh, 15000)
}
refresh()

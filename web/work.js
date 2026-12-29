const names = {
  conductor: tr('work.kosh_conductor'),
  developer: tr('resources.sonya_developer'),
  reviewer: tr('resources.simba_tester'),
  system: tr('work.system'),
}
const pages = {
  about: tr('work.about'),
  work: tr('work.development'),
  past: tr('work.home'),
  references: tr('work.design'),
  testing: tr('work.testing'),
  git: tr('work.project_history'),
  stats: tr('work.usage_and_limits'),
}
let previousLog,
  liveState,
  choice = '',
  roleFilter = '',
  nextPoll,
  version = 0,
  allCommits = [],
  oldest = false,
  logOldest = false,
  sending = false
const timeLabel = (at) =>
  new Date(at).toLocaleString(
    document.documentElement.lang === 'uk' ? 'uk-UA' : 'en-GB',
    {
      timeZone: 'Europe/Kyiv',
      dateStyle: 'short',
      timeStyle: 'medium',
    },
  )
const statusLabel = (k) =>
  k
    ?.split(' · ')
    .map((part) => states[part] ?? part)
    .join(' · ')
const button = (key, title) =>
  '<button data-command="' + key + '">' + title + '</button>'
let resourceTimer,
  resourcePending = false,
  changingNotary = false,
  notaryRevision = 0
let aboutInfo
function showAgents(state) {
  if (!aboutInfo || $('about').hidden) return
  const descriptions = {
    conductor: tr('work.plans_tasks_and_sets_acceptance_criteria'),
    developer: tr('work.writes_code_and_fixes_bugs'),
    reviewer: tr('work.reviews_changes_and_test_results'),
  }
  $('about-agents').replaceChildren(
    ...aboutInfo.roles.map(({ role, configured }) => {
      const card = document.createElement('article')
      const portrait = document.createElement('i')
      portrait.className = 'cat ' + role
      portrait.setAttribute('aria-hidden', 'true')
      card.append(portrait)
      const agent = state?.latestDetail?.agents.find((a) => a.role === role)
      const active =
        state?.busy &&
        [tr('activity.running_alt'), tr('activity.reviewing_again')].includes(
          agent?.state,
        )
      const status = !configured
        ? tr('work.profile_missing')
        : !aboutInfo.cli
          ? tr('work.cli_unavailable')
          : !state
            ? tr('work.unknown_status')
            : active
              ? tr('work.running') + state.latestDetail.id
              : [
                    tr('activity.paused'),
                    tr('activity.recheck_paused'),
                    tr('activity.response_required'),
                    tr('activity.interrupted'),
                  ].includes(agent?.state)
                ? agent.state
                : tr('activity.waiting')
      for (const [tag, value] of [
        ['h3', names[role]],
        ['p', descriptions[role]],
        ['small', status],
      ]) {
        const el = document.createElement(tag)
        el.textContent = value
        card.append(el)
      }
      return card
    }),
  )
}
async function loadAbout() {
  void providerAction('status')
  $('about-error').textContent = ''
  try {
    aboutInfo = await requestApi('about')
    $('library-info').textContent = aboutInfo.localModel
      ? 'Qwen3 Embedding 0.6B · Q8 · CPU · SQLite FTS5 + sqlite-vec'
      : tr('work.sqlite_fts5_text_search_model_not')
    $('about-version').textContent = tr('work.version') + aboutInfo.version
    $('about-cli').textContent =
      (aboutInfo.cli || tr('work.codex_cli_unavailable')) +
      tr('work.role_status_in_the_selected_project')
    $('about-changes').replaceChildren(
      ...aboutInfo.changes.map((text) => {
        const li = document.createElement('li')
        li.textContent = text
        return li
      }),
    )
    showAgents(liveState)
  } catch (e) {
    $('about-error').textContent = e.message
  }
}
function switchPage(page) {
  $('new-task').hidden = page === 'about'
  if (page === 'about') {
    loadAbout()
    poll()
  }
  for (const el of document.querySelectorAll('.page'))
    el.hidden = el.id !== page
  for (const el of document.querySelectorAll('[data-page]'))
    el.setAttribute('aria-pressed', String(el.dataset.page === page))
  $('page-title').textContent = pages[page]
  if (page === 'about') readResources()
  else clearTimeout(resourceTimer)
  if (page === 'references') loadReferences()
  if (page === 'testing') {
    renderTests()
    refresh()
    poll()
  }
  if (page === 'work' && $('git').open) loadCommits()
  if (page === 'past') {
    renderGrid()
    refresh()
    poll()
  }
  if (page === 'work') poll()
}
$('nav').onclick = (e) => {
  const page = e.target.closest('[data-page]')?.dataset.page
  if (page) {
    roleFilter = page === 'work' ? 'developer' : ''
    switchPage(page)
    window.scrollTo(0, 0)
  }
}
$('tasks').onclick = (e) => {
  if (e.target.dataset.log) {
    choice = e.target.dataset.log
    roleFilter = ''
    switchPage('work')
    window.scrollTo(0, 0)
  }
}
async function requestApi(route, body) {
  const opts = { headers: auth() }
  if (body) {
    opts.method = 'POST'
    opts.headers = {
      ...opts.headers,
      'Content-Type': 'application/json',
      'X-Orchestra': route,
    }
    opts.body = JSON.stringify(body)
  }
  const r = await fetch('/api/' + route, opts)
  const v = await r.json().catch(() => ({}))
  if (!r.ok)
    throw Error(v.error ?? tr('work.request_failed_check_access_and_input'))
  return v
}
async function loadCommits() {
  try {
    allCommits = await requestApi('commits')
    renderGit()
  } catch (e) {
    $('git-count').textContent = e.message
  }
}
function renderGit() {
  const q = $('git-search').value.toLowerCase()
  const items = allCommits.filter((c) =>
    (c.hash + ' ' + c.author + ' ' + c.subject).toLowerCase().includes(q),
  )
  if (oldest) items.reverse()
  $('git-count').textContent =
    tr('work.commits') +
    items.length +
    tr('budget.of') +
    allCommits.length +
    tr('work.all_local_branches_and_git_refs')
  $('commits').innerHTML =
    items
      .map(
        (c) =>
          '<div class="entry"><time>' +
          timeLabel(c.at) +
          '</time><div><em title="' +
          c.hash +
          '">' +
          c.hash.slice(0, 8) +
          '</em> · ' +
          esc(c.author) +
          '<details><summary data-hash="' +
          c.hash +
          '">' +
          esc(c.subject) +
          '</summary><pre></pre></details></div></div>',
      )
      .join('') || tr('work.nothing_found')
}
$('commits').onclick = async (e) => {
  const hash = e.target.dataset.hash
  if (!hash) return
  const pre = e.target.nextElementSibling
  if (pre.textContent) return
  pre.textContent = tr('work.loading')
  try {
    pre.textContent = (await requestApi('commits?hash=' + hash)).files
  } catch (err) {
    pre.textContent = err.message
  }
}
$('log-order').onclick = () => {
  logOldest = !logOldest
  $('log-order').textContent = logOldest
    ? tr('work.from_end')
    : tr('work.from_start')
  renderLive()
}
$('git-search').oninput = renderGit
$('order').onclick = () => {
  oldest = !oldest
  $('order').textContent = oldest
    ? tr('work.newest_first')
    : tr('work.oldest_first')
  renderGit()
}
function renderLive() {
  const { detail: d, current, choices, busy, latest } = liveState
  const demo = current?.startsWith('demo-')
  renderCode(d, demo)
  renderTests()
  $('choice').hidden = !choices.length
  const options = choices
    .map(
      (id) =>
        '<option value="' +
        id +
        '">' +
        (id.startsWith('demo-') ? tr('work.rehearsal') + id.slice(5) : id) +
        '</option>',
    )
    .join('')
  if ($('choice').innerHTML !== options) $('choice').innerHTML = options
  if (current) $('choice').value = current
  $('active-task').innerHTML = d
    ? '<div class="split"><small>' +
      esc(d.id) +
      (demo ? tr('work.test_repository') : '') +
      '</small><em>' +
      esc(statusLabel(d.rollback ? 'ROLLED_BACK' : (d.hold ?? d.phase))) +
      '</em></div><div class="text">' +
      esc(demo ? tr('work.testing_three_agents_in_a_temporary') : d.request) +
      fileLinks(d) + tr('work.base_commit') +
      d.base.slice(0, 8) +
      (d.commit ? ' → ' + d.commit.slice(0, 8) : '') +
      '</p>' +
      (d.reason ? '<p class="bad">' + esc(d.reason) + '</p>' : '') +
      reviewCard(d)
    : tr('work.create_your_first_task_to_get')
  let actions = ''
  if (
    d &&
    !demo &&
    latest === current &&
    !['CANCELLED', 'FAILED', 'COMPLETED'].includes(d.phase)
  ) {
    if (busy)
      actions = d.cancelling
        ? tr('work.cancelling_after_this_stage')
        : d.pausing
          ? tr('work.pause_requested')
          : button('pause', tr('work.pause_after_stage'))
    else {
      if (d.hold === 'NEEDS_INPUT') actions = tr('work.label')
      actions +=
        d.phase === 'PENDING' && !d.hold
          ? button('run', tr('work.run'))
          : button('resume', tr('work.resume'))
      actions += button('cancel', tr('work.cancel'))
    }
  }
  if (!demo && canRollback(d))
    actions = button('rollback', tr('work.roll_back_changes'))
  if (!demo && d) actions += approvalButton(d)
  if ($('actions').dataset.html !== actions) {
    $('actions').innerHTML = actions
    $('actions').dataset.html = actions
  }
  const agents =
    d?.agents ??
    Object.keys(names)
      .slice(0, 3)
      .map((role) => ({ role, state: tr('activity.waiting'), count: 0 }))
  $('roles').innerHTML = agents
    .map(
      (a, i) =>
        '<button class="role" data-role="' +
        a.role +
        '" aria-pressed="' +
        (a.role === roleFilter) +
        '"><span>0' +
        (i + 1) +
        tr('work.runs') +
        a.count +
        '</span><strong>' +
        names[a.role] +
        '</strong><em>' +
        esc(a.state) +
        '</em><div>' +
        esc(a.last || tr('work.no_activity_yet')) +
        '</div></button>',
    )
    .join('')
  const rows = (d?.entries ?? []).filter(
    (e) => !roleFilter || roleFilter === e.role,
  )
  if (!logOldest) rows.reverse()
  $('log-title').textContent = roleFilter
    ? names[roleFilter] + tr('work.log')
    : tr('work.event_log')
  $('log-note').textContent =
    rows.length +
    tr('work.events') +
    (logOldest ? tr('work.from_start_alt') : tr('work.newest_first_alt')) +
    tr('work.kyiv_time_archived_actions_show_stage')
  const html =
    rows
      .map(
        (e) =>
          '<div class="entry"><time>' +
          timeLabel(e.at) +
          '</time><div><em>' +
          names[e.role] +
          '</em><div class="text">' +
          esc(statusLabel(e.text)) +
          '</div></div></div>',
      )
      .join('') || tr('work.no_events_yet')
  if (previousLog !== html) {
    $('events').innerHTML = html
    previousLog = html
  }
}
$('roles').onclick = (e) => {
  const b = e.target.closest('[data-role]')
  if (b) {
    roleFilter = roleFilter === b.dataset.role ? '' : b.dataset.role
    renderLive()
    renderGrid()
  }
}
$('all-events').onclick = () => {
  roleFilter = ''
  renderLive()
}
$('choice').onchange = () => {
  choice = $('choice').value
  roleFilter = ''
  $('action-error').textContent = ''
  poll()
}
async function poll() {
  clearTimeout(nextPoll)
  const n = ++version
  try {
    const result = await requestApi('live?id=' + encodeURIComponent(choice))
    if (n !== version) return
    const changed =
      liveState && liveState.source?.stamp !== result.source?.stamp
    if (changed) {
      $('library-results').replaceChildren()
      $('library-status').textContent = tr(
        'work.project_version_changed_search_again',
      )
    }
    liveState = result
    showAgents(result)
    const s = result.source
    $('sync').hidden = !s
    $('sync-state').textContent =
      s?.error ||
      (s
        ? tr('work.working_version') +
          s.base.slice(0, 10) +
          tr('work.external_file_changes') +
          s.paths.length +
          (s.skipped.length ? tr('work.skipped') + s.skipped.length : '')
        : '')
    $('sync-files').textContent = s?.paths
      ? [...s.paths, ...s.skipped.map((p) => tr('work.skipped_alt') + p)].join(
          '\n',
        ) || tr('work.matches_approved_version')
      : ''
    if (changed) {
      if (!$('references').hidden) loadReferences()
      if ($('git').open) loadCommits()
    }
    renderLive()
    renderGrid()
  } catch (e) {
    showAgents(null)
    $('action-error').textContent = e.message
    if (!$('past').hidden) $('row-message').textContent = e.message
  } finally {
    if (n === version)
      nextPoll = setTimeout(poll, liveState?.busy ? 2500 : 10000)
  }
}
const pendingFiles=[]
let loadingFiles=false
const fileSize=n=>n<1048576?Math.ceil(n/1024)+tr('files.kib'):(n/1048576).toFixed(1)+tr('files.mib')
function clearFiles(){
  for(const item of pendingFiles)if(item.url)URL.revokeObjectURL(item.url)
  pendingFiles.length=0
  $('file-list').replaceChildren()
}
function renderFiles(){
  $('file-list').replaceChildren()
  for(const item of pendingFiles){
    const row=document.createElement('div')
    if(item.url){
      const img=new Image()
      img.src=item.url
      img.alt=''
      row.append(img)
    }
    const label=document.createElement('span')
    label.textContent=item.file.name+' · '+fileSize(item.file.size)
    const remove=document.createElement('button')
    remove.type='button'
    remove.className='ghost'
    remove.textContent='×'
    remove.setAttribute('aria-label',tr('files.remove')+item.file.name)
    remove.onclick=()=>{
      if(loadingFiles)return
      pendingFiles.splice(pendingFiles.indexOf(item),1)
      if(item.url)URL.revokeObjectURL(item.url)
      $('form-error').textContent=''
      renderFiles()
    }
    row.append(label,remove)
    $('file-list').append(row)
  }
}
function addFiles(files){
  if(loadingFiles)return
  let error=''
  const limit=25*1024*1024
  for(const file of files){
    const ext='.'+file.name.split('.').pop().toLowerCase()
    if(!$('task-files').accept.split(',').includes(ext)||file.name.length>180)error=tr('files.unsupported_format_or_filename')+file.name
    else if(!file.size||file.size>limit)error=tr('files.empty_or_oversized_file')+file.name
    else if(pendingFiles.length>=8||pendingFiles.reduce((s,x)=>s+x.file.size,file.size)>limit)error=tr('files.up_to_files_and_mib_per_task')
    else pendingFiles.push({file,url:/^\.(png|jpe?g|webp)$/.test(ext)?URL.createObjectURL(file):null})
  }
  $('form-error').textContent=error
  renderFiles()
}
$('pick-files').onclick=()=>$('task-files').click()
$('task-files').onchange=e=>{addFiles(e.target.files);e.target.value=''}
$('composer').addEventListener('paste',e=>{
  if(!e.clipboardData?.files.length)return
  e.preventDefault()
  addFiles(e.clipboardData.files)
})
$('composer').ondragover=e=>{
  if(!e.dataTransfer.types.includes('Files'))return
  e.preventDefault()
  $('file-zone').classList.add('over')
}
$('composer').ondragleave=e=>{if(!$('composer').contains(e.relatedTarget))$('file-zone').classList.remove('over')}
$('composer').ondrop=e=>{
  $('file-zone').classList.remove('over')
  if(!e.dataTransfer.files.length)return
  e.preventDefault()
  addFiles(e.dataTransfer.files)
}
function fileLinks(t){
  if(!t.attachments?.length)return ''
  return '<div class="task-attachments">'+t.attachments.map((file,i)=>
    '<button type="button" class="ghost" data-file-id="'+t.id+'" data-file-index="'+i+'">↓ '+esc(file.name)+' · '+fileSize(file.size)+'</button>').join('')+'</div>'
}
const downloadFile=(async e=>{
  const button=e.target.closest('button[data-file-id]')
  if(!button)return
  const {fileId:id,fileIndex:index}=button.dataset
  try{
    const response=await fetch('/api/attachment?'+new URLSearchParams({id,index}),{headers:auth()})
    if(!response.ok)throw Error()
    const disposition=response.headers.get('Content-Disposition')||''
    const link=document.createElement('a')
    link.download=decodeURIComponent(disposition.split("''")[1]||'attachment')
    link.href=URL.createObjectURL(await response.blob())
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),60000)
  }catch{alert(tr('files.download_failed_check_your_acc'))}
})
document.addEventListener('click',e=>{if(e.target.closest('button[data-file-id]'))downloadFile(e)},true)
$('new-task').onclick = async () => {
  await poll()
  $('caps').textContent =
    tr('work.base') +
    (liveState?.source?.base?.slice(0, 10) ?? '—') +
    tr('work.project_files_will_refresh_before_launch') +
    $('sync-files').textContent +
    tr('work.create_first_then_run_separately_only')
  $('form-error').textContent = ''
  $('composer').showModal()
}
$('close').onclick = () => $('composer').close()
async function submit(body) {
  if (sending) return
  sending = true
  const trigger = document.activeElement?.closest('button')
  if (trigger) {
    trigger.setAttribute('aria-busy', 'true')
    trigger.disabled = true
  }
  const msg =
    body.action === 'add'
      ? $('form-error')
      : $('past').hidden
        ? $('action-error')
        : $('row-message')
  msg.textContent = ''
  try {
    const result = await requestApi('tasks', body)
    choice = result.id
    roleFilter = ''
    if (body.action === 'add') {
      $('composer').close()
      clearFiles()
      $('request').value = ''
      switchPage('work')
    }
    if (body.action === 'pause')
      msg.textContent = tr('work.pausing_after_this_stage')
    await poll()
    await refresh()
    if (body.action === 'approve')
      msg.textContent = tr('work.approved_for_future_tasks')
    setTimeout(poll, 1500)
  } catch (e) {
    msg.textContent = e.message
  } finally {
    if (trigger) {
      trigger.removeAttribute('aria-busy')
      trigger.disabled = false
    }
    sending = false
  }
}
$('create').onclick = async () => {
  const request = $('request').value.trim()
  if (!request) {
    $('form-error').textContent = tr('work.describe_the_task')
    return
  }
  if (sending || loadingFiles) return
  loadingFiles=true
  $('pick-files').disabled=true
  try {
    const attachments=[]
    for(const {file} of pendingFiles){
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result.split(',')[1])
        reader.onerror=reader.onabort=()=>reject(Error(tr('files.could_not_read_the_file_select')))
        reader.readAsDataURL(file)
      })
      attachments.push({name:file.name,data})
    }
    await submit({action:'add',request,head:false,attachments})
  }catch(error){$('form-error').textContent=error.message}
  finally{loadingFiles=false;$('pick-files').disabled=false}
}
function taskAction(task, body) {
  const b = task?.budget
  const keys = ['five', 'week'].filter(
    (k) => b?.caps[k] && b[k]?.spent >= b.caps[k],
  )
  if (body.action !== 'resume' || !keys.length) return submit(body)
  const dialog = $('extra-dialog'),
    fields = $('extra-fields')
  fields.replaceChildren()
  $('extra-info').textContent =
    task.id + tr('work.budget_exhausted_choose_how_much_to')
  const extra = { attempt: task.attempt, five: 0, week: 0 }
  let blocked = false
  for (const key of keys) {
    const cap = b.caps[key],
      spent = b[key].spent
    const min = Math.floor(spent - cap) + 1,
      max = 100 - cap
    const label = document.createElement('label')
    label.textContent =
      (key === 'five' ? tr('budget.5_hours') : tr('app.week')) +
      tr('work.used') +
      spent +
      tr('work.of') +
      cap +
      tr('budget.pp')
    fields.append(label)
    if (min > max) {
      label.append(tr('work.limit_of_100_pp_reached'))
      blocked = true
      continue
    }
    const row = document.createElement('div')
    row.className = 'buttons'
    const input = document.createElement('input')
    const preview = document.createElement('p')
    input.type = 'number'
    input.required = true
    input.min = min
    input.max = max
    input.step = '1'
    input.placeholder = tr('work.custom_amount')
    input.setAttribute(
      'aria-label',
      tr('work.add_percentage_points_for') +
        (key === 'five' ? tr('budget.5_hours') : tr('budget.week')),
    )
    input.oninput = () => {
      extra[key] = input.valueAsNumber
      preview.textContent = input.validity.valid
        ? tr('work.new_limit') +
          (cap + extra[key]) +
          tr('work.pp_available') +
          num(cap + extra[key] - spent) +
          tr('budget.pp')
        : tr('work.enter_a_value_from') +
          min +
          tr('work.to') +
          max +
          tr('budget.pp')
    }
    for (const amount of [5, 10]) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'ghost'
      btn.textContent = '+' + amount + tr('budget.pp')
      btn.disabled = amount < min || amount > max
      btn.onclick = () => {
        input.value = amount
        input.oninput()
      }
      row.append(btn)
    }
    row.append(input)
    fields.append(row, preview)
    input.oninput()
  }
  $('extra-submit').disabled = blocked
  $('extra-form').onsubmit = (e) => {
    e.preventDefault()
    if (sending || blocked) return
    dialog.close()
    submit({ ...body, extra })
  }
  dialog.showModal()
}
$('extra-close').onclick = () => $('extra-dialog').close()
$('actions').onclick = (e) => {
  const action = e.target.dataset.command
  if (!action) return
  const id = liveState.current
  if (action === 'approve') return confirmApproval(id, e.target.dataset.commit)
  if (action === 'rollback') return rollbackTask(id)
  if (
    action === 'cancel' &&
    !confirm(
      tr('work.cancel_alt') + id + tr('work.history_and_files_will_be_kept'),
    )
  )
    return
  taskAction(liveState.detail, { action, id, answer: $('answer')?.value })
}
const localText = (en, uk) => (document.documentElement.lang === 'uk' ? uk : en)
function stageInfo(t) {
  if(t.hold==='PAUSED' && t.quotaRetryAt && data?.settings?.autoResume!==false)
    return '<p>'+esc(tr('work.auto_notice')+new Date(t.quotaRetryAt).toLocaleString())+'</p>'
  const p = t.progress
  if (!p) {
    if (t.phase === 'FAILED')
      return (
        '<p class="bad">' +
        esc(
          taskMessage(t) ||
            localText(
              'Check the task log before retrying.',
              'Перевірте журнал завдання перед повторною спробою.',
            ),
        ) +
        '</p>'
      )
    if (t.hold)
      return (
        '<p>' +
        localText(
          'Review the log, then choose Resume.',
          'Перевірте журнал і натисніть «Продовжити».',
        ) +
        '</p>'
      )
    return ''
  }
  const c = p.tests
  const details = c
    ? [c.passed + ' ✔', c.failed + ' ✖', c.skipped + ' ↷', c.last].join(' · ')
    : ''
  return (
    '<p class="stage-now" role="status">' +
    esc(names[p.role]) +
    ' · ' +
    esc(p.check || statusLabel(t.phase)) +
    ' · <span data-ms="0" data-since="' +
    Number(p.since) +
    '"></span><br>' +
    esc(details) +
    ' ' +
    localText('Last activity', 'Остання активність') +
    ' · ' +
    esc(timeLabel(p.updated)) +
    '</p>'
  )
}
function tickGrid() {
  for (const el of $('task-grid').querySelectorAll('[data-ms]')) {
    const total =
      Number(el.dataset.ms) +
      (el.dataset.since
        ? Math.max(0, Date.now() - Number(el.dataset.since))
        : 0)
    const seconds = Math.floor(total / 1000)
    el.textContent = [
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ]
      .map((n) => String(n).padStart(2, '0'))
      .join(':')
  }
}
function renderGrid() {
  if ($('past').hidden || !data) return
  const q = $('search').value.trim().toLowerCase()
  const items = [...data.history.tasks]
  const latest = liveState?.latestDetail
  if (latest) {
    const i = items.findIndex((t) => t.id === latest.id)
    if (i < 0) items.unshift(latest)
    else items[i] = latest
  }
  if (
    !items.length &&
    liveState?.current?.startsWith('demo-') &&
    liveState.detail
  )
    items.push({
      ...liveState.detail,
      demo: true,
      request: tr('work.rehearsal_test_repository'),
    })
  const stamp = (at) => (at ? esc(timeLabel(at)) : '—')
  const html =
    items
      .filter((t) => (t.id + ' ' + t.request).toLowerCase().includes(q))
      .map((t) => {
        const active =
          t === latest &&
          !['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.phase)
        let actions = ''
        if (active) {
          if (liveState.busy)
            actions = t.cancelling
              ? tr('work.cancelling_after_this_stage')
              : t.phase === 'COMMITTING'
                ? tr('work.finishing')
                : (t.pausing
                    ? tr('work.pausing_after_stage')
                    : button('pause', tr('work.pause_after_stage_alt'))) +
                  button('cancel', tr('work.cancel'))
          else
            actions =
              (t.phase === 'PENDING' && !t.hold
                ? button('run', tr('work.run'))
                : button('resume', tr('work.resume'))) +
              button('cancel', tr('work.cancel'))
        }
        if (!t.demo && canRollback(t))
          actions = button('rollback', tr('work.roll_back_changes'))
        if (!t.demo) actions += approvalButton(t)
        if (
          !t.demo &&
          !t.rollback &&
          t.phase === 'COMPLETED' &&
          location.hostname !== '127.0.0.1' &&
          liveState.previews?.includes(t.id + '/' + t.commit + '.html.gz')
        )
          actions +=
            '<button data-preview="' +
            esc(t.id) +
            '" data-version="' +
            esc(t.commit) +
            '">' +
            localText('Preview result', 'Переглянути результат') +
            '</button>'
        const status = t.rollback
          ? 'ROLLED_BACK'
          : (t.hold ?? t.status ?? t.phase)
        const rows = (t.agents ?? [])
          .map(
            (a) =>
              `<tr><th scope="row">${names[a.role]}${a.count > 1 ? ' ×' + a.count : ''}${tr('work.label_alt')}${stamp(a.startedAt)}${tr('work.label_alt_alt')}${stamp(a.stoppedAt)}${tr('work.label_alt_alt_alt')}${a.startedAt ? (a.estimated ? '≈ ' : '') + '<span data-ms="' + a.elapsed + '" data-since="' + (a.activeSince ?? '') + '"></span>' : '—'}${tr('work.td_data_label_status_class')}${a.activeSince ? 'working' : ''}">${esc(a.state)}</td></tr>`,
          )
          .join('')
        return `<article data-id="${t.id}"><div class="split"><strong>${t.id} · ${esc(statusLabel(status))}</strong><div class="buttons">${actions}<button data-log="${t.demo ? liveState.current : t.id}${tr('work.log_alt')}${t.origin === 'codex' ? tr('work.codex_chat') : ''}
 ${stageInfo(t)}<p>${esc(t.request)}</p>${fileLinks(t)}${active && t.reason ? '<p style="white-space:pre-wrap;overflow-wrap:anywhere">' + esc(taskMessage(t)) + '</p>' : ''}
 ${reviewCard(t)}${taskDetails(t)}${tr('work.table_aria_label_agents')}${t.id}${tr('work.agent_start_stop_duration_current_status')}${rows || tr('work.agent_data_unavailable')}</tbody></table></article>`
      })
      .join('') || tr('work.no_tasks_found')
  const grid = $('task-grid')
  if (grid.dataset.html !== html) {
    const opened = [...grid.querySelectorAll('details[open]')].map(
      (el) => el.closest('article').dataset.id,
    )
    grid.innerHTML = html
    for (const el of grid.querySelectorAll('details'))
      el.open = opened.includes(el.closest('article').dataset.id)
    grid.dataset.html = html
  }
  tickGrid()
}
setInterval(() => {
  if (!$('past').hidden) tickGrid()
}, 1000)
$('task-grid').onclick = (e) => {
  if (e.target.dataset.preview) {
    const { preview, version } = e.target.dataset
    window.open(
      '/api/preview?' + new URLSearchParams({ id: preview, commit: version }),
      '_blank',
      'noopener,noreferrer',
    )
    return
  }
  if (e.target.dataset.tests) {
    $('test-choice').dataset.wanted = e.target.dataset.tests
    switchPage('testing')
    window.scrollTo(0, 0)
    return
  }
  const { command: action, log } = e.target.dataset
  if (log) {
    choice = log
    roleFilter = ''
    switchPage('work')
    window.scrollTo(0, 0)
    return
  }
  if (!action || sending) return
  const id = e.target.closest('article').dataset.id
  if (action === 'approve') return confirmApproval(id, e.target.dataset.commit)
  if (action === 'rollback') return rollbackTask(id)
  const t = liveState?.latestDetail
  if (t?.id !== id) return
  if (
    action === 'cancel' &&
    !confirm(
      tr('work.cancel_alt') +
        id +
        (liveState.busy ? tr('work.after_the_current_stage') : '') +
        tr('work.history_and_files_will_be_kept'),
    )
  )
    return
  let answer
  if (action === 'resume' && t.hold === 'NEEDS_INPUT') {
    answer = prompt(t.reason || tr('work.reply_to_agent'))?.trim()
    if (!answer) return
  }
  taskAction(t, { action, id, answer })
}
switchPage('past')

let projectInfo, creatingProject
function goProject(id) {
  const url = new URL(location.href)
  url.searchParams.set('project', id)
  location.assign(url)
}
async function loadProjects() {
  try {
    projectInfo = await requestApi('projects')
    const select = $('project-choice')
    select.replaceChildren(
      ...projectInfo.projects.map((p) => new Option(p.name, p.id)),
    )
    select.value = projectInfo.current
    select.disabled = $('project-edit').disabled = false
    $('project-path').textContent = projectInfo.path
    $('task-project').textContent =
      projectInfo.name + tr('work.separate_git_branch')
    document.title = projectInfo.name + tr('work.kosh')
  } catch {
    $('project-path').textContent = tr('work.could_not_open_project')
    const link = document.createElement('a')
    link.href = '/'
    link.textContent = tr('work.back_to_home')
    $('project-path').append(link)
  }
}
function projectDialog(create) {
  creatingProject = create
  $('create-options').hidden = !create
  $('project-slug').value = ''
  $('project-template').value = 'auto'
  $('project-title').textContent = create
    ? tr('work.new_project')
    : tr('work.project_description')
  $('project-name').value = create ? '' : projectInfo.name
  $('project-name').readOnly = !create
  $('project-description').value = create ? '' : projectInfo.description
  $('project-note').textContent = create
    ? tr('work.kosh_will_create_a_folder_next')
    : tr('work.before_the_first_run_edits_update')
  $('project-error').textContent = ''
  $('project-save').textContent = create
    ? tr('work.create_project')
    : tr('work.save_changes')
  $('project-dialog').showModal()
  $(create ? 'project-name' : 'project-description').focus()
}
$('project-choice').onchange = (e) => goProject(e.target.value)
$('project-new').onclick = () => projectDialog(true)
$('project-edit').onclick = () => projectDialog(false)
$('project-close').onclick = () => $('project-dialog').close()
$('project-form').onsubmit = async (e) => {
  e.preventDefault()
  const description = $('project-description').value.trim(),
    name = $('project-name').value.trim()
  if (!description || !name || /[\\/]/.test(name)) {
    $('project-error').textContent = tr('work.enter_a_name_without_slashes_and')
    return
  }
  $('project-save').disabled = true
  try {
    const result = await requestApi(
      'projects',
      creatingProject
        ? {
            action: 'create',
            name,
            description,
            slug: $('project-slug').value.trim(),
            template: $('project-template').value,
          }
        : { action: 'edit', description, revision: projectInfo.revision },
    )
    if (result.id) goProject(result.id)
    else location.reload()
  } catch (err) {
    $('project-error').textContent = err.message
  } finally {
    $('project-save').disabled = false
  }
}
loadProjects()

function canRollback(t) {
  return (
    t && !t.rollback && (t.commit || ['FAILED', 'CANCELLED'].includes(t.phase))
  )
}
const rollbackDialog = $('rollback-dialog')
$('rollback-close').onclick = () => rollbackDialog.close()
async function rollbackTask(id) {
  if (sending) return
  sending = true
  const msg = $('past').hidden ? $('action-error') : $('row-message')
  msg.textContent = ''
  try {
    const { preview: p, token } = await requestApi('tasks', {
      action: 'rollback',
      id,
    })
    $('rollback-title').textContent = tr('work.rollback') + id
    $('rollback-info').textContent =
      p.project +
      ' · ' +
      p.branch +
      '\n' +
      (p.commit
        ? tr('work.a_revert_commit_will_undo_changes') +
          p.commit.slice(0, 10) +
          '. ' +
          (p.referenceOnly
            ? tr('work.the_approved_version_for_future_tasks')
            : p.integrated
              ? tr('work.the_current_project_branch_will_change')
              : tr('work.only_the_task_branch_will_change'))
        : tr('work.the_draft_worktree_will_be_archived'))
    $('rollback-files').textContent = p.files
    $('rollback-error').textContent = ''
    const confirmButton = $('rollback-confirm')
    confirmButton.disabled = false
    confirmButton.onclick = async () => {
      if (sending) return
      sending = true
      confirmButton.disabled = $('rollback-close').disabled = true
      try {
        await requestApi('tasks', { action: 'rollback', id, token })
        rollbackDialog.close()
        choice = id
        await Promise.all([poll(), refresh()])
        msg.textContent = id + tr('work.rolled_back_history_preserved')
      } catch (err) {
        $('rollback-error').textContent = err.message
      } finally {
        sending = false
        $('rollback-close').disabled = false
      }
    }
    rollbackDialog.showModal()
  } catch (err) {
    msg.textContent = err.message
  } finally {
    sending = false
  }
}

function approvalButton(t) {
  if (t.rollback || t.phase !== 'COMPLETED' || !t.commit) return ''
  const d = liveState?.deployment
  if (d?.commit === t.commit && t.approvedAt) {
    if (d.status === 'published' && d.head === t.commit)
      return '<em>✓ ' + localText('Published', 'Опубліковано') + '</em>'
    if (d.status === 'failed')
      return '<span class="bad">' + esc(d.message) + '</span>'
  }
  if (t.approvedAt)
    return tr('work.approved') + timeLabel(t.approvedAt) + '</em>'
  if (t.base !== liveState?.source?.base) return tr('work.previous_base')
  return (
    '<button data-command="approve" data-commit="' +
    t.commit +
    (d
      ? '">' +
        localText('Approve and publish', 'Затвердити й опублікувати') +
        '</button>'
      : tr('work.approve_version'))
  )
}
function confirmApproval(id, commit) {
  if (
    confirm(
      tr('work.approve') +
        id +
        ' · ' +
        commit.slice(0, 10) +
        tr('work.for_all_future_tasks_in_this') +
        (liveState.deployment
          ? localText(
              ' This also publishes to main.',
              ' Це також опублікує зміни в main.',
            )
          : '') +
        (liveState.source?.paths.length
          ? tr('work.including_external_changes') +
            liveState.source.paths.join('\n')
          : ''),
    )
  )
    submit({ action: 'approve', id, commit })
}
let refPaths = [],
  refRequest = 0
async function loadReferences() {
  clearPreview()
  $('gallery').replaceChildren()
  const n = ++refRequest
  try {
    const { paths, base, original, candidate, changes } =
      await requestApi('references')
    if (n !== refRequest) return
    $('ref-head').hidden = !candidate
    $('ref-head').onclick = async () => {
      if (
        !candidate ||
        !confirm(
          tr('work.approve_all_commits_from') +
            original.slice(0, 10) +
            tr('work.to') +
            candidate.slice(0, 10) +
            tr('work.without_unsaved_changes') +
            changes,
        )
      )
        return
      try {
        await requestApi('tasks', {
          action: 'accept-head',
          base: original,
          head: candidate,
        })
        await poll()
        await loadReferences()
      } catch (e) {
        $('ref-base').textContent = e.message
      }
    }
    refPaths = paths
    artBase = base
    galleryPage = 0
    loadArtLog()
    $('ref-base').textContent =
      base.slice(0, 10) + tr('work.base_for_future_tasks_history_before')
    filterRefs()
  } catch {
    $('ref-base').textContent = tr('work.could_not_read_the_baseline')
  }
}
function filterRefs() {
  const q = $('ref-search').value.trim().toLowerCase()
  const hits = refPaths.filter((path) => {
    if ($('category').value === 'image' && !isGraphic(path)) return false
    const p = path.toLowerCase()
    return (
      p.includes(q) ||
      ('абрикос apricot'.includes(q) && /hero-portraits|apricot/.test(p)) ||
      ('ігрове поле board'.includes(q) &&
        /gameboard|dev-board|dev-level-scene|game-board/.test(p)) ||
      ('алгоритми algorithms'.includes(q) && p.includes('match3.ts'))
    )
  })
  const select = $('ref-path'),
    old = select.value
  select.replaceChildren(...hits.map((path) => new Option(path, path)))
  if (old && hits.includes(old)) select.value = old
  else
    select.value =
      hits.find((p) => p.endsWith('hero-portraits.png') && q) ||
      hits.find((p) => q && p.endsWith('Empty Gameboard.png')) ||
      hits[0] ||
      ''
  galleryHits = hits
  galleryPage = Math.max(0, Math.floor(hits.indexOf(select.value) / 8))
  drawGallery()
  refHistory()
}
function clearPreview() {
  resetUpload()
  $('art-actions').hidden = true
  $('ref-image').hidden = true
  $('ref-image').removeAttribute('src')
  $('ref-text').textContent = ''
  $('ref-info').textContent = tr('work.loading')
}
async function refHistory() {
  const n = ++refRequest,
    path = $('ref-path').value
  clearPreview()
  $('ref-versions').replaceChildren()
  if (!path) {
    $('ref-info').textContent = tr('app.no_matches')
    return
  }
  try {
    const { versions } = await requestApi(
      'references?path=' + encodeURIComponent(path),
    )
    if (n !== refRequest) return
    $('ref-versions').replaceChildren(
      ...versions.map(
        (v, i) =>
          new Option(
            (i ? '' : tr('work.current')) +
              timeLabel(v.at) +
              ' · ' +
              v.commit.slice(0, 8) +
              ' · ' +
              v.subject,
            v.commit,
          ),
      ),
    )
    previewReference()
  } catch {
    if (n === refRequest)
      $('ref-info').textContent = tr('work.could_not_load_history')
  }
}
async function previewReference() {
  const n = ++refRequest
  clearPreview()
  try {
    const result = await requestApi(
      'references?path=' +
        encodeURIComponent($('ref-path').value) +
        '&commit=' +
        $('ref-versions').value,
    )
    if (n !== refRequest) return
    $('ref-info').textContent =
      $('ref-versions').selectedIndex === 0
        ? tr('work.current_file')
        : tr('work.previous_version_read_only')
    if (result.image) {
      $('ref-image').src = result.image
      $('ref-image').hidden = false
      $('art-actions').hidden = false
    } else $('ref-text').textContent = result.text
  } catch {
    if (n === refRequest)
      $('ref-info').textContent = tr(
        'work.preview_unavailable_for_this_version',
      )
  }
}
$('ref-search').oninput = filterRefs
$('ref-path').onchange = () => {
  galleryPage = Math.floor(galleryHits.indexOf($('ref-path').value) / 8)
  drawGallery()
  refHistory()
}
$('ref-versions').onchange = previewReference

let chatDraft = {},
  chatPreview,
  chatBusy = false
function chatLine(text, own = false) {
  const box = $('chat-messages'),
    line = document.createElement('p')
  line.className = own ? 'sent' : 'received'
  line.textContent = text
  box.append(line)
  box.scrollTop = box.scrollHeight
}
function resetChat() {
  chatDraft = {}
  chatPreview = undefined
  $('chat-input').value = ''
  $('chat-confirm').hidden = true
  $('chat-messages').replaceChildren()
  chatLine(tr('work.i_can_help_create_a_project'))
}
$('chat-open').onclick = () => {
  if (!$('chat-messages').childElementCount) resetChat()
  $('chat-window').showModal()
  $('chat-input').focus()
}
$('chat-close').onclick = () => $('chat-window').close()
$('chat-reset').onclick = resetChat
$('chat-input').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $('chat-form').requestSubmit()
  }
}
async function sendChat(message) {
  if (chatBusy || !message) return
  chatBusy = true
  $('chat-send').disabled =
    $('chat-reset').disabled =
    $('chat-confirm').disabled =
    $('chat-input').disabled =
      true
  const create =
    chatPreview &&
    /^(так|створи|підтверджую|yes|confirm|create)$/iu.test(message)
  chatLine(message, true)
  $('chat-input').value = ''
  try {
    if (create) {
      const result = await requestApi('projects', {
        action: 'create',
        name: chatDraft.name,
        description: chatDraft.description,
        ...chatPreview,
      })
      chatLine(tr('work.project_created_opening_the_first_task'))
      goProject(result.id)
      return
    }
    const turn = await requestApi('projects', {
      action: 'chat',
      message,
      draft: chatDraft,
    })
    chatDraft = turn.draft
    chatPreview = turn.preview
    chatLine(turn.reply)
  } catch (err) {
    chatPreview = undefined
    chatLine(err.message + tr('work.try_again_or_type_folder_my'))
  } finally {
    chatBusy = false
    $('chat-confirm').hidden = !chatPreview
    $('chat-send').disabled =
      $('chat-reset').disabled =
      $('chat-confirm').disabled =
      $('chat-input').disabled =
        false
    $('chat-input').focus()
  }
}
$('chat-form').onsubmit = (e) => {
  e.preventDefault()
  sendChat($('chat-input').value.trim())
}
$('chat-confirm').onclick = () =>
  sendChat($('chat-input').value.trim() || tr('work.yes'))

function taskMessage(t) {
  if (t.phase !== 'REVIEWING' || t.hold !== 'PAUSED') return t.reason
  const match = t.reason?.match(
    /Chromium .*?"passed":(\d+),"failed":0,"skipped":0/,
  )
  if (!match) return t.reason
  return (
    tr('work.all_checks_passed_chromium_tests_passed') +
    match[1] +
    tr('work.click_resume_for_simba_to_review')
  )
}

function reviewCard(t) {
  const simba = t.agents?.find((a) => a.role === 'reviewer')
  const rounds = simba?.reviews
  if (!rounds?.length) return ''
  const last = rounds.at(-1)
  const verified =
    t.phase === 'REVIEWING' &&
    t.hold === 'PAUSED' &&
    t.reason?.includes('Chromium')
  const waiting = last.revision && last.decision === 'changes'
  const heading = verified
    ? tr('work.checks_passed_awaiting_another_review_by')
    : waiting
      ? tr('work.updated_awaiting_a_new_review')
      : last.decision === 'approved'
        ? tr('work.simba_approved_the_changes')
        : last.decision === 'input'
          ? tr('work.simba_is_waiting_for_a_reply')
          : tr('work.simba_requested_changes')
  return (
    '<section class="review-card"><b>' +
    heading +
    '</b>' +
    rounds
      .map((r, i) => {
        const previous = verified || i < rounds.length - 1 || r.revision
        const title =
          r.decision === 'changes'
            ? previous
              ? tr('work.previous_feedback')
              : tr('work.what_needs_to_change')
            : r.decision === 'approved'
              ? tr('activity.approved')
              : tr('work.question')
        return (
          '<p><strong>Simba · ' +
          (i + 1) +
          ' · ' +
          title +
          '</strong></p><div>' +
          esc(r.summary) +
          '</div>' +
          (r.revision
            ? tr('work.sonya_changes_made') + esc(r.revision) + '</div>'
            : '')
        )
      })
      .join('') +
    '</section>'
  )
}
function fields(t) {
  return [
    [tr('app.plan'), t.plan],
    [tr('work.implementation'), t.changes],
    [tr('work.code_review'), t.review],
    [tr('app.files'), t.files?.join('\n')],
    [tr('app.commit'), t.commit],
    [tr('app.rollback'), t.rollback?.reverse],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => '<p><b>' + k + '</b></p><pre>' + esc(v) + '</pre>')
    .join('')
}
function taskDetails(t) {
  return (
    tr('work.execution_details') +
    fields(t) +
    tr('work.fixes') +
    (t.fixes || 0) +
    '</p>' +
    (!t.demo
      ? '<button class="ghost" data-tests="' + t.id + tr('work.task_checks')
      : '') +
    '</details>'
  )
}
function renderCode(d, demo) {
  const dev = d?.agents.find((a) => a.role === 'developer')
  const box = $('code-status')
  box.innerHTML = d
    ? tr('work.sonya_developer') +
      esc(dev?.state) +
      '</h2>' +
      (!demo
        ? '<button class="ghost" data-report="' + d.id + tr('work.code_changes')
        : '') +
      '</div><p>' +
      esc(dev?.last || tr('work.waiting_for_first_run')) +
      '</p>' +
      fields(d)
    : tr('work.no_development_tasks_yet')
}
$('git').ontoggle = () => {
  if ($('git').open) loadCommits()
}
$('report-close').onclick = () => $('report-dialog').close()
let reportNumber = 0
document.addEventListener('click', async (e) => {
  const { report, check } = e.target.dataset
  if (!report) return
  const n = ++reportNumber
  $('report-image').hidden = true
  $('report-name').textContent =
    report + ' · ' + (check || tr('work.code_changes_alt'))
  $('report-text').textContent = tr('work.loading')
  $('report-dialog').showModal()
  try {
    const result = await requestApi(
      'report?id=' +
        report +
        (check ? '&check=' + encodeURIComponent(check) : ''),
    )
    if (n === reportNumber)
      $('report-text').textContent = result.text || tr('work.log_is_empty')
  } catch {
    if (n === reportNumber)
      $('report-text').textContent = tr('work.log_unavailable_for_this_attempt')
  }
})
$('test-choice').onchange = renderTests
function renderTests() {
  if (!data || $('testing').hidden) return
  const sel = $('test-choice')
  const all = data.history.tasks.map((t) =>
    t.id === liveState?.latestDetail?.id
      ? { ...t, ...liveState.latestDetail }
      : t,
  )
  const demo =
    !all.length &&
    liveState?.current?.startsWith('demo-') &&
    liveState.detail?.checks
  if (demo)
    all.push({
      ...liveState.detail,
      demo: true,
      request: tr('work.testing_agent_isolation_in_a_test'),
    })
  const chosen = sel.dataset.wanted || sel.value
  delete sel.dataset.wanted
  const ids = all.map((t) => t.id)
  if ([...sel.options].map((o) => o.value).join() !== ['', ...ids].join()) {
    sel.replaceChildren(
      new Option(tr('work.all_tasks'), ''),
      ...ids.map((id) => new Option(id, id)),
    )
  }
  sel.value = ids.includes(chosen) ? chosen : ''
  const list = all.filter((t) => !sel.value || t.id === sel.value)
  const checks = list.flatMap((t) => t.checks)
  const sum = (k) => checks.reduce((s, c) => s + (c.tests?.[k] || 0), 0)
  const html =
    (demo ? tr('work.rehearsal_data_this_project_has_no') : '') +
    '<article class="metrics">' +
    metric(tr('work.checks'), checks.length) +
    metric(
      tr('work.failed_checks'),
      checks.filter((c) => c.code !== 0).length,
    ) +
    metric(tr('work.tests_passed'), sum('passed')) +
    metric(tr('work.tests_failed'), sum('failed')) +
    metric(tr('work.skipped_alt_alt'), sum('skipped')) +
    metric(
      tr('work.total_s'),
      checks.reduce((s, c) => s + (c.ms || 0), 0) / 1000,
    ) +
    '</article>' +
    (list
      .map(
        (t) =>
          '<article><div class="split"><h2>' +
          t.id +
          '</h2><em>' +
          esc(statusLabel(t.rollback ? 'ROLLED_BACK' : t.hold || t.phase)) +
          '</em></div><p>' +
          esc(t.request) +
          '</p>' +
          (t.checks
            .map(
              (c) =>
                '<div class="check-row"><div><strong class="' +
                (c.code === 0 ? 'working' : 'bad') +
                '">' +
                (c.code === 0
                  ? '✓ '
                  : c.code == null
                    ? tr('work.interrupted')
                    : '✗ ') +
                esc(c.name) +
                tr('work.round') +
                ((c.fix ?? 0) + 1) +
                tr('activity.exit_code') +
                (c.code ?? '—') +
                (c.started ? ' · ' + timeLabel(c.started) : '') +
                (c.ms != null ? ' · ' + num(c.ms / 1000) + tr('work.s') : '') +
                '</p>' +
                (c.tests
                  ? tr('work.passed') +
                    c.tests.passed +
                    tr('work.failed') +
                    c.tests.failed +
                    tr('work.skipped_alt_alt_alt') +
                    c.tests.skipped +
                    '</p>'
                  : '') +
                '</div>' +
                (c.attempt && !t.demo
                  ? '<button class="ghost" data-report="' +
                    t.id +
                    '" data-check="' +
                    esc(c.attempt + '-' + c.name) +
                    tr('work.log_alt_alt')
                  : '') +
                '</div>',
            )
            .join('') || tr('work.no_completed_checks')) +
          (t.phase === 'TESTING' && !t.hold && liveState?.busy
            ? tr('work.checks_in_progress')
            : '') +
          (t.reason ? '<p class="bad">' + esc(taskMessage(t)) + '</p>' : '') +
          (reviewCard(t) ||
            (t.review ? tr('work.review') + esc(t.review) + '</p>' : '')) +
          '</article>',
      )
      .join('') || tr('work.no_tasks_yet_results_and_logs'))
  if ($('test-results').dataset.last !== html) {
    $('test-results').innerHTML = html
    $('test-results').dataset.last = html
  }
}

const isGraphic = (p) => /\.(png|jpe?g|webp|svg|gif|bmp|ico|avif)$/i.test(p)
let artBase = '',
  galleryPage = 0,
  galleryHits = [],
  galleryRevision = 0,
  proposed = null,
  uploadRevision = 0
async function loadArtLog() {
  const el = $('art-log')
  try {
    const log = await requestApi('art')
    el.innerHTML =
      log
        .map(
          (c) =>
            '<div class="entry"><time>' +
            timeLabel(c.at) +
            '</time><div><em>' +
            esc(c.commit.slice(0, 8)) +
            '</em> ' +
            esc(c.subject) +
            c.files
              .map(
                (f) =>
                  '<button class="history-file ghost" data-revision="' +
                  c.commit +
                  '" data-path="' +
                  esc(encodeURIComponent(f.slice(2))) +
                  '">' +
                  esc(
                    {
                      A: tr('work.added'),
                      M: tr('work.modified'),
                      D: tr('work.marked_for_deletion'),
                    }[f[0]] ?? f[0],
                  ) +
                  ' · ' +
                  esc(f.slice(2)) +
                  '</button>',
              )
              .join('') +
            '</div></div>',
        )
        .join('') || tr('work.no_image_changes_yet')
  } catch {
    el.textContent = tr('work.could_not_load_history_alt')
  }
}
$('show-art-log').onclick = () => {
  $('art-history').hidden = !$('art-history').hidden
  $('show-art-log').setAttribute(
    'aria-expanded',
    String(!$('art-history').hidden),
  )
}
$('category').onchange = filterRefs
$('prev-art').onclick = () => {
  galleryPage--
  drawGallery()
}
$('next-art').onclick = () => {
  galleryPage++
  drawGallery()
}
async function drawGallery() {
  const n = ++galleryRevision
  const start = galleryPage * 8,
    paths = galleryHits.slice(start, start + 8)
  $('gallery-count').textContent = paths.length
    ? start +
      1 +
      '–' +
      (start + paths.length) +
      tr('budget.of') +
      galleryHits.length
    : tr('work.no_files')
  $('prev-art').disabled = !start
  $('next-art').disabled = start + 8 >= galleryHits.length
  const grid = $('gallery')
  grid.replaceChildren()
  const jobs = []
  for (const path of paths) {
    const tile = document.createElement('button'),
      pic = document.createElement('img'),
      label = document.createElement('span')
    tile.className = 'ghost'
    tile.title = path
    tile.setAttribute('aria-pressed', String(path === $('ref-path').value))
    label.textContent = path.split('/').pop()
    tile.append(label)
    tile.onclick = () => {
      $('ref-path').value = path
      for (const el of grid.children)
        el.setAttribute('aria-pressed', String(el === tile))
      refHistory()
      $('preview-title').scrollIntoView({ block: 'start' })
    }
    if (isGraphic(path)) {
      pic.alt = ''
      tile.prepend(pic)
      jobs.push(async () => {
        const query = 'references?path=' + encodeURIComponent(path)
        try {
          const { versions } = await requestApi(query)
          if (n !== galleryRevision) return
          const { image } = await requestApi(
            query + '&commit=' + versions[0].commit,
          )
          if (image && n === galleryRevision) pic.src = image
        } catch {
          pic.alt = tr('work.unavailable')
        }
      })
    }
    grid.append(tile)
  }
  async function worker() {
    while (jobs.length && n === galleryRevision) await jobs.shift()()
  }
  await Promise.all([worker(), worker()])
}
function resetUpload() {
  uploadRevision++
  proposed = null
  $('art-upload').value = ''
  $('art-proposal').hidden = true
  $('new-art').removeAttribute('src')
  $('art-error').textContent = ''
}
$('discard-art').onclick = resetUpload
$('choose-art').onclick = () => {
  const el = $('art-upload')
  el.accept = '.' + $('ref-path').value.split('.').pop()
  el.click()
}
$('art-task').onclick = async () => {
  const path = $('ref-path').value
  await $('new-task').onclick()
  $('request').value =
    tr('work.edit_the_image') +
    path +
    tr('work.using_the_current_working_version')
  $('request').focus()
}
$('art-upload').onchange = async (e) => {
  const file = e.target.files[0]
  if (!file) return
  resetUpload()
  const n = uploadRevision,
    path = $('ref-path').value
  if (file.size > 12000000) {
    $('art-error').textContent = tr('work.maximum_12_mb')
    return
  }
  try {
    const src = await new Promise((ok, fail) => {
      const reader = new FileReader()
      reader.onload = () => ok(reader.result)
      reader.onerror = fail
      reader.readAsDataURL(file)
    })
    if (n !== uploadRevision) return
    const pic = $('new-art')
    pic.src = src
    await pic.decode()
    if (n !== uploadRevision) return
    proposed = { base: artBase, path, content: src.split(',')[1] }
    $('art-info').textContent =
      file.name +
      ' · ' +
      pic.naturalWidth +
      ' × ' +
      pic.naturalHeight +
      ' · ' +
      num(file.size) +
      tr('work.bytes')
    $('art-proposal').hidden = false
  } catch {
    if (n === uploadRevision)
      $('art-error').textContent = tr('work.could_not_open_image')
  }
}
$('save-art').onclick = async () => {
  if (!proposed || sending) return
  sending = true
  $('save-art').disabled = true
  try {
    const { id } = await requestApi('art', proposed)
    resetUpload()
    choice = id
    await poll()
    switchPage('past')
    $('search').value = ''
    $('row-message').textContent =
      id + tr('work.draft_saved_click_approve_version_to')
    window.scrollTo(0, 0)
  } catch (e) {
    $('art-error').textContent = e.message
  } finally {
    sending = false
    $('save-art').disabled = false
  }
}

$('art-log').onclick = async (e) => {
  const { revision, path } = e.target.dataset
  if (!revision) return
  const n = ++reportNumber
  $('report-name').textContent =
    revision.slice(0, 8) + ' · ' + decodeURIComponent(path)
  $('report-image').hidden = true
  $('report-text').textContent = tr('work.loading')
  $('report-dialog').showModal()
  try {
    const result = await requestApi('art?commit=' + revision + '&path=' + path)
    if (n !== reportNumber) return
    $('report-text').textContent = ''
    $('report-image').src = result.image
    $('report-image').hidden = false
  } catch {
    if (n === reportNumber)
      $('report-text').textContent = tr('work.could_not_load_this_version')
  }
}

$('library-form').onsubmit = async (e) => {
  e.preventDefault()
  const button = e.currentTarget.querySelector('button')
  const query = $('library-query').value.trim()
  if (!query || button.disabled) return
  const status = $('library-status'),
    list = $('library-results')
  button.disabled = true
  list.replaceChildren()
  status.textContent = tr('work.the_librarian_is_checking_the_index')
  try {
    const data = await requestApi('search', { query })
    status.textContent =
      (data.mode === 'fts5'
        ? tr('work.text_search')
        : tr('work.qwen3_semantic_and_text_search')) +
      tr('work.files') +
      data.files +
      tr('work.updated') +
      data.changed +
      tr('work.matches') +
      data.results.length +
      (data.remaining ? tr('work.without_vectors') + data.remaining : '')
    if (data.ticket)
      status.textContent += tr('work.training_examples') + data.examples
    for (const [index, hit] of data.results.entries()) {
      const title = document.createElement('b'),
        preview = document.createElement('pre')
      title.textContent = hit.path + ' · ' + hit.line
      preview.textContent = hit.preview
      list.append(title, preview)
      if (data.ticket) {
        const controls = document.createElement('div')
        controls.className = 'buttons feedback'
        const message = document.createElement('span')
        message.setAttribute('role', 'status')
        for (const [text, label] of [
          [tr('work.helpful'), 1],
          [tr('work.not_relevant'), 0],
          [tr('work.clear_rating'), null],
        ]) {
          const vote = document.createElement('button')
          vote.type = 'button'
          vote.className = 'ghost'
          vote.textContent = text
          vote.onclick = async () => {
            const buttons = controls.querySelectorAll('button')
            buttons.forEach((b) => (b.disabled = true))
            try {
              const r = await requestApi('feedback', {
                ticket: data.ticket,
                index,
                label,
              })
              buttons.forEach((b) =>
                b.setAttribute(
                  'aria-pressed',
                  String(b === vote && label !== null),
                ),
              )
              message.textContent =
                (label === null
                  ? tr('work.rating_removed')
                  : tr('work.librarian_updated')) +
                tr('work.examples') +
                r.examples
              status.textContent = status.textContent.replace(
                /(?:Навчальних прикладів|Training examples) \d+/,
                tr('work.training_examples_alt') + r.examples,
              )
            } catch {
              message.textContent = tr('work.not_saved_search_again')
            } finally {
              buttons.forEach((b) => (b.disabled = false))
            }
          }
          controls.append(vote)
        }
        controls.append(message)
        list.append(controls)
      }
    }
  } catch (err) {
    status.textContent = err.message
  } finally {
    button.disabled = false
  }
}

const toggles = document.querySelectorAll('.notary-toggle')
window.syncNotary = (enabled) => {
  if (changingNotary || typeof enabled !== 'boolean') return
  toggles.forEach((t) => {
    t.checked = enabled
    t.disabled = false
  })
  $('library-form').hidden = !enabled
  if (!enabled) {
    $('library-status').textContent = tr(
      'work.librarian_disabled_enable_it_in_kosh',
    )
    $('library-results').replaceChildren()
  } else if (
    $('library-status').textContent.startsWith(tr('work.librarian_disabled'))
  ) {
    $('library-status').textContent = tr('work.local_search_enabled')
  }
}
if (typeof data !== 'undefined') window.syncNotary(data?.libraryEnabled)
for (const toggle of toggles)
  toggle.onchange = async () => {
    const enabled = toggle.checked
    changingNotary = true
    notaryRevision++
    toggles.forEach((t) => (t.disabled = true))
    const note = (text) =>
      document
        .querySelectorAll('.notary-response')
        .forEach((p) => (p.textContent = text))
    note(tr('work.saving'))
    try {
      const result = await requestApi('library', { enabled })
      changingNotary = false
      window.syncNotary(result.enabled)
      note(enabled ? tr('work.enabled') : tr('work.disabled'))
    } catch {
      changingNotary = false
      window.syncNotary(!enabled)
      note(tr('work.could_not_save_settings'))
    }
  }
function storageLabel(bytes) {
  const unit = Math.max(0, Math.min(4, Math.floor(Math.log2(bytes || 1) / 10)))
  return (
    num(Number((bytes / 1024 ** unit).toFixed(1))) +
    ' ' +
    [
      tr('work.b'),
      tr('work.kib'),
      tr('work.mib'),
      tr('work.gib'),
      tr('work.tib'),
    ][unit]
  )
}
async function readResources() {
  clearTimeout(resourceTimer)
  if (resourcePending || $('about').hidden) return
  resourcePending = true
  const rev = notaryRevision
  try {
    const r = await requestApi('resources')
    if (rev === notaryRevision) window.syncNotary(r.enabled)
    const host = r.rows.at(-1)
    const percent = (n) => num(Number(n.toFixed(2))) + '%'
    $('resource-summary').textContent =
      r.cores +
      tr('work.cores') +
      (host
        ? 'CPU ' +
          percent(host.cpu.now) +
          ' · RAM ' +
          storageLabel(host.ram.now) +
          tr('budget.of')
        : 'RAM ') +
      storageLabel(r.ram) +
      tr('work.free') +
      storageLabel(r.free) +
      tr('budget.of') +
      storageLabel(r.total)
    $('resource-period').textContent = r.seconds
      ? tr('work.every_3_s_averages_and_peaks') +
        Math.floor(r.seconds / 60) +
        tr('work.min') +
        (r.seconds % 60) +
        tr('work.s_including_idle_time')
      : tr('work.waiting_for_the_first_two_samples')
    $('usage-rows').replaceChildren(
      ...r.rows.map((row) => {
        const rowElement = document.createElement('tr')
        for (const cell of [
          row.name,
          row.name === tr('resources.server') ? '—' : row.count,
          ...[row.cpu.now, row.cpu.avg, row.cpu.peak].map(percent),
          ...[row.ram.now, row.ram.avg, row.ram.peak].map(storageLabel),
        ]) {
          const td = document.createElement('td')
          td.textContent = cell
          rowElement.append(td)
        }
        return rowElement
      }),
    )
    const max = Math.max(1, ...r.disk.map((d) => d[1]))
    $('disk-list').replaceChildren(
      ...r.disk
        .sort((a, b) => b[1] - a[1])
        .map(([title, size]) => {
          const line = document.createElement('div'),
            label = document.createElement('div'),
            amount = document.createElement('b'),
            bar = document.createElement('meter')
          label.textContent = title
          amount.textContent = storageLabel(size)
          bar.max = max
          bar.value = size
          bar.setAttribute('aria-label', title)
          line.append(label, bar, amount)
          return line
        }),
    )
    if (!r.disk.length)
      $('disk-list').textContent = tr('work.could_not_measure_directory_sizes')
  } catch {
    $('resource-period').textContent = tr('work.could_not_update_metrics')
  } finally {
    resourcePending = false
    if (!$('about').hidden) resourceTimer = setTimeout(readResources, 3000)
  }
}

$('language').value = document.documentElement.lang
$('language').onchange = async (event) => {
  const select = event.target
  select.disabled = true
  try {
    await requestApi('language', { language: select.value })
    location.reload()
  } catch (error) {
    select.disabled = false
    select.value = document.documentElement.lang
    $('sync').textContent = error.message
  }
}

let providerTimer,
  providerPending = false,
  providerState = ''
function forgetDeviceCode() {
  $('codex-code').textContent = ''
  $('codex-device').hidden = true
}
async function providerAction(action) {
  if (providerPending) return
  if (action === 'logout' && !confirm(tr('auth.confirmLogout'))) return
  if (
    action === 'login' &&
    providerState === 'connected' &&
    !confirm(tr('auth.confirmLogin'))
  )
    return
  providerPending = true
  clearTimeout(providerTimer)
  const controls = $('providers').querySelectorAll('button')
  controls.forEach((button) => (button.disabled = true))
  if (action !== 'status') {
    forgetDeviceCode()
    $('codex-event').textContent = tr('auth.loading')
  }
  try {
    const post = (action) => requestApi('providers', { action })
    const result = await post(action)
    const data = action === 'status' ? result : await post('status')
    providerState = data.state
    const connected = providerState === 'connected'
    const waiting = providerState === 'waiting'
    $('codex-state').textContent = tr('auth.' + providerState)
    $('codex-state').dataset.state = providerState
    $('qwen-state').textContent = tr('auth.' + data.local)
    $('codex-login').hidden = !connected && providerState !== 'signedOut'
    $('codex-login').textContent = connected
      ? tr('auth.reconnect')
      : tr('auth.login')
    $('codex-logout').hidden = !connected
    $('codex-cancel').hidden = !waiting
    if (!waiting) forgetDeviceCode()
    else if (result.code) {
      $('codex-code').textContent = result.code
      $('codex-device').hidden = false
    }
    const last = action === 'status' ? data.outcome : result.state
    $('codex-event').textContent = [
      'failed',
      'expired',
      'cancelled',
      'busy',
    ].includes(last)
      ? tr('auth.' + last)
      : ''
    if (waiting || providerState === 'busy')
      providerTimer = setTimeout(() => providerAction('status'), 2500)
  } catch {
    $('codex-event').textContent = tr('auth.failed')
    forgetDeviceCode()
  } finally {
    controls.forEach((button) => (button.disabled = false))
    providerPending = false
  }
}
for (const action of ['login', 'logout', 'cancel', 'refresh']) {
  $('codex-' + action).onclick = () =>
    providerAction(action === 'refresh' ? 'status' : action)
}
window.addEventListener('pagehide', forgetDeviceCode)

import { startCamera } from './camera.js'
import { withinLease } from './lease.js'
import { parseLines, exportLinks, merge, domains, maxFile } from './portable.js'
import otpTemplate from './otp-template.txt'
import {
  Cloud,
  Sun,
  Moon,
  ChevronsUpDown,
  BriefcaseBusiness,
  List,
  Star,
  Settings,
  LockKeyhole,
  Plus,
  Search,
  Copy,
  Camera,
  Check,
  X,
  Trash2,
  Pencil,
  Ellipsis,
} from 'lucide'
import { prepare, attach } from './logos.js'
import { profiles, save } from './storage.js'
import { entry, generate } from './core.js'
import { rowClock, followSeconds } from './row-clock.js'

const icons = {
  cloud: Cloud,
  sun: Sun,
  moon: Moon,
  switch: ChevronsUpDown,
  briefcase: BriefcaseBusiness,
  list: List,
  star: Star,
  settings: Settings,
  lock: LockKeyhole,
  plus: Plus,
  search: Search,
  copy: Copy,
  camera: Camera,
  check: Check,
  close: X,
  trash: Trash2,
  edit: Pencil,
  more: Ellipsis,
}
function icon(id, size = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const attrs = (el, dict) => {
    for (const [k, v] of Object.entries(dict)) el.setAttribute(k, v)
  }
  attrs(svg, {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    stroke: 'currentColor',
    fill: 'none',
    'stroke-width': 1.9,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': true,
  })
  for (const [tag, props] of icons[id]) {
    const child = document.createElementNS(svg.namespaceURI, tag)
    attrs(child, props)
    svg.append(child)
  }
  return svg
}
const $ = (sel) => document.querySelector(sel)
const field = $('.search input'),
  dialog = $('dialog'),
  content = $('#content'),
  spacing = $('.density')
const el = (tag, cls = '', text = '') => {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
const button = (cls, text, action) => {
  const b = el('button', cls, text)
  b.type = 'button'
  b.onclick = action
  return b
}
for (const n of document.querySelectorAll('[data-icon]')) n.replaceWith(icon(n.dataset.icon))
for (const n of document.querySelectorAll('.brand'))
  n.innerHTML =
    '<img src="/assets/phooey.svg" alt="phooey!"><img src="/assets/phooey-dark.svg" alt="phooey!">auth'
function theme(dark) {
  document.body.classList.toggle('dark', dark)
  for (const b of [$('#gateTheme'), $('#theme')]) {
    b.replaceChildren(icon(dark ? 'sun' : 'moon'))
    b.title = dark ? 'Switch to Mist' : 'Switch to Midnight'
    b.setAttribute('aria-label', b.title)
  }
}
theme(
  (localStorage.theme ?? (matchMedia('(prefers-color-scheme:dark)').matches ? 'night' : 'mist')) ===
    'night',
)
$('#gateTheme').onclick = $('#theme').onclick = () => {
  const night = !document.body.classList.contains('dark')
  theme(night)
  localStorage.theme = night ? 'night' : 'mist'
}
let compact = localStorage.spacing ? localStorage.spacing === 'Compact' : innerWidth > 820
function layout() {
  document.body.classList.toggle('compact', compact)
  spacing.title = compact ? 'Use spacious spacing' : 'Use compact spacing'
  spacing.setAttribute('aria-label', spacing.title)
  spacing.setAttribute('aria-description', compact ? 'Currently compact' : 'Currently spacious')
  const arrows = compact
    ? 'M2 6.4V2H6.4 M13.6 2H18V6.4 M18 13.6V18H13.6 M6.4 18H2V13.6'
    : 'M2.6 7H7V2.6 M13 2.6V7H17.4 M17.4 13H13V17.4 M7 17.4V13H2.6'
  spacing.innerHTML =
    '<svg width="20" height="20" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M2 2L7 7 M18 2L13 7 M18 18L13 13 M2 18L7 13 ' +
    arrows +
    '"/></svg>'
}
spacing.onclick = () => {
  compact = !compact
  layout()
  localStorage.spacing = compact ? 'Compact' : 'Spacious'
}
layout()
let session = null,
  generation = 0,
  stars = false,
  lastAction = Date.now(),
  noticeTimer,
  copySeq = 0,
  locked = false
const clock = rowClock(tick)
let activeActions
const dev = ['localhost', '127.0.0.1'].includes(location.hostname)
if (dev) $('#about').href = 'http://127.0.0.1:8795/'
let cloud
let emailLink = location.pathname === '/sign-in/link' ? location.hash.slice(1) : ''
if (emailLink) history.replaceState(null, '', '/sign-in')
const entryPath = location.pathname.replace(/\/+$/, '') || '/'
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
const initialAction =
  entryPath === '/sign-up'
    ? 'signup'
    : ['/recover', '/recovery'].includes(entryPath)
      ? 'recover'
      : entryPath === '/profiles' || (entryPath === '/' && installed)
        ? 'welcome'
        : 'signIn'
let resuming = entryPath === '/' && !emailLink && location.hash !== '#demo'
if (!resuming) sessionStorage.removeItem('pa.resume')
const active = () => session
async function accessCloud(action = 'signIn') {
  const token = generation
  try {
    if (!cloud)
      cloud = (await import('./cloud-ui.js')).cloudUI({
        el,
        icon,
        $,
        button,
        enter,
        leave,
        modal,
        transfers,
        content,
        dialog,
        active,
        render,
        notify,
      })
    if (token === generation && !session) {
      $('#local').hidden = !dev
      if (emailLink) {
        const data = emailLink
        emailLink = ''
        cloud.confirmLink(data)
        return
      }
      if (resuming) {
        resuming = false
        if (await cloud.resume(() => token === generation)) return
      }
      if (token === generation) cloud[action]()
    }
  } catch {
    $('#failure').textContent = 'Can’t start cloud access. Reload and try again.'
  }
}
function notify(text) {
  clearTimeout(noticeTimer)
  $('#notice').textContent = text
  noticeTimer = setTimeout(() => ($('#notice').textContent = ''), 3500)
}
let stopCamera
function modal(title) {
  stopCamera?.()
  stopCamera = undefined
  closeActions()
  $('#error').textContent = ''
  content.replaceChildren()
  $('dialog h2').textContent = title
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
// On a short viewport a long editor can place the live error below the fold.
// Keep keyboard focus on the current control and reveal the entire message.
const dialogError = $('#error')
new MutationObserver(() => {
  if (dialog.open && dialogError.textContent) {
    dialogError.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }
}).observe(dialogError, { childList: true })
$('#close').onclick = () => dialog.close()
dialog.onclose = () => {
  if (!dialog.open) {
    stopCamera?.()
    stopCamera = undefined
    content.replaceChildren()
  }
}
function resetRecoveryOffers() {
  for (const row of document.querySelectorAll('.recovery-offer')) {
    row.hidden = true
    row.replaceChildren()
    delete row.dataset.label
  }
}
async function gate(
  createMode = false,
  selected = '',
  local = false,
  switching = false,
  action = 'signIn',
) {
  const token = ++generation
  session?.cloud?.master.fill(0)
  session?.cloud?.signing.fill(0)
  session?.key?.fill(0)
  session = null
  resetRecoveryOffers()
  copySeq++
  clock.clear()
  closeActions()
  field.value = ''
  stars = false
  dialog.close()
  content.replaceChildren()
  $('.rows').replaceChildren()
  if ($('.first-use')) $('.bar').append($('.add'))
  for (const id of [
    '#title',
    '#status',
    '#notice',
    '#speak',
    '#failure',
    '.count',
    '#stars span',
    '#all span',
    '#caption',
    '#empty',
    '#access',
  ])
    $(id).textContent = ''
  $('#vault').hidden = true
  $('#gate').hidden = false
  $('.try').hidden = false
  try {
    $('#local').hidden = local || !dev
    if (!local) {
      await accessCloud(switching ? 'profiles' : action)
      return
    }
    const list = await profiles()
    if (token !== generation) return
    const creating = createMode || !list.length
    $('#headline').textContent = creating ? 'Create a local vault' : 'Unlock a vault'
    const form = el('form', 'fields')
    form.innerHTML =
      (creating
        ? '<label>Profile name<input name="profile" placeholder="Personal" maxlength="50" required autocomplete="off"></label>'
        : '<label>Profile<select name="profile"></select></label>') +
      '<label>Password<input type="password" name="password" autocomplete="' +
      (creating ? 'new-password' : 'current-password') +
      '" required></label>' +
      (creating
        ? '<label>Confirm password<input name="again" autocomplete="new-password" type="password" required></label><span class="muted">Use at least 15 characters.</span>'
        : '') +
      '<button class="primary">' +
      (creating ? 'Create vault' : 'Unlock') +
      '</button>'
    const profile = form.elements.profile
    if (!creating) for (const p of list) profile.add(new Option(p.name, p.id, false, p.id === selected))
    if (list.length)
      form.append(
        button('plain', creating ? 'Back to vaults' : 'Add a profile', () => gate(!creating, '', true)),
      )
    $('#access').append(
      form,
      button('link', 'Cloud sign in', () => gate()),
    )
    form.onsubmit = async (event) => {
      event.preventDefault()
      if (locked) return
      locked = true
      const submit = form.querySelector('.primary'),
        label = submit.textContent
      submit.disabled = true
      submit.textContent = 'Opening…'
      $('#failure').textContent = ''
      const name = profile.value.trim(),
        password = form.elements.password.value
      try {
        if (creating && password !== form.elements.again.value) throw Error('The passwords don’t match.')
        if (creating && list.some((p) => p.name.toLowerCase() === name.toLowerCase()))
          throw Error('Choose another profile name.')
        const vault = await import('./vault.js')
        const next = creating
          ? await vault.create(name, password)
          : await vault.open(
              list.find((p) => p.id === name),
              password,
            )
        if (token !== generation) {
          next.key.fill(0)
          return
        }
        if (creating) await save(next.profile)
        if (token === generation) enter(next)
        else next.key.fill(0)
      } catch (e) {
        if (token === generation) $('#failure').textContent = e.message
      } finally {
        locked = false
        submit.disabled = false
        submit.textContent = label
      }
    }
  } catch {
    $('#failure').textContent = 'Local storage is unavailable in this browser.'
  }
}
function enter(next) {
  const opening = $('#vault').hidden
  generation++
  session = next
  resetRecoveryOffers()
  lastAction = Date.now()
  if (next.cloud) {
    history.replaceState(null, '', '/')
    cloud.remember(next)
  }
  $('#local').hidden = true
  $('#access').replaceChildren()
  $('#gate').hidden = true
  $('#vault').hidden = false
  $('#cloudSettings').hidden = !next.cloud
  $('#title').textContent = next.cloud ? next.cloud.email.split('@')[0] : session.profile.name
  $('#status').textContent = session.demo
    ? 'Sample vault'
    : session.cloud
      ? session.pending
        ? 'Pending sync'
        : session.offline
          ? 'Offline'
          : 'Synced'
      : 'This browser'
  $('#caption').textContent = session.demo
    ? 'Sample codes · Changes disappear on lock'
    : session.disconnected
      ? 'Offline copy · Sign in again to sync'
      : session.cloud
        ? 'Encrypted · ' + session.cloud.email
        : 'Local preview · Test accounts only'
  $('.profile').title = 'Switch profile'
  render()
  if (opening) window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
}
function demo() {
  const names = ['Cloudflare', 'Figma', 'GitHub', 'GitHub', 'Google', 'Linear', 'Notion', 'Slack']
  const entries = names.map((issuer, i) => ({
    ...entry({
      issuer,
      account: i === 3 ? 'studio@work.test' : 'maya@work.test',
      seed: 'JBSWY3DPEHPK3PX' + 'PQRSTUVW'[i],
      period: i === 3 ? 60 : 30,
    }),
    favorite: i === 0 || i === 2,
  }))
  enter({ demo: true, profile: { name: 'Work', id: crypto.randomUUID() }, entries })
}
function leave(switching = false) {
  if (session?.cloud) cloud.lock(session)
  history.replaceState(null, '', '/')
  gate(false, session?.profile.id, !switching && !!session && !session.cloud && !session.demo, switching)
}
$('#demo').onclick = demo
$('#local').onclick = () => gate(false, '', true)
$('#cloudSettings').onclick = () => cloud?.security()
function verifySession() {
  if (session?.cloud) {
    if (!withinLease(session)) {
      leave()
      return
    }
    cloud.sync(session)
  }
}
setInterval(verifySession, 30000)
for (const evt of ['focus', 'online', 'pageshow']) window.addEventListener(evt, verifySession)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) verifySession()
})
$('#lock').onclick = $('#secure').onclick = () => leave()
$('.profile').onclick = () => leave(true)
window.addEventListener('pagehide', () => {
  if (session?.cloud) cloud.suspend(session)
  const previous = session
  session = null
  resetRecoveryOffers()
  generation++
  clock.clear()
  closeActions()
  copySeq++
  $('#speak').textContent = $('#notice').textContent = ''
  previous?.key?.fill(0)
  previous?.cloud?.master.fill(0)
  previous?.cloud?.signing.fill(0)
  dialog.close()
  content.replaceChildren()
  $('.rows').replaceChildren()
  $('#vault').hidden = true
  $('#access').replaceChildren()
  field.value = ''
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    sessionStorage.removeItem('pa.resume')
    gate()
  }
})
for (const event of ['pointerdown', 'keydown', 'wheel', 'click', 'submit'])
  window.addEventListener(
    event,
    (ev) => {
      if (
        session &&
        (session.cloud ? !withinLease(session) : !session.demo && Date.now() - lastAction >= 300000)
      ) {
        ev.stopImmediatePropagation()
        if (ev.cancelable && ['submit', 'click'].includes(event)) ev.preventDefault()
        leave()
        return
      }
      lastAction = Date.now()
    },
    { passive: event === 'wheel', capture: true },
  )
function tick() {
  if (!session) return
  const now = Date.now()
  if (session.cloud ? !withinLease(session) : !session.demo && now - lastAction >= 300000) {
    leave()
    return
  }
  clock.paint(now)
}
followSeconds(tick)
document.addEventListener('visibilitychange', tick)
async function copy(e, b) {
  if (session?.cloud && !withinLease(session)) {
    leave()
    return
  }
  if (!session || !session.entries.includes(e)) return
  const seq = ++copySeq
  $('#speak').textContent = ''
  $('#notice').textContent = ''
  for (const old of document.querySelectorAll('.success')) old.classList.remove('success')
  try {
    await navigator.clipboard.writeText(generate(e))
    if (seq !== copySeq || !b.isConnected) return
    b.classList.add('success')
    $('#speak').textContent = 'Copied code for ' + e.issuer + ', ' + (e.account || 'Personal account')
    setTimeout(() => {
      if (seq === copySeq) {
        b.classList.remove('success')
        $('#speak').textContent = ''
      }
    }, 1200)
  } catch {
    if (seq === copySeq) notify('Couldn’t copy. Allow clipboard access and try again.')
  }
}
// Hide only the generated subtitle for a unique issuer. A literal account
// named “Personal account” and identities hidden by filtering still count.
function accountLabels(entries) {
  const seen = new Set(),
    repeated = new Set()
  for (const entry of entries) {
    const key = entry.issuer.toLowerCase()
    if (seen.has(key)) repeated.add(key)
    seen.add(key)
  }
  return (e) => e.account || (repeated.has(e.issuer.toLowerCase()) ? 'Personal account' : '')
}
function render() {
  // The old controls may have been filtered out or removed during a copy.
  copySeq++
  $('#speak').textContent = ''
  const q = field.value.trim().toLowerCase(),
    all = session.entries
  const visible = all
    .filter((e) => (!stars || e.favorite) && (e.issuer + ' ' + e.account).toLowerCase().includes(q))
    .sort((a, b) => a.issuer.localeCompare(b.issuer) || a.account.localeCompare(b.account))
  $('#all').setAttribute('aria-pressed', !stars)
  $('#stars').setAttribute('aria-pressed', stars)
  $('#all span').textContent = all.length
  $('#stars span').textContent = all.filter((e) => e.favorite).length
  $('.bar h1').textContent = stars ? 'Favorites' : 'All codes'
  $('.count').textContent =
    q && visible.length ? visible.length + (visible.length === 1 ? ' match' : ' matches') : ''
  const firstUse = !q && !stars && !all.length
  $('.panel').classList.toggle('first-use', firstUse)
  $('#vault nav').hidden = firstUse
  const empty = $('#empty')
  empty.setAttribute('role', 'status')
  empty.hidden = !!visible.length
  const addButton = $('.add')
  empty.textContent = q
    ? 'No matches for “' + field.value.trim() + '”'
    : stars
      ? 'Choose a star in Manage accounts to add a favorite.'
      : 'No codes yet'
  if (firstUse) empty.append(addButton, button('link', 'Import accounts', importFile))
  else if (!addButton.closest('.bar')) $('.bar').append(addButton)
  if (q)
    empty.append(
      button('link', 'Clear search', () => {
        field.value = ''
        render()
        field.focus()
      }),
    )
  const list = $('.rows')
  list.replaceChildren()
  clock.clear()
  closeActions()
  const subtitle = accountLabels(all)
  visible.forEach((e) => {
    const b = button('row', '', () => copy(e, b)),
      name = el('span', 'name', e.issuer)
    if (e.favorite && !stars) {
      const star = icon('star', 14)
      star.setAttribute('fill', 'var(--gold)')
      star.setAttribute('stroke', 'var(--gold)')
      name.append(star)
    }
    const box = el('span', 'service', Array.from(e.issuer)[0].toUpperCase())
    box.dataset.issuer = e.issuer
    attach(box)
    const identity = el('span', 'identity'),
      code = el('span', 'code'),
      time = el('span', 'seconds'),
      done = el('span', 'confirm', 'Copied')
    done.prepend(icon('check', 19))
    identity.append(name)
    if (subtitle(e)) identity.append(el('span', 'email', subtitle(e)))
    const readout = el('span', 'readout')
    const cue = icon('copy', 16)
    cue.classList.add('copy-cue')
    readout.append(code, cue, done)
    b.append(box, identity, readout, time)
    b.dataset.entry = e.id
    const item = el('div', 'entry-row')
    if (e.issuer.length > 20 || e.account.length > 27 || e.digits === 8) item.classList.add('long-entry')
    const more = button('row-actions', '', () => openActions(e, more))
    more.title = 'Actions for ' + e.issuer + ', ' + (e.account || 'Personal account')
    more.setAttribute('aria-label', more.title)
    more.setAttribute('aria-expanded', 'false')
    more.setAttribute('aria-haspopup', 'menu')
    more.append(icon('more', 20))
    b.onkeydown = (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault()
        openActions(e, more)
      }
    }
    item.append(b, more)
    list.append(item)
    clock.add({ button: b, e, code, time })
  })
  tick()
}
field.oninput = render
$('#stars').onclick = () => {
  stars = true
  render()
}
$('#all').onclick = () => {
  stars = false
  render()
}
async function change(entries) {
  if (locked) throw Error('Wait for the previous change to finish.')
  const active = session
  locked = true
  try {
    if (active.cloud) {
      await cloud.edit(active, entries)
      return active === session
    }
    if (!active.demo) {
      const { seal } = await import('./vault.js')
      if (active !== session) return false
      const profile = seal(active.profile, active.key, entries)
      await save(profile)
      if (active !== session) return false
      active.profile = profile
    }
    active.entries = entries
    render()
    return true
  } finally {
    locked = false
  }
}
function add(existing, setup) {
  modal(existing ? 'Edit account' : setup ? 'Review account' : 'Add account')
  const form = el('form', 'fields')
  form.innerHTML =
    '<label>Service<input name="issuer" required maxlength="100" autocomplete="off" placeholder="GitHub"></label><label>Account<input name="account" maxlength="200" autocomplete="off" placeholder="Email or username"></label>' +
    (existing || setup
      ? ''
      : '<label>Setup key<input name="seed" type="password" autocomplete="off" required placeholder="Base32 key"></label><details class="advanced"><summary>Code settings</summary><div class="pair"><label>Digits<select name="digits"><option>6</option><option>8</option></select></label><label>Seconds<input name="period" type="number" min="15" max="120" value="30" required></label></div><label>Algorithm<select name="algorithm"><option>SHA1</option><option>SHA256</option><option>SHA512</option></select></label></details>') +
    '<button class="primary">' +
    (existing ? 'Save changes' : 'Add account') +
    '</button>'
  const sites = el('label', '', 'Approved AutoFill domains')
  const input = el('input')
  input.name = 'domains'
  input.placeholder = 'login.example.com'
  input.value = existing?.domains?.join(', ') || ''
  const hint = el(
    'small',
    'muted',
    'Separate exact hosts with commas. Approve each subdomain separately.',
  )
  hint.id = 'domain-hint'
  input.setAttribute('aria-describedby', hint.id)
  input.setAttribute('aria-label', 'Approved AutoFill domains')
  sites.append(input, hint)
  const advanced = form.querySelector('details')
  ;(advanced || form.querySelector('.primary')).before(sites)
  if (advanced) {
    const { digits, period, algorithm } = form.elements
    const summary = advanced.querySelector('summary')
    const update = () => {
      summary.textContent = 'Code settings'
      summary.append(
        el('span', '', digits.value + ' digits · ' + (period.value || '—') + 's · ' + algorithm.value),
      )
    }
    advanced.addEventListener('input', update)
    advanced.addEventListener(
      'invalid',
      () => {
        advanced.open = true
      },
      true,
    )
    update()
  }
  if (existing || setup) {
    const value = existing || setup
    form.elements.issuer.value = value.issuer
    form.elements.account.value = value.account
  }
  if (setup) {
    sites.after(
      el('p', 'muted', setup.algorithm + ' · ' + setup.digits + ' digits · ' + setup.period + 's'),
    )
  }
  if (!existing && !setup) {
    const sources = el('div', 'sources')
    const scan = button('plain', 'Scan QR code', () => {
      const preview = el('div', 'camera')
      const video = el('video')
      video.muted = true
      video.playsInline = true
      video.autoplay = true
      video.setAttribute('aria-label', 'Camera preview')
      const status = el('p', 'muted', 'Waiting for camera access…')
      status.setAttribute('role', 'status')
      const back = (message = '') => {
        stopCamera?.()
        stopCamera = undefined
        preview.remove()
        sources.hidden = form.hidden = false
        $('#error').textContent = message
        scan.focus()
      }
      const cancel = button('plain', 'Cancel scan', () => back())
      preview.append(
        video,
        status,
        el('small', 'muted', 'Images stay on this device. Review the account before saving.'),
        cancel,
      )
      sources.hidden = form.hidden = true
      content.append(preview)
      $('#error').textContent = ''
      cancel.focus()
      stopCamera = startCamera(video, status, (result) => add(undefined, result), back)
    })
    scan.prepend(icon('camera'))
    sources.append(scan, button('link', 'Import file, QR image or links', importFile))
    content.append(sources, form)
    scan.focus()
  } else {
    content.append(form)
    if (setup) content.append(button('link', 'Choose another setup', () => add()))
    form.elements.issuer.focus()
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    try {
      if (existing && !session.entries.includes(existing))
        throw Error('This account changed. Reopen it to edit the latest version.')
      const next = entry({ ...(existing || setup), ...Object.fromEntries(new FormData(form)) })
      next.domains = domains(form.elements.domains.value)
      const entries = existing
        ? session.entries.map((e) => (e === existing ? { ...next, id: e.id, favorite: e.favorite } : e))
        : [...session.entries, next]
      if (
        !existing &&
        session.entries.some(
          (e) => e.seed === next.seed && e.issuer === next.issuer && e.account === next.account,
        )
      )
        throw Error('Already in this vault.')
      if ((await change(entries)) && dialog.open && content.contains(form)) {
        dialog.close()
        stars = false
        field.value = ''
        render()
        // A new entry may sort below the fold. Bring its current code into
        // view immediately so the person can finish enrollment.
        const saved = document.querySelector('[data-entry="' + (existing?.id ?? next.id) + '"]')
        saved?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        saved?.focus({ preventScroll: true })
      }
    } catch (e) {
      $('#error').textContent = e.message
    }
  }
}
$('.add').onclick = () => add()
function closeActions(restore = false) {
  if (!activeActions) return
  const { trigger, menu } = activeActions
  activeActions = undefined
  if (restore && trigger.isConnected) trigger.focus({ preventScroll: true })
  trigger.setAttribute('aria-expanded', 'false')
  menu.remove()
}
function openActions(e, trigger) {
  if (activeActions?.trigger === trigger) return closeActions(true)
  closeActions()
  if (!session?.entries.includes(e)) return
  const menu = el('div', 'quick-actions')
  menu.setAttribute('role', 'menu')
  menu.setAttribute('aria-label', trigger.title)
  const items = accountActions(e, false).map(([symbol, label, action]) => {
    const item = button('quick-action', '', () => {
      closeActions()
      // The row remains visible when a dialog takes focus. This gives native
      // dialog restoration a reliable target even with the pointer elsewhere.
      trigger.previousElementSibling?.focus({ preventScroll: true })
      action()
    })
    item.setAttribute('role', 'menuitem')
    item.tabIndex = -1
    const svg = icon(symbol, 18)
    if (symbol === 'star' && e.favorite) svg.setAttribute('fill', 'currentColor')
    item.append(svg, document.createTextNode(label))
    menu.append(item)
    return item
  })
  menu.onkeydown = (event) => {
    const i = items.indexOf(document.activeElement)
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault()
      closeActions(true)
      return
    }
    const next = {
      ArrowDown: (i + 1) % items.length,
      ArrowUp: (i + items.length - 1) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key]
    if (typeof next === 'number') {
      event.preventDefault()
      items[next].focus()
    }
  }
  trigger.setAttribute('aria-expanded', 'true')
  document.body.append(menu)
  const rect = trigger.getBoundingClientRect()
  const h = menu.offsetHeight
  menu.style.left = Math.max(8, Math.min(innerWidth - 8, rect.right) - menu.offsetWidth) + 'px'
  const top = rect.bottom + h + 8 <= innerHeight ? rect.bottom : rect.top - h
  menu.style.top = Math.min(innerHeight - h - 8, Math.max(8, top)) + 'px'
  activeActions = { trigger, menu }
  items[0].focus({ preventScroll: true })
}
for (const type of ['pointerdown', 'focusin'])
  document.addEventListener(type, (event) => {
    if (
      activeActions &&
      !activeActions.menu.contains(event.target) &&
      !activeActions.trigger.contains(event.target)
    )
      closeActions()
  })
window.addEventListener('resize', () => closeActions())
window.addEventListener('scroll', () => closeActions(), { passive: true })
function accountActions(e, managed) {
  const owner = session
  const owns = () => session === owner && owner.entries.includes(e)
  const commit = async (list, removing = false) => {
    if (!owns()) return
    const modalOpen = dialog.open
    const first = content.firstChild
    try {
      if (!(await change(list)) || session !== owner || session.blocked) return
      if (modalOpen && (!dialog.open || content.firstChild !== first)) return
      if (managed) return manage()
      if (removing) dialog.close()
      const target = document.querySelector('[data-entry="' + e.id + '"]')
      if (!dialog.open) (target || field).focus({ preventScroll: true })
      $('#speak').textContent = removing
        ? 'Account removed.'
        : e.favorite
          ? 'Removed from favorites.'
          : 'Added to favorites.'
    } catch (error) {
      if (session !== owner) return
      if (dialog.open) $('#error').textContent = error.message
      else notify(error.message)
    }
  }
  return [
    [
      'star',
      e.favorite ? 'Unfavorite' : 'Favorite',
      () =>
        owns() &&
        commit(
          owner.entries.map((x) =>
            x === e ? { ...e, favorite: !e.favorite, modifiedAt: Date.now() } : x,
          ),
        ),
    ],
    ['edit', 'Edit', () => owns() && add(e)],
    [
      'trash',
      'Remove',
      () => {
        if (!owns()) return
        modal('Remove account?')
        const cancel = button('plain', 'Cancel', () => (managed ? manage() : dialog.close()))
        content.append(
          el(
            'p',
            '',
            'Back up ' +
              e.issuer +
              ' (' +
              (e.account || 'Personal account') +
              ') first. Removing it could lock you out of the service.',
          ),
          button('primary', 'Remove account', () =>
            commit(
              owner.entries.filter((x) => x !== e),
              true,
            ),
          ),
          cancel,
        )
        cancel.focus()
      },
    ],
  ]
}
function manage() {
  modal('Manage accounts')
  if (session.cloud) content.append(button('plain', 'Account and security', cloud.security))
  content.append(button('link', 'Import and export', transfers))
  if (!session.entries.length) content.append(button('plain', 'Add account', () => add()))
  const subtitle = accountLabels(session.entries)
  for (const e of session.entries) {
    const row = el('div', 'manage'),
      name = el('span', '', e.issuer)
    if (subtitle(e)) name.append(el('small', '', subtitle(e)))
    row.append(name)
    for (const [symbol, label, action] of accountActions(e, true)) {
      const b = button('round ' + symbol, '', action),
        svg = icon(symbol, 19)
      if (symbol === 'star' && e.favorite) svg.setAttribute('fill', 'currentColor')
      b.title = label + ' ' + e.issuer + ' ' + e.account
      b.setAttribute('aria-label', b.title)
      b.append(svg)
      row.append(b)
    }
    content.append(row)
  }
}
$('#manage').onclick = $('#settings').onclick = manage
if (entryPath === '/' && location.hash === '#demo') demo()
else gate(false, '', false, false, initialAction)
requestAnimationFrame(() => setTimeout(prepare, 50))

function download(text, filename) {
  const link = el('a')
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
function exportScope(s) {
  const n = s.entries.length
  const description =
    n === 0
      ? 'This profile is empty.'
      : n === 1
        ? 'Includes the one account in this profile.'
        : 'Includes all ' + n + ' accounts in this profile, even those hidden by search or filters.'
  return description + ' Export other profiles separately.'
}
function transfers() {
  const thisSession = session
  modal('Import and export')
  content.append(
    button('plain', 'Import file, QR image or links', importFile),
    el(
      'p',
      'muted',
      exportScope(thisSession) +
        ' A backup saves a copy. A recovery code restores access to the current cloud vault.',
    ),
  )
  const menu = el('div', 'fields')
  menu.append(
    button('primary', 'Save encrypted backup', () => {
      modal('Encrypted backup')
      const form = el('form', 'fields')
      form.innerHTML =
        '<label>Backup password<input name="password" type="password" autocomplete="new-password" required minlength="12"></label><label>Confirm password<input name="again" type="password" autocomplete="new-password" required></label><button class="primary">Download backup</button>'
      if (thisSession.cloud)
        for (const input of form.querySelectorAll('input')) input.autocomplete = 'current-password'
      content.append(
        el('p', 'muted', exportScope(thisSession)),
        el(
          'p',
          'muted',
          session.cloud
            ? 'Enter your current vault password twice. This file will still use that password if you change it later.'
            : 'Choose a separate backup password of at least 12 characters. This won’t change how you open the original vault.',
        ),
        form,
      )
      form.onsubmit = async (ev) => {
        ev.preventDefault()
        const submit = form.querySelector('button')
        if (submit.disabled || !dialog.open || session !== thisSession) return
        submit.disabled = true
        submit.textContent = 'Preparing backup…'
        $('#error').textContent = ''
        try {
          const password = form.elements.password.value
          if (password !== form.elements.again.value) throw Error('Passwords don’t match.')
          if (thisSession.cloud) await cloud.checkPassword(thisSession, password)
          const { pack } = cloud?.backup ?? (await import('./backup.js'))
          if (
            session !== thisSession ||
            !dialog.open ||
            !form.isConnected ||
            (thisSession.cloud && !withinLease(thisSession))
          )
            return
          const file = await pack(
            session.entries,
            session.cloud?.p.vault ?? session.profile.id,
            password,
          )
          if (
            session !== thisSession ||
            !dialog.open ||
            !form.isConnected ||
            (thisSession.cloud && !withinLease(thisSession))
          )
            return
          download(file, 'phooey-encrypted.json')
          dialog.close()
        } catch (e) {
          if (dialog.open && form.isConnected && session === thisSession)
            $('#error').textContent = e.message
        } finally {
          submit.disabled = false
          submit.textContent = 'Download backup'
        }
      }
    }),
    button('link', 'Transfer as plain text', () => {
      modal('Export all setup keys?')
      content.append(
        el(
          'p',
          '',
          exportScope(thisSession) +
            ' Anyone with this file can generate all the codes in this profile. Favorites and website permissions are omitted.',
        ),
        button('primary', 'I understand, download keys', () => {
          if (session !== thisSession || !dialog.open) return
          if (thisSession.cloud && !withinLease(thisSession)) return leave()
          download(exportLinks(session.entries), 'phooey-setup-keys.txt')
          dialog.close()
        }),
        button('link', 'Cancel', () => dialog.close()),
      )
    }),
  )
  content.append(menu)
}
function reviewImport(current, incoming, single = false) {
  const before = current.entries
  const next = merge(before, incoming)
  const additions = next.slice(before.length)
  const count = additions.length
  if (single && count === 1) return add(undefined, incoming[0])
  const skipped = incoming.length - count
  const destination = current.cloud?.email ?? current.profile.name
  const summary = count + (count === 1 ? ' account' : ' accounts')
  modal('Review import')
  dialog.scrollTop = 0
  const details = el(
    'p',
    'muted',
    !incoming.length ? 'This backup is empty.' : count ? 'Adding to ' : 'All accounts are already in ',
  )
  if (incoming.length) details.append(el('strong', '', destination))
  if (skipped && count) details.append(' · ' + skipped + ' already here')
  content.append(details)
  if (!count) {
    content.append(el('p', 'muted', 'Added 0 accounts'))
    content.append(button('plain', 'Done', () => dialog.close()))
    return
  }
  const rows = el('ul', 'import-review')
  rows.tabIndex = 0
  rows.setAttribute('aria-label', 'Accounts to add')
  for (const e of additions) {
    const row = el('li')
    const name = el('strong', '', e.issuer)
    if (e.favorite) name.append(icon('star', 14), el('span', 'sr', 'Favorite'))
    row.append(name, el('span', '', e.account || 'Personal account'))
    if (e.algorithm !== 'SHA1' || e.digits !== 6 || e.period !== 30)
      row.append(el('small', '', e.algorithm + ' · ' + e.digits + ' digits · ' + e.period + 's'))
    if (e.domains.length) row.append(el('small', '', 'AutoFill · ' + e.domains.join(', ')))
    rows.append(row)
  }
  content.append(rows)
  if (additions.some((e) => e.domains.length))
    content.append(
      el('p', 'muted', 'Check the AutoFill domains above. They’ll be saved with these accounts.'),
    )
  const actions = el('div', 'pair transfer-actions')
  const cancel = button('plain', 'Cancel', () => dialog.close())
  const submit = button('primary', 'Add ' + summary, async () => {
    const live = () => current === session && dialog.open && submit.isConnected
    if (!live() || submit.disabled) return
    if (current.entries !== before) {
      $('#error').textContent = 'This vault changed. Import again to review the latest accounts.'
      return
    }
    if (current.cloud && !withinLease(current)) return leave()
    submit.disabled = cancel.disabled = true
    try {
      if ((await change(next)) && live()) {
        stars = false
        field.value = ''
        render()
        dialog.close()
        notify('Added ' + summary)
      }
    } catch (error) {
      if (live()) $('#error').textContent = error.message
    } finally {
      cancel.disabled = submit.disabled = false
    }
  })
  actions.append(cancel, submit)
  content.append(actions)
  rows.focus()
}
function importFile() {
  modal('Import accounts')
  const form = el('form', 'fields'),
    current = session
  form.innerHTML =
    '<label>OTP file, backup or QR image<input type="file" accept=".otp,.otpauth,.txt,.json,text/plain,image/png,image/jpeg" name="file"></label><label>Or paste setup links or a Phooey backup<textarea autocapitalize="off" autocorrect="off" rows="4" spellcheck="false" name="links" autocomplete="off"></textarea></label><button class="primary">Review import</button>'
  content.append(
    el(
      'p',
      'muted',
      'From another authenticator, use a plain text file (.otp or .txt) with one TOTP link per line. Review all accounts, including any marked as deleted.',
    ),
    form,
    button('link', 'Download OTP template', () => download(otpTemplate, 'otp-template.txt')),
    el(
      'p',
      'muted',
      'Replace the sample service, account and setup key. Keep the completed file private.',
    ),
  )
  form.onsubmit = async (ev) => {
    ev.preventDefault()
    const submit = form.querySelector('.primary')
    const live = () => session === current && dialog.open && form.isConnected
    if (!live() || submit.disabled) return
    const f = form.elements.file.files[0]
    submit.disabled = true
    submit.textContent = 'Reading…'
    form.elements.file.disabled = form.elements.links.disabled = true
    $('#error').textContent = ''
    try {
      if (f?.size > maxFile) throw Error('File too large. The limit is 2.5 MB.')
      let text = form.elements.links.value
      if (f && text.trim()) throw Error('Choose a file or paste text, one at a time.')
      if (f?.type.startsWith('image/') || /\.(png|jpe?g)$/i.test(f?.name || '')) {
        const readSetupImage = cloud?.readSetupImage ?? (await import('./setup-image.js')).readSetupImage
        if (!live()) return
        const setup = await readSetupImage(f)
        if (live()) add(undefined, setup)
        return
      }
      if (f) {
        const bytes = new Uint8Array(await f.arrayBuffer())
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch {
          throw Error('Choose a UTF-8 text file or an encrypted backup.')
        } finally {
          bytes.fill(0)
        }
      }
      if (!live()) return
      if (new TextEncoder().encode(text).length > maxFile)
        throw Error('File too large. The limit is 2.5 MB.')
      if (text.trimStart().startsWith('{')) {
        let data
        try {
          data = JSON.parse(text.trim())
        } catch {}
        if (data?.format !== 'phooey-encrypted' || data.version !== 2)
          throw Error('Choose a Phooey v2 encrypted backup or a file of TOTP setup links.')
        return openImport(current, text.trim())
      }
      const entries = parseLines(text)
      reviewImport(current, entries, !f && entries.length === 1)
    } catch (e) {
      if (live()) $('#error').textContent = e.message
    } finally {
      if (live()) {
        submit.disabled = false
        submit.textContent = 'Review import'
        form.elements.file.disabled = form.elements.links.disabled = false
      }
    }
  }
}

function openImport(current, text) {
  modal('Open backup')
  const form = el('form', 'fields')
  form.innerHTML =
    '<label>Backup password<input name="password" type="password" autocomplete="off" required></label><button class="primary">Review accounts</button>'
  content.append(
    el(
      'p',
      'muted',
      'Use the password from when this copy was saved. Your recovery code opens the current cloud vault.',
    ),
    form,
  )
  form.elements.password.focus()
  form.onsubmit = async (event) => {
    event.preventDefault()
    const live = () => session === current && dialog.open && form.isConnected
    const submit = form.querySelector('button')
    if (!live() || submit.disabled) return
    submit.disabled = true
    submit.textContent = 'Opening…'
    $('#error').textContent = ''
    const pass = form.elements.password.value
    form.elements.password.value = ''
    try {
      const { unpack } = cloud?.backup ?? (await import('./backup.js'))
      if (!live()) return
      const incoming = await unpack(text, pass)
      if (live()) reviewImport(current, incoming)
    } catch (error) {
      if (live()) {
        $('#error').textContent = error.message
        form.elements.password.focus()
      }
    } finally {
      submit.disabled = false
      submit.textContent = 'Review accounts'
    }
  }
}

import { liveTab } from './live-tab.js'
if (window === window.top) {
  Object.defineProperty(window, '__phooeyLiveV1', {
    value: liveTab({
      current() {
        if (
          session &&
          (session.cloud ? !withinLease(session) : !session.demo && Date.now() - lastAction >= 300000)
        )
          leave()
        return session
      },
      generate,
      lock: () => leave(),
      refresh: (s) => {
        if (s.cloud && !s.disconnected) void cloud.sync(s, true)
      },
    }),
  })
}

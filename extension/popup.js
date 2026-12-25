import { markDocument, checkDocument, insertCode } from './fill.js'
import { prepare, attach } from '../src/logos.js'
const api = globalThis.browser ?? chrome
const origin = APP_ORIGIN
const $ = (s) => document.querySelector(s)
const filter = $('input[type=search]')
let source,
  entries,
  site = {},
  gen = 0,
  observed = 0,
  pending,
  closed = false
const buttons = new WeakMap(),
  visibleRows = new Set()
const observer = new IntersectionObserver((changes) => {
  for (const { target, isIntersecting } of changes) {
    if (isIntersecting && target.isConnected) visibleRows.add(target)
    else visibleRows.delete(target)
  }
  void paint()
})
const host = async () => {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true })
  try {
    const url = new URL(tab.url)
    if (url.protocol === 'https:')
      return { id: tab.id, windowId: tab.windowId, host: url.hostname, origin: url.origin, url: tab.url }
  } catch {}
  return { host: '' }
}
async function inspectSite() {
  const tab = await host()
  if (!tab.host) return tab
  try {
    const token = crypto.randomUUID()
    const target = { tabId: tab.id, frameIds: [0] }
    const [r] = await api.scripting.executeScript({
      target,
      func: markDocument,
      args: [tab.origin, token, tab.url],
    })
    if (!r?.result || r.frameId !== 0) throw Error()
    const pinned =
      r.documentId && !globalThis.browser ? { tabId: tab.id, documentIds: [r.documentId] } : target
    return { ...tab, token, pinned, documentId: r.documentId }
  } catch {
    return tab
  }
}
function showSite(tab) {
  site = tab
}
function describeSite() {
  if (site.changed) return 'Page changed. Refresh to check this site or copy a code.'
  if (!site.host) return 'Copy only. Open an HTTPS page to use Fill.'
  if (site.failed) return 'Copy only · ' + site.host
  if (!site.pinned) return site.host + ' · Fill unavailable. Copy a code instead.'
  if (!entries.length) return site.host
  if (entries.some((e) => e.domains.includes(site.host)))
    return 'Approved for ' + site.host + ' · Fill where shown'
  return 'No codes approved for ' + site.host + '. Select a code to copy.'
}
// In older browsers a history update may only be reported to the popup.
// Once the tab moves, require an explicit refresh before displaying Fill again.
api.tabs.onUpdated.addListener((id, change) => {
  if (!site.pinned || id !== site.id || (change.url === undefined && change.status !== 'loading')) return
  site = { changed: true }
  setError('')
  const inList = $('#rows').contains(document.activeElement)
  if (entries) render()
  if (inList) $('#refresh').focus()
})
function setError(s) {
  $('#error').textContent = s
}
function element(tag, cls, text) {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}
let filling = false
async function fill(e) {
  if (filling) return
  filling = true
  const pin = site,
    epoch = gen
  async function focused() {
    const [tab, win] = await Promise.all([host(), api.windows.getCurrent()])
    return (
      epoch === gen &&
      site === pin &&
      document.hasFocus() &&
      win.focused &&
      win.id === pin.windowId &&
      tab.windowId === pin.windowId &&
      tab.id === pin.id &&
      tab.url === pin.url &&
      tab.origin === pin.origin &&
      live()
    )
  }
  try {
    if (
      !pin.pinned ||
      !e.domains.includes(pin.host) ||
      !entries?.includes(e) ||
      !live() ||
      !(await focused())
    )
      throw Error()
    const [checked] = await api.scripting.executeScript({
      target: pin.pinned,
      func: checkDocument,
      args: [pin.origin, pin.token],
    })
    if (
      !checked?.result ||
      checked.frameId !== 0 ||
      (pin.documentId && checked.documentId !== pin.documentId) ||
      !live() ||
      !(await focused())
    )
      throw Error()
    const digits = await fresh(e)
    if (!digits || !(await focused())) throw Error()
    const [complete] = await api.scripting.executeScript({
      target: pin.pinned,
      func: insertCode,
      args: [pin.origin, pin.token, digits],
    })
    if (!complete?.result || complete.frameId !== 0) throw Error()
    window.close()
  } catch {
    if (epoch === gen && site === pin) {
      site = { ...pin, pinned: null, failed: true }
      setError('The page changed or there’s no single code field. Copy a code or refresh to try again.')
      if (entries) render()
      $('#refresh').focus()
    }
  } finally {
    filling = false
  }
}
let copied,
  copyTimer,
  copySequence = 0
function resetCopy() {
  copySequence++
  clearTimeout(copyTimer)
  copied?.classList.remove('success')
  copied = null
  $('#feedback').textContent = ''
}
async function copyRow(b, e) {
  resetCopy()
  const sequence = copySequence
  const active = () => sequence === copySequence && b.isConnected && entries?.includes(e)
  try {
    if (!active()) return
    const digits = await fresh(e)
    if (!active() || !digits) return
    await navigator.clipboard.writeText(digits)
    if (!active()) return
    copied = b
    b.classList.add('success')
    $('#feedback').textContent = 'Copied code for ' + e.issuer + ', ' + (e.account || 'Personal account')
    setError('')
    copyTimer = setTimeout(resetCopy, 1200)
  } catch {
    if (active()) setError('Copy failed. Allow clipboard access and try again.')
  }
}
function render() {
  resetCopy()
  observer.disconnect()
  visibleRows.clear()
  const list = $('#rows')
  list.replaceChildren()
  const visible = entries.filter((e) =>
    (e.issuer + ' ' + e.account).toLowerCase().includes(filter.value.toLowerCase()),
  )
  const description = describeSite()
  if ($('#site').textContent !== description) $('#site').textContent = description
  $('#results').textContent = filter.value
    ? visible.length + (visible.length === 1 ? ' match' : ' matches')
    : ''
  const destination = entries.length ? 'Go to web app' : 'Add accounts in web app'
  if ($('#manage').textContent !== destination) webLink($('#manage'), destination, true)
  filter.disabled = !entries.length
  if (!entries.length) list.append(element('p', '', 'No codes yet.'))
  else if (!visible.length) {
    const clear = element('button', 'link', 'Clear search')
    clear.onclick = () => {
      filter.value = ''
      render()
      filter.focus()
    }
    list.append(element('p', '', 'No matches for “' + filter.value + '”'), clear)
  }
  const approved = (e) => Boolean(site.pinned && e.domains.includes(site.host))
  const anyApproved = site.pinned && entries.some(approved)
  for (const match of [true, false]) {
    const group = visible.filter((e) => approved(e) === match)
    if (!group.length) continue
    if (!match && anyApproved) list.append(element('p', 'other', 'Other codes · Copy only'))
    for (const e of group) {
      const a = element('article', '', ''),
        b = element('button', 'row', ''),
        code = element('span', 'code', ''),
        seconds = element('span', 'seconds', '')
      const name = element('span', 'name', e.issuer + (e.favorite ? ' ★' : ''))
      const initial = element('span', 'initial service', Array.from(e.issuer)[0]?.toUpperCase() || '?')
      initial.dataset.issuer = e.issuer
      attach(initial)
      initial.setAttribute('aria-hidden', 'true')
      b.setAttribute('aria-label', 'Copy code for ' + e.issuer + (e.account ? ', ' + e.account : ''))
      b.title = 'Copy code'
      const cue = element('span', 'copy-cue', '')
      cue.innerHTML =
        '<svg width="15" height="15" aria-hidden="true" viewBox="0 0 24 24" stroke-width="1.8" stroke="currentColor" fill="none" stroke-linecap="round"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1"/></svg>'
      b.append(
        initial,
        name,
        element('span', 'email', e.account || 'Personal account'),
        code,
        cue,
        element('span', 'confirm', '✓ Copied'),
        seconds,
      )
      b.onclick = () => copyRow(b, e)
      buttons.set(b, { b, e, code, seconds })
      observer.observe(b)
      b.onfocus = () => {
        visibleRows.add(b)
        void paint()
      }
      a.append(b)
      if (match && site.pinned) {
        const go = element('button', 'primary', 'Fill')
        go.setAttribute(
          'aria-label',
          'Fill ' + e.issuer + (e.account ? ', ' + e.account : '') + ' on ' + site.host,
        )
        go.onclick = () => fill(e)
        a.append(go)
      }
      list.append(a)
    }
  }
}
// The destination never talks to the web app. The extension reads one app
// tab and checks the active site's hostname locally, without forwarding it.
function fromApp(expected, request) {
  if (window !== top || location.origin !== expected || typeof window.__phooeyLiveV1 !== 'function')
    return null
  return window.__phooeyLiveV1(request)
}
const validUrl = (url) => {
  try {
    return new URL(url).origin === origin
  } catch {
    return false
  }
}
async function appTabs() {
  const [active] = await api.tabs.query({ active: true, currentWindow: true })
  const tabs = await api.tabs.query({ currentWindow: true, url: origin.replace(/:\d+$/, '') + '/*' })
  return tabs.filter(
    (t) =>
      validUrl(t.url) && t.incognito === active?.incognito && t.cookieStoreId === active?.cookieStoreId,
  )
}
async function ask(tab, op, more = {}) {
  let timer
  try {
    const [response] = await Promise.race([
      api.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        world: 'MAIN',
        func: fromApp,
        args: [origin, { op, session: tab.session || '', revision: tab.revision || '', ...more }],
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error()), 1800)
      }),
    ])
    if (response?.frameId !== 0 || !response.result) throw Error()
    return response.result
  } finally {
    clearTimeout(timer)
  }
}
function webLink(button, label, existing) {
  button.textContent = label
  button.insertAdjacentHTML(
    'beforeend',
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6m0-6L9 15M10 5H5v14h14v-5"/></svg>',
  )
  button.setAttribute(
    'aria-description',
    existing
      ? 'Switch to the Phooey Auth tab in this window.'
      : 'Open Phooey Auth in this window, in a new tab if needed.',
  )
}
let requireChoice = false
function clear() {
  gen++
  source = entries = null
  visibleRows.clear()
  observer.disconnect()
  resetCopy()
  filter.value = ''
  $('#rows').replaceChildren()
  $('#choices').replaceChildren()
  $('#open').className = 'primary'
  $('#retry').textContent = 'Try again'
  $('#site').textContent = $('#results').textContent = ''
  $('#choose').removeAttribute('aria-label')
  $('#choose').removeAttribute('title')
  $('#announcement').setAttribute('role', 'status')
  $('#choose').textContent = $('#stamp').textContent = ''
  $('#codes').hidden = $('#lock').hidden = true
  $('#access').hidden = false
  $('#open').hidden = $('#retry').hidden = true
  setError('')
}
function promptApp(title, guide, tab, alert = false) {
  clear()
  if (alert) $('#announcement').setAttribute('role', 'alert')
  $('#title').textContent = title
  $('#guide').textContent = guide
  $('#open').hidden = $('#retry').hidden = false
  webLink($('#open'), tab ? 'Go to web app' : 'Open web app', Boolean(tab))
  $('#open').onclick = () => go(tab)
}
async function go(tab) {
  try {
    const tabs = await appTabs()
    const target = tab ? tabs.find((t) => t.id === tab.id) : tabs[0]
    if (target) await api.tabs.update(target.id, { active: true })
    else await api.tabs.create({ url: origin + '/' })
    window.close()
  } catch {
    setError('Open Phooey Auth in this window and try again.')
  }
}
function lost() {
  requireChoice = true
  promptApp(
    'Reconnect your vault',
    'The web app closed, locked or switched profiles. Reopen your vault in this window.',
  )
}
function live() {
  const now = Date.now()
  if (!source || !entries || closed || now < observed || (source.until && now >= source.until))
    return false
  observed = now
  return true
}
function label(info) {
  $('#choose').textContent = info.label
  $('#choose').title = 'Choose web app tab, ' + info.label
  $('#choose').setAttribute('aria-label', $('#choose').title)
  $('#stamp').textContent = info.status
}
async function connect(choose = false) {
  clear()
  const token = gen
  $('#title').textContent = 'Finding your vault…'
  $('#guide').textContent = ''
  try {
    const tabs = await appTabs()
    const found = await Promise.all(
      tabs.map(async (t) => {
        try {
          const info = await ask(t, 'status')
          if (info.state === 'open') return { id: t.id, position: t.index, ...info }
        } catch {}
      }),
    )
    if (token !== gen || closed) return
    const options = found.filter(Boolean)
    if (!options.length)
      return promptApp(
        tabs.length ? 'Unlock your web vault' : 'Open your web vault',
        tabs.length
          ? 'Unlock Phooey Auth in this window, then reopen the extension.'
          : 'Keep Phooey Auth open and unlocked in a tab in this window.',
        tabs[0],
      )
    if (options.length === 1 && !choose && !requireChoice) return await select(options[0])
    promptApp('Choose a vault', 'Use one unlocked Phooey Auth tab at a time.', options[0])
    $('#retry').hidden = true
    $('#open').className = 'link'
    for (const [index, option] of options.entries()) {
      const b = element('button', 'plain', option.label)
      const duplicate = options.some(
        (o) => o !== option && o.label === option.label && o.status === option.status,
      )
      const status = option.status + (duplicate ? ' · Tab ' + ((option.position ?? index) + 1) : '')
      b.append(element('small', 'muted', status))
      b.setAttribute('aria-label', 'Use ' + option.label + ', ' + status)
      b.onclick = () => select(option)
      $('#choices').append(b)
    }
  } catch {
    if (token === gen) lost()
  }
}
let logosStarted = false
async function select(option) {
  clear()
  const token = gen
  try {
    const list = await ask(option, 'list')
    if (token !== gen || closed) return
    if (list.state !== 'open' || list.session !== option.session || !Array.isArray(list.rows))
      throw Error()
    source = { id: option.id, session: list.session, revision: list.revision, until: list.until }
    requireChoice = false
    entries = list.rows
    if (!logosStarted) {
      logosStarted = true
      prepare()
    }
    observed = Date.now()
    if (!live()) throw Error()
    label(list)
    $('#access').hidden = true
    $('#codes').hidden = $('#lock').hidden = false
    render()
  } catch {
    if (token === gen) lost()
  }
}
async function read(indices, token) {
  const tab = source
  try {
    if (!live()) throw Error()
    const info = await ask(tab, 'codes', { indices })
    if (token !== gen) return
    if (info.state === 'changed') {
      const current = await ask(tab, 'status')
      if (token !== gen) return
      if (current.session !== tab.session) throw Error()
      await select(tab)
      return
    }
    if (
      !live() ||
      info.session !== tab.session ||
      info.revision !== tab.revision ||
      info.codes.length !== indices.length ||
      info.codes.some((x) => !/^\d{6,8}$/.test(x.digits))
    )
      throw Error()
    label(info)
    return info.codes
  } catch {
    if (token === gen) lost()
  }
}
async function fresh(e) {
  const token = gen
  if (!entries?.includes(e)) return
  for (let i = 0; i < 2; i++) {
    const values = await read([e.index], token)
    if (!values || token !== gen) return
    if (values[0].end > Date.now()) return values[0].digits
  }
  if (token === gen) setError('Check the clock and try again.')
}
async function paint() {
  if (!entries || closed) return
  if (!live()) return lost()
  if (pending === gen) return
  const token = gen
  pending = token
  try {
    const rows = [...visibleRows]
      .filter((b) => b.isConnected)
      .slice(0, 64)
      .map((b) => buttons.get(b))
    const codes = await read(
      rows.map((r) => r.e.index),
      token,
    )
    if (!codes || token !== gen) return
    rows.forEach(({ b, code, seconds }, i) => {
      const { digits, end } = codes[i]
      const n = Math.ceil(digits.length / 2),
        left = Math.ceil((end - Date.now()) / 1000)
      code.textContent = left > 0 ? digits.slice(0, n) + ' ' + digits.slice(n) : '—'
      seconds.textContent = left > 0 ? left + 's' : ''
      b.setAttribute(
        'aria-description',
        left > 0 ? digits.split('').join(' ') + ', ' + left + ' seconds remaining' : 'Updating code',
      )
    })
  } finally {
    if (pending === token) pending = undefined
  }
}
async function refresh() {
  const token = gen
  try {
    const next = await inspectSite()
    if (token !== gen) return
    showSite(next)
    if (!entries) return connect()
    const info = await ask(source, 'refresh')
    if (token !== gen) return
    if (info.session !== source.session) throw Error()
    setError('')
    render()
    await paint()
  } catch {
    if (token === gen) lost()
  }
}
$('#refresh').onclick = $('#retry').onclick = refresh
$('#manage').onclick = () => go(source)
$('#choose').onclick = () => connect(true)
$('#lock').onclick = async () => {
  const tab = source
  clear()
  const token = gen
  $('#title').textContent = 'Locking…'
  try {
    const result = await ask(tab, 'lock')
    if (result.state !== 'locked') throw Error()
    if (token === gen)
      promptApp('Web vault locked', 'Unlock the vault in its tab, then reopen the extension.', tab)
  } catch {
    if (token === gen) {
      promptApp('Lock unconfirmed', 'Lock your vault in the web app in this window.', tab, true)
      $('#retry').textContent = 'Check connection'
    }
  }
}
filter.oninput = () => {
  if (entries) render()
}
api.tabs.onRemoved.addListener((id) => {
  if (source?.id === id) lost()
})
api.tabs.onUpdated.addListener((id, change) => {
  if (source?.id === id && (change.status === 'loading' || (change.url && !validUrl(change.url)))) lost()
})
async function start() {
  const applyTheme = (dark) => {
    document.body.classList.toggle('dark', dark)
    $('#theme').setAttribute('aria-label', dark ? 'Use Mist' : 'Use Midnight')
  }
  const { theme } = await api.storage.local.get('theme')
  applyTheme(typeof theme === 'boolean' ? theme : matchMedia('(prefers-color-scheme:dark)').matches)
  $('#theme').onclick = () => {
    const dark = !document.body.classList.contains('dark')
    applyTheme(dark)
    api.storage.local.set({ theme: dark }).catch(() => setError('Couldn’t save this theme.'))
  }
  showSite(await inspectSite())
  await connect()
}
setInterval(paint, 500)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void paint()
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload()
})
window.addEventListener('pagehide', () => {
  closed = true
  clear()
})
start()
  .catch(lost)
  .finally(() => {
    document.body.dataset.ready = 'true'
  })

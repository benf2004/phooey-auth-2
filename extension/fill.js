// Runs in the active tab's isolated world. Only a same-document, single-use
// request made from the extension popup can reach the insertion branch.
export function markDocument(origin, token, href) {
  if (
    window !== window.top ||
    location.protocol !== 'https:' ||
    location.origin !== origin ||
    location.href !== href ||
    document.visibilityState !== 'visible' ||
    !token
  )
    return false
  // One active popup per tab. Replacing a mark retires the previous listener.
  globalThis.__phooeyRequest?.clear()
  // A history entry can change even if a single-page app returns to the
  // original URL before the popup checks the active tab again.
  const navigation = window.navigation
  const entry = navigation?.currentEntry
  const mark = {
    token,
    document,
    url: href,
    clear,
    sameEntry: () => !entry || navigation.currentEntry === entry,
  }
  const invalidate = ['pagehide', 'popstate', 'hashchange']
  function clear() {
    if (globalThis.__phooeyRequest === mark) delete globalThis.__phooeyRequest
    for (const type of invalidate) window.removeEventListener(type, clear, true)
    navigation?.removeEventListener('navigate', clear)
    navigation?.removeEventListener('currententrychange', clear)
    document.removeEventListener('visibilitychange', clear)
  }
  globalThis.__phooeyRequest = mark
  for (const type of invalidate) window.addEventListener(type, clear, true)
  navigation?.addEventListener('navigate', clear)
  navigation?.addEventListener('currententrychange', clear)
  document.addEventListener('visibilitychange', clear)
  return true
}
// Revalidate in the pinned document before the popup generates any digits.
export function checkDocument(origin, token) {
  const mark = globalThis.__phooeyRequest
  return (
    !!mark &&
    mark.token === token &&
    mark.document === document &&
    mark.sameEntry() &&
    mark.url === location.href &&
    location.origin === origin &&
    window === window.top &&
    document.visibilityState === 'visible' &&
    location.protocol === 'https:'
  )
}
export function insertCode(origin, token, digits) {
  const mark = globalThis.__phooeyRequest
  if (mark?.token !== token) return false
  mark?.clear()
  if (
    !mark ||
    mark.token !== token ||
    mark.document !== document ||
    !mark.sameEntry() ||
    mark.url !== location.href ||
    location.origin !== origin ||
    window !== window.top ||
    document.visibilityState !== 'visible' ||
    location.protocol !== 'https:' ||
    !/^\d{6,8}$/.test(digits)
  )
    return false
  function visible(el) {
    if (
      !el.isConnected ||
      el.disabled ||
      el.readOnly ||
      el.matches(':disabled') ||
      el.closest('[inert],[hidden],[aria-hidden=true i],[aria-disabled=true i]') ||
      el.matches('[aria-readonly=true i]') ||
      !['text', 'tel', 'number', 'password'].includes(el.type)
    )
      return false
    const r = el.getBoundingClientRect()
    if (
      r.width < 6 ||
      r.height < 6 ||
      r.top >= innerHeight ||
      r.left >= innerWidth ||
      r.bottom <= 0 ||
      r.right <= 0
    )
      return false
    for (let node = el; node; node = node.parentElement) {
      const css = getComputedStyle(node)
      if (css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) < 0.1)
        return false
    }
    // A field hidden behind another control or clipped out of its container
    // must not be treated as an available target.
    const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2
    const y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2
    return document.elementFromPoint(x, y) === el
  }
  const inputs = Array.from(document.querySelectorAll('input'))
  const autocomplete = (el) => (el.getAttribute('autocomplete') ?? '').trim()
  const explicit = (el) =>
    /^(?:section-\S+\s+)?(?:(?:shipping|billing)\s+)?one-time-code$/i.test(autocomplete(el))
  const neutral = (el) => /^(?:on|off)?$/i.test(autocomplete(el))
  const label = (el) =>
    [
      el.getAttribute('aria-label'),
      el.placeholder,
      ...Array.from(el.labels ?? [], (x) => x.textContent),
      ...(el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent),
    ]
      .filter(Boolean)
      .join(' ')
      .trim()
      .replace(/\s+/g, ' ')
  const codeLabel = (el) =>
    /\b(t?otp|verification code|one[ -]time (?:pass)?code|2fa code)\b/i.test(label(el))
  const available = inputs.filter(visible)
  let found = available.filter(explicit)
  if (!found.length) found = available.filter((el) => neutral(el) && codeLabel(el))
  if (!found.length) return false
  if (found.every((t) => t.maxLength === 1) && found[0].form) {
    // Count the entire group before filtering. Otherwise a disabled digit
    // could silently be replaced by a different one-character field.
    const form = found[0].form
    const controls = inputs.filter((el) => el.form === form && el.type !== 'hidden')
    const group = controls.filter((el) => el.maxLength === 1)
    if (group.length !== digits.length || !found.every((el) => group.includes(el))) return false
    const start = controls.indexOf(group[0])
    const allowed = (el, i) => {
      if (controls[start + i] !== el) return false
      if (explicit(el)) return true
      if (!neutral(el)) return false
      if (codeLabel(el)) return true
      // Some forms only mark the first box. Accept an unnamed box or a
      // matching positional hint, never a label naming a different field.
      const desc = label(el)
      if (!desc) {
        const identifier = el.name || el.id
        return (
          !identifier ||
          /^(?:otp|totp|digit|pin|code|(?:otp|code|verification|security)[-_]?(?:digit|code))[-_]?(?:\d|\[\d?\])?$/i.test(
            identifier,
          )
        )
      }
      const part = /^(?:digit |character |code digit )?([1-8])(?: (?:of|\/) ([6-8]))?$/i.exec(desc)
      return !!part && Number(part[1]) === i + 1 && (!part[2] || Number(part[2]) === digits.length)
    }
    if (!group.every(allowed)) return false
    found = group
  } else if (found.length !== 1 || (found[0].maxLength >= 0 && found[0].maxLength < digits.length))
    return false
  if (found.some((e) => !visible(e))) return false
  for (let i = 0; i < found.length; i++) found[i].value = found.length === 1 ? digits : digits[i]
  for (const el of found)
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }))
  found.at(-1).focus()
  return true
}

import { generate, format, remaining } from './core.js'

// Only observe the current list. Late callbacks must never put a previous
// profile's digits back on screen after lock or a search change.
export function rowClock(tick) {
  let view = new WeakMap()
  const active = new Set()
  const observer = new IntersectionObserver((changes) => {
    for (const item of changes) {
      const row = view.get(item.target)
      if (!row || !item.target.isConnected) continue
      if (item.isIntersecting) active.add(row)
      else {
        active.delete(row)
        row.phase = undefined
        row.spoken = ''
        row.code.textContent = row.time.textContent = ''
        row.button.removeAttribute('aria-description')
      }
    }
    if (active.size) tick()
  })
  return {
    clear() {
      observer.disconnect()
      view = new WeakMap()
      active.clear()
    },
    add(row) {
      const { e, button } = row
      button.setAttribute(
        'aria-label',
        'Copy code for ' +
          e.issuer +
          ', ' +
          (e.account || 'Personal account') +
          (e.favorite ? ', favorite' : ''),
      )
      view.set(button, row)
      observer.observe(button)
      button.addEventListener('focus', () => {
        if (view.get(button) !== row) return
        active.add(row)
        tick()
      })
    },
    paint(now) {
      if (document.hidden) return
      for (const row of active) {
        if (!row.button.isConnected) {
          active.delete(row)
          continue
        }
        const phase = Math.floor(now / 1000 / row.e.period)
        if (row.phase !== phase) {
          let digits
          try {
            digits = generate(row.e, now)
          } catch {
            row.code.textContent = '—'
            row.time.textContent = ''
            row.spoken = ''
            row.phase = undefined
            row.button.setAttribute(
              'aria-description',
              'Code unavailable. Check the device clock and settings.',
            )
            continue
          }
          row.code.textContent = format(digits)
          row.spoken = digits.split('').join(' ')
          row.phase = phase
        }
        const left = remaining(row.e, now)
        row.time.textContent = left + 's'
        // This description is read on focus. It is deliberately not a live region.
        row.button.setAttribute(
          'aria-description',
          row.spoken + ', ' + left + (left === 1 ? ' second' : ' seconds') + ' remaining',
        )
      }
    },
  }
}

export function followSeconds(tick) {
  // Aim at the next Unix second even if the last timer ran late.
  function schedule() {
    setTimeout(
      () => {
        schedule()
        tick()
      },
      1000 - (Date.now() % 1000) + 4,
    )
  }
  schedule()
}

const button = document.querySelector('#theme')
function set(dark) {
  document.body.classList.toggle('dark', dark)
  button.setAttribute('aria-label', dark ? 'Switch to Mist' : 'Switch to Midnight')
}
set(matchMedia('(prefers-color-scheme:dark)').matches)
button.onclick = () => set(!document.body.classList.contains('dark'))
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  for (const link of document.querySelectorAll('a[href^="https://auth.phooey.foo/"]'))
    link.href = 'http://127.0.0.1:8794' + link.pathname + link.hash
}
const captions = {
  web: 'Search your accounts and click a row to copy its code.',
  iphone: 'Scan a setup code, then tap a row to copy your sign-in code.',
  autofill: 'Choose a profile and verify your identity to fill a code on an approved site.',
}
const views = document.querySelectorAll('.views button')
function preview(id) {
  for (const view of views) {
    const target = view.getAttribute('aria-controls')
    view.setAttribute('aria-pressed', String(target === id))
    document.getElementById(target).hidden = target !== id
  }
  document.querySelector('.caption p').textContent = captions[id]
}
for (const view of views)
  view.addEventListener('click', () => preview(view.getAttribute('aria-controls')))
if (matchMedia('(max-width: 680px)').matches) preview('iphone')

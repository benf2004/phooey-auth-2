const button = document.querySelector('#theme')
function set(dark) {
  document.body.classList.toggle('dark', dark)
  button.setAttribute('aria-label', dark ? 'Switch to Mist' : 'Switch to Midnight')
}
set(matchMedia('(prefers-color-scheme:dark)').matches)
button.onclick = () => set(!document.body.classList.contains('dark'))
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  for (const link of document.querySelectorAll('a[href^="https://auth2.phooey.foo/"]'))
    link.href = 'http://127.0.0.1:8794' + link.pathname
}

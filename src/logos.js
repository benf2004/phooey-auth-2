import catalog from './catalog.json' with { type: 'json' }
const marks = new Map()
function normalize(s) {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s*\([^()]*\)\s*$/, '')
    .replace(/[._\s-]/g, '')
}
// Fetch the same public catalog regardless of the vault contents.
// Reuse the image nodes. Never produce a network URL from an entry.
export function prepare() {
  for (const domain of catalog.domains.split(' ')) {
    const img = new Image(32, 32)
    img.alt = ''
    img.referrerPolicy = 'strict-origin'
    img.fetchPriority = 'low'
    img.onload = () => {
      img.className = 'ready'
      for (const node of document.querySelectorAll('.service')) attach(node)
    }
    img.src =
      'https://cdn.brandfetch.io/domain/' +
      domain +
      '/w/80/h/80/fallback/404/icon.png?c=' +
      catalog.clientId
    marks.set(normalize(domain.split('.')[0]), img)
    marks.set(normalize(domain), img)
  }
}
export function attach(node) {
  const alias = normalize(node.dataset.issuer),
    img = marks.get(catalog.aliases[alias] ?? alias)
  if (img?.className === 'ready' && !node.querySelector('img')) node.replaceChildren(img.cloneNode())
}

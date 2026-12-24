// Retire unlock material from pre-0.2 installs. Never open or overwrite the
// old encrypted file. The live popup does not read extension vault storage.
const api = globalThis.browser ?? chrome
async function retire() {
  await Promise.all([
    api.storage.session?.remove('unlock'),
    api.storage.local.remove(['preference', 'generation']),
  ])
}
api.runtime.onInstalled.addListener(retire)
api.runtime.onStartup.addListener(retire)

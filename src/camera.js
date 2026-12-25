// One capture per dialog. A permission request can outlive the dialog that started it.
export function startCamera(video, status, review, fail) {
  const dialog = video.closest('dialog')
  let stopped = false,
    stream,
    timer
  const changes = new MutationObserver(() => {
    if (!live()) stop()
  })
  function live() {
    return !stopped && !document.hidden && dialog.open && video.isConnected
  }
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    changes.disconnect()
    window.removeEventListener('pagehide', hide)
    document.removeEventListener('visibilitychange', visibility)
    dialog.removeEventListener('close', stop)
    dialog.removeEventListener('cancel', stop)
    stream?.getTracks().forEach((track) => track.stop())
    video.srcObject = null
  }
  function hide() {
    stop()
    if (dialog.open && video.isConnected)
      fail('Camera stopped while this page was hidden. Tap Scan QR code to restart.')
  }
  function visibility() {
    if (document.hidden) hide()
  }
  function error(message) {
    if (!live()) return stop()
    stop()
    fail(message)
  }
  async function open() {
    if (!live()) return stop()
    if (!window.isSecureContext)
      return error('Camera access requires HTTPS. Open the secure app or use a QR image.')
    if (!navigator.mediaDevices?.getUserMedia)
      return error('Camera unavailable in this browser. Use a QR image or enter the setup key.')
    try {
      const result = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' } },
      })
      if (!live()) {
        result.getTracks().forEach((track) => track.stop())
        return stop()
      }
      stream = result
      stream
        .getVideoTracks()
        .forEach((track) =>
          track.addEventListener(
            'ended',
            () => error('Camera disconnected. Try again or use a QR image.'),
            { once: true },
          ),
        )
      video.srcObject = stream
      const [, { readCameraFrame }] = await Promise.all([video.play(), import('./setup-image.js')])
      if (!live()) return stop()
      status.textContent = 'Center one setup QR code in the frame.'
      let lastRead = performance.now()
      function scan() {
        if (!live()) return stop()
        if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
          try {
            const setup = readCameraFrame(video)
            if (setup) {
              stop()
              return review(setup)
            }
            // Some frames with several symbols have no single decodable result.
            if (performance.now() - lastRead > 2600) {
              const hint = 'No clear code yet. Show only one QR code and move closer.'
              if (status.textContent !== hint) status.textContent = hint
            }
          } catch (e) {
            lastRead = performance.now()
            const message =
              e.name === 'SetupError' ? e.message : 'Couldn’t read the camera. Try a QR image.'
            if (e.name !== 'SetupError') return error(message)
            if (status.textContent !== message) status.textContent = message
          }
        }
        timer = setTimeout(scan, 240)
      }
      scan()
    } catch (e) {
      error(
        e.name === 'NotAllowedError' || e.name === 'SecurityError'
          ? 'Camera access blocked. Allow camera access in your browser settings or choose a QR image.'
          : 'Camera unavailable. Check for a connected camera, close other camera apps or choose a QR image.',
      )
    }
  }
  changes.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['open'],
  })
  window.addEventListener('pagehide', hide)
  document.addEventListener('visibilitychange', visibility)
  dialog.addEventListener('close', stop)
  dialog.addEventListener('cancel', stop)
  void open()
  return stop
}

// Loaded only by tests/paired.mjs. No extra route or network hook exists in the app.
// Only the first Apple PUT is forwarded manually, over the same loopback listener.
// Keep the committed response away from the app until XCTest stops its process.
import { request } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export function nativeRestart() {
  const loop = randomUUID()
  let phase = 'initial',
    held,
    saved,
    receipt,
    failure,
    resumeAt,
    offlineAttempts = 0
  const online = []
  function record(req, bytes) {
    return {
      body: Buffer.concat(bytes),
      fields: JSON.parse(Buffer.concat(bytes)),
      tag: req.headers['if-match'],
      digest: req.headers['x-vault-digest'],
      epoch: req.headers['x-vault-epoch'],
      session: req.headers['x-phooey-session'],
    }
  }
  function fail(err) {
    failure ??= err
  }
  return {
    intercept(req, res, next) {
      if (req.method !== 'PUT' || req.url !== '/v1/vault') return next()
      if (req.headers['x-paired-forward'] === loop) {
        delete req.headers['x-paired-forward']
        return next()
      }
      const chunks = []
      const mode = phase
      req.on('data', (chunk) => chunks.push(chunk))
      req.once('end', () => {
        try {
          const edit = record(req, chunks)
          if (mode === 'initial') {
            assert(!saved, 'Unexpected concurrent first write')
            saved = edit
          } else if (mode === 'offline') {
            assert(isDeepStrictEqual(edit, saved), 'Offline retry changed the signed write')
            offlineAttempts++
            res.destroy()
          } else if (mode === 'limited') {
            assert(isDeepStrictEqual(edit, saved), 'Rate-limited retry changed the upload')
            assert(!resumeAt, 'Repeated the write while paused')
            resumeAt = Date.now() + 30000
            res.writeHead(429, { 'Retry-After': '30', 'Cache-Control': 'no-store' }).end()
          } else {
            assert(resumeAt && Date.now() >= resumeAt, 'Relaunch bypassed Retry-After')
            online.push(edit)
          }
        } catch (e) {
          fail(e)
          res.destroy()
        }
      })
      if (mode === 'online') return next()
      if (mode !== 'initial') return
      if (held) {
        fail(Error('Client sent an extra write before termination'))
        return res.destroy()
      }
      held = res
      const forward = request(
        'http://127.0.0.1:8796/v1/vault',
        {
          method: 'PUT',
          headers: { ...req.headers, 'x-paired-forward': loop },
        },
        (reply) => {
          const parts = []
          reply.on('data', (part) => parts.push(part))
          reply.on('error', fail)
          reply.on('end', () => {
            try {
              assert.equal(reply.statusCode, 200)
              receipt = JSON.parse(Buffer.concat(parts))
              assert.equal(receipt.digest, saved.digest)
            } catch (e) {
              fail(e)
            }
          })
        },
      )
      forward.on('error', fail)
      req.pipe(forward)
    },
    async committed() {
      for (let n = 0; n < 100 && !failure && !receipt; n++) await delay(80)
      if (failure) throw failure
      assert(receipt && held && !held.headersSent && !held.destroyed)
      console.log('Worker committed the favorite. Simulator response withheld.')
    },
    disconnect() {
      if (failure) throw failure
      assert(receipt && held && !held.headersSent && phase === 'initial')
      phase = 'offline'
      held.destroy()
    },
    reconnect() {
      if (failure) throw failure
      assert(phase === 'offline' && offlineAttempts > 0, 'Missing offline replay')
      phase = 'limited'
      console.log(
        'After termination, offline unlock preserved the favorite and domain. Retry matched the first signed write.',
      )
    },
    paused() {
      if (failure) throw failure
      assert(resumeAt > Date.now(), 'Did not stop while the server pause was active')
      phase = 'online'
    },
    restored() {
      if (failure) throw failure
      assert(resumeAt > Date.now() && online.length === 0, 'Retry deadline did not survive relaunch')
      console.log('New process restored server pause before any write.')
    },
    verify() {
      if (failure) throw failure
      assert.equal(online.length, 2, 'Expected one replay and one successor')
      assert(isDeepStrictEqual(saved, online[0]), 'Signed write changed on relaunch')
      const second = online[1]
      assert(second.fields.operation !== saved.fields.operation && second.digest !== saved.digest)
      assert(second.epoch === saved.epoch && second.session === saved.session)
      const original = JSON.parse(saved.fields.snapshot)
      const successor = JSON.parse(second.fields.snapshot)
      assert.equal(original.version, receipt.version)
      assert.equal(successor.version, receipt.version + 1)
      assert.equal(
        second.tag,
        '"' + original.vault + '.' + original.epoch + '.' + original.version + '"',
      )
      console.log(
        'Automatic retry sent the identical request body after the deadline, followed by exactly one new version.',
      )
    },
    close() {
      held?.destroy()
    },
  }
}

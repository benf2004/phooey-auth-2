import { onSessionRejection } from './transport.ts'
import { canonicalEmail } from './email.ts'
import { beginLease, withinLease, leaseFields, invalidate, matchesAccess, lockName } from './lease.js'
import { journal, passwordJournal } from './journal.js'
import * as api from './cloud.js'
// Include the local file readers in the sign-in module graph, before the vault
// can be opened offline. No need to fetch code in response to an import.
import * as backup from './backup.js'
import { readSetupImage } from './setup-image.js'
import {
  queue,
  cached,
  bind,
  forget,
  persist,
  deferSync,
  syncDeadline,
  marker,
  unchanged,
} from './storage.js'
import { merge } from './portable.js'
export function cloudUI(ui) {
  const { el, icon, $, button, enter, leave, modal, content, dialog, active, render, notify, current } =
    ui
  onSessionRejection((access) => {
    const s = active()
    if (s?.cloud !== access) return
    s.signedOut = true
    leave()
    notify('Session ended. Sign in again. Your encrypted copy is still here.')
  })
  const input = (name, label, type = 'text', autocomplete = 'off') =>
    '<label>' +
    label +
    '<input required type="' +
    type +
    '" name="' +
    name +
    '" autocomplete="' +
    autocomplete +
    '" spellcheck="false"></label>'
  const newPassword =
    input('password', 'New password', 'password', 'new-password') +
    input('confirm', 'Confirm password', 'password', 'new-password') +
    '<small class="muted">At least 15 characters. You’ll need this password or an active recovery code to open your vault.</small>'
  const emailField = input('email', 'Email', 'email', 'username').replace(
    '<input ',
    '<input maxlength="254" ',
  )
  const address = (raw) => {
    const email = canonicalEmail(raw)
    if (!email) throw Error('Enter a valid email address.')
    return email
  }
  const passwordField = input('password', 'Password', 'password', 'current-password')
  const notice = () =>
    el('p', 'muted', 'Local preview. Use an @example.test address and disposable keys only.')
  function formAt(target, fields, label, action) {
    const form = el('form', 'fields')
    form.innerHTML = fields + '<button class="primary">' + label + '</button>'
    const err = el('div', 'err')
    err.setAttribute('role', 'alert')
    form.append(err)
    const submit = form.querySelector('.primary')
    form.onsubmit = async (e) => {
      e.preventDefault()
      if (submit.disabled) return
      submit.disabled = true
      submit.textContent = 'Please wait…'
      err.textContent = ''
      err.classList.remove('waiting')
      err.setAttribute('role', 'alert')
      const data = Object.fromEntries(new FormData(form))
      try {
        if (
          data.confirm !== undefined &&
          (data.confirm !== data.password || [...data.password].length < 15)
        )
          throw Error('Use matching passwords of at least 15 characters.')
        await action(data, form)
      } catch (error) {
        if (!form.isConnected) return
        if (error.stale || error.locked)
          for (const field of form.querySelectorAll('input[type=password]')) field.value = ''
        if (error.status === 425) {
          err.classList.add('waiting')
          err.setAttribute('role', 'status')
        }
        err.textContent = error.status
          ? error.message
          : error instanceof TypeError
            ? 'Couldn’t reach the service. Try again.'
            : error.message
      } finally {
        submit.disabled = false
        submit.textContent = label
      }
    }
    target.append(form)
    return form
  }
  function gate(title) {
    $('.try').hidden = title === 'Recover account'
    $('#headline').textContent = title
    $('#failure').textContent = ''
    const target = $('#access')
    target.replaceChildren()
    if (['127.0.0.1', 'localhost'].includes(location.hostname)) target.append(notice())
    return target
  }
  function discardUnlock(next) {
    dispose(next)
    if (!next.disconnected && next.cloud.revoke) void signOut(next.cloud)
  }
  async function ready(next, form, expected) {
    if (!form.isConnected) {
      discardUnlock(next)
      return
    }
    try {
      await bind(next, () => form.isConnected, expected)
    } catch (error) {
      discardUnlock(next)
      throw error
    }
    if (!form.isConnected) {
      discardUnlock(next)
      return
    }
    if (next.pending) {
      try {
        next.entries = api.pendingEntries(next, next.pending.tail ?? next.pending)
        next.blocked = !!next.pending.conflict
      } catch {
        next.blocked = true
        next.previousPassword = true
      }
    }
    if (!(next.lease ? withinLease(next) : beginLease(next))) {
      discardUnlock(next)
      throw Error('This session has expired. Sign in again.')
    }
    enter(next)
    if (next.previousPassword) {
      status(next)
      reviewProtected(next)
    } else if (next.blocked) {
      status(next)
      await review(next)
    } else if (!next.disconnected && next.holdUntil > Date.now()) {
      status(next)
      armRetry(next)
      notify(retryNote(next))
    } else if (next.pending) void sync(next)
  }
  function accounts() {
    try {
      return JSON.parse(localStorage.getItem('pa.profiles') || '[]').filter(
        (e) => typeof e === 'string' && e.includes('@'),
      )
    } catch {
      return []
    }
  }
  function welcome() {
    if (accounts().length) profiles()
    else signIn('')
  }
  function profiles() {
    const t = gate('Switch profile')
    for (const email of accounts()) {
      const row = el('div', 'manage profile-choice')
      const open = button('profile-open', '', () => signIn(email))
      const label = el('span', '', email)
      label.append(el('small', '', 'Locked'))
      open.append(icon('cloud'), label)
      open.setAttribute('aria-label', email)
      open.setAttribute('aria-description', 'Cloud profile. Sign in to open.')
      const remove = button('round', '', () => {
        const expected = marker(email)
        modal('Remove this profile?')
        content.append(
          el('p', '', email),
          el(
            'p',
            'muted',
            'This removes the saved copy and any unsynced edits in this browser. Export pending changes first. Your cloud account stays available.',
          ),
          button('primary', 'Remove from browser', async (event) => {
            const control = event.currentTarget
            const current = () => dialog.open && control.isConnected && row.isConnected
            if (control.disabled || !current()) return
            control.disabled = true
            try {
              const removed = await forget(email, await expected, current)
              if (removed) channel.postMessage(removed)
              localStorage.setItem('pa.profiles', JSON.stringify(accounts().filter((e) => e !== email)))
              if (current()) {
                dialog.close()
                welcome()
              }
            } catch (e) {
              if (current()) $('#error').textContent = e.message
            } finally {
              control.disabled = false
            }
          }),
          button('link', 'Cancel', () => dialog.close()),
        )
      })
      remove.append(icon('trash', 17))
      remove.title = 'Remove ' + email + ' from this browser'
      remove.setAttribute('aria-label', remove.title)
      row.append(open, remove)
      t.append(row)
    }
    t.append(
      button('link', 'Use another account', () => signIn('')),
      button('link', 'Create account', signup),
    )
  }
  async function interruptedChange(record) {
    const { email, request } = record
    const t = gate('Password change')
    const message = el('p', 'muted', 'Checking your previous password change…')
    const box = el('div')
    t.append(message, box, button('link', 'Switch profile', profiles))
    async function conclude(cancel = false) {
      if (!box.isConnected) return
      box.replaceChildren()
      message.textContent = cancel
        ? 'Waiting for cancellation…'
        : 'Checking your previous password change…'
      try {
        const { status } = await api.passwordStatus(record, cancel)
        if (!box.isConnected) return
        const signBackIn = async (text) => {
          await passwordJournal(email, request.operation)
          if (!box.isConnected) return
          signIn(email)
          $('#failure').textContent = text
        }
        if (status === 'canceled')
          return await signBackIn('Change canceled. Sign in with your current password.')
        const committed = status === 'committed'
        message.textContent = committed
          ? 'Your password changed. Enter the new password to reopen your vault.'
          : 'Your change is pending. Enter the new password you chose to finish it, or cancel to keep the current password.'
        formAt(
          box,
          input('password', 'New password', 'password', 'current-password'),
          committed ? 'Reopen vault' : 'Finish password change',
          async (d, f) => {
            const expected = await marker(email)
            if (await queue(JSON.parse(request.snapshot).vault))
              throw Error('Resolve pending edits before changing this password.')
            let next
            try {
              next = await api.finishPassword(record, d.password, () => f.isConnected)
            } catch (e) {
              if (e.status === 401 || e.status === 409 || e.status === 403) {
                if (!committed) return await conclude(true)
                return await signBackIn('Password changed. Sign in with your new password.')
              }
              throw e
            }
            if (!f.isConnected) {
              dispose(next)
              return
            }
            await ready(next, f, expected)
            await passwordJournal(email, request.operation)
            if (active() === next) setup(next, 'Password changed. ')
          },
        )
        if (committed)
          box.append(
            button('link', 'Finish with sign-in', () => signBackIn('Sign in with your new password.')),
          )
        else box.append(button('link', 'Cancel password change', () => conclude(true)))
      } catch (e) {
        if (!box.isConnected) return
        if (e.status === 401) {
          await passwordJournal(email, request.operation)
          if (!box.isConnected) return
          signIn(email)
          $('#failure').textContent =
            'The change window closed. Try signing in with the new password first.'
          return
        }
        message.textContent = cancel
          ? 'Cancellation is pending. Reconnect to confirm it.'
          : 'Reconnect to check your password change.'
        box.append(
          button('link', cancel ? 'Retry cancellation' : 'Check status', () => conclude(cancel)),
        )
      }
    }
    await conclude()
  }
  function signIn(email = accounts()[0] || '') {
    const t = gate('Sign in')
    const form = formAt(t, emailField + passwordField, 'Sign in', async (d, f) => {
      const email = address(d.email)
      const pending = await passwordJournal(email)
      if (!f.isConnected) return
      if (pending) return interruptedChange(pending)
      const expected = await marker(email)
      const permitted = () => f.isConnected && unchanged(expected)
      if (!permitted()) return
      let result
      try {
        result = await api.login(email, d.password, permitted)
      } catch (error) {
        if (
          !permitted() ||
          error.status ||
          !(error instanceof TypeError || error.name === 'TimeoutError')
        )
          throw error
        const copy = await cached(email)
        if (!copy || !permitted()) throw error
        result = await api.offline(email, copy, d.password)
      }
      await ready(result, f, expected)
      if (live(result) && !result.disconnected) void checkRecovery(result)
    })
    form.elements.email.value = email
    if (email)
      void passwordJournal(email)
        .then((record) => {
          if (
            record &&
            form.isConnected &&
            form.elements.email.value === email &&
            !form.elements.password.value
          )
            return interruptedChange(record)
        })
        .catch(() => {
          if (form.isConnected) $('#failure').textContent = 'Check browser storage.'
        })
    if (accounts().length) t.append(button('link', 'Switch profile', profiles))
    const actions = el('div', 'gate-links')
    actions.append(
      button('link', 'Create account', signup),
      button('link', 'Use recovery code', () => recover(form.elements.email.value.trim().toLowerCase())),
    )
    t.append(actions)
  }
  function confirmLink(raw) {
    const t = gate('Continue sign-in?')
    t.append(
      el(
        'p',
        'muted',
        'Use this one-time link to select your account. You’ll still need your password.',
      ),
    )
    formAt(t, '', 'Use link', async (_, f) => {
      if (!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(raw)) throw Error('Check your sign-in link.')
      const [route, key] = raw.split('.')
      const r = await api.call('login/link/redeem', { route, key })
      if (f.isConnected) signIn(r.email)
    })
    t.append(button('link', 'Cancel', () => signIn()))
  }
  function signup(initial = '') {
    const t = gate('Create account')
    const request = formAt(t, emailField, 'Send verification code', async (d, f) => {
      const email = address(d.email)
      const r = await api.call('signup/send', { email })
      if (f.isConnected) checkEmail(email, r)
    })
    if (typeof initial === 'string') request.elements.email.value = initial
    t.append(button('link', 'Sign in', () => signIn(request.elements.email.value)))
  }
  function checkEmail(email, r) {
    const t = gate('Check your email')
    const note = el('p', 'muted destination')
    note.append(
      'Enter the six digits sent to ',
      el('strong', '', email),
      '. The code expires in 10 minutes.',
    )
    t.append(note)
    if (r.testCode) t.append(el('p', 'muted', 'Local test code ' + r.testCode))
    const form = formAt(
      t,
      '<label>Verification code<input name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label>',
      'Verify',
      async (d, f) => {
        resend.disabled = true
        let verified
        try {
          verified = await api.call('signup/verify', { email, handle: r.handle, code: d.code })
        } catch (e) {
          if (e.status === 401)
            throw Error('Check the six digits. If your code has expired, send another one.')
          if (e.status === 410)
            throw Error('This code can’t be used. Check the email address and send another code.')
          throw e
        } finally {
          resend.disabled = false
        }
        if (!f.isConnected) return
        if (verified.existing) {
          signIn(email)
          return
        }
        const t = gate('Set your password')
        t.append(el('p', 'muted destination', email))
        formAt(t, newPassword, 'Create account', async (d, f) => {
          const expected = await marker(email)
          const next = await api.signup(email, verified, d.password)
          await ready(next, f, expected)
          if (active() === next) setup(next)
        })
      },
    )
    const resend = button('link', 'Send another code', async () => {
      const submit = form.querySelector('.primary')
      if (submit.disabled || resend.disabled) return
      resend.disabled = submit.disabled = true
      resend.textContent = 'Sending…'
      const error = form.querySelector('.err')
      error.textContent = ''
      error.classList.remove('waiting')
      error.setAttribute('role', 'alert')
      try {
        const next = await api.call('signup/send', { email })
        if (form.isConnected) checkEmail(email, next)
      } catch (e) {
        form.querySelector('.err').textContent =
          e.status === 429 ? e.message : 'Couldn’t send a new code. Check the address and try again.'
      } finally {
        resend.disabled = submit.disabled = false
        resend.textContent = 'Send another code'
      }
    })
    const links = el('div', 'gate-links')
    links.append(
      resend,
      button('link', 'Change email', () => signup(email)),
    )
    t.append(links)
    form.elements.code.focus({ preventScroll: true })
  }
  // A user-selected file supplies only the masked code field. No filenames,
  // document text or code values enter a network request or a restore record.
  function recoveryFile(form) {
    const field = form.elements.code
    const picker = el('input')
    picker.type = 'file'
    picker.accept = '.txt,text/plain'
    picker.hidden = true
    const err = form.querySelector('.err')
    const submit = form.querySelector('.primary')
    const loaded = el('span', 'muted')
    loaded.setAttribute('role', 'status')
    loaded.hidden = true
    const choose = button('plain', 'Choose recovery file', () => {
      if (!submit.disabled) picker.click()
    })
    const label = field.closest('label')
    label.after(picker, choose, loaded)
    field.addEventListener('input', () => {
      loaded.hidden = true
      loaded.textContent = err.textContent = ''
    })
    picker.onchange = async () => {
      const file = picker.files[0]
      picker.value = ''
      if (!file || submit.disabled) return
      const valid = () => form.isConnected && (!form.closest('dialog') || dialog.open)
      field.value = err.textContent = ''
      loaded.hidden = false
      loaded.textContent = 'Reading file…'
      field.readOnly = choose.disabled = submit.disabled = true
      try {
        if (!file.size || file.size > 8192) throw Error()
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        if (!valid()) return
        const lines = text
          .split(/\r\n?|\n/)
          .map((s) => s.trim())
          .filter(Boolean)
        const codes = lines.filter((s) => /^PHOOEY2|^PA1\./i.test(s))
        if (
          text.includes('\0') ||
          codes.length !== 1 ||
          (lines.length > 1 && (lines[0] !== 'phooey! auth recovery code' || lines[1] !== codes[0]))
        )
          throw Error()
        api.parseCode(codes[0]).secret.fill(0)
        field.value = codes[0]
        loaded.textContent = 'Recovery file loaded'
      } catch {
        if (!valid()) return
        loaded.hidden = true
        err.textContent = 'Choose a Phooey text file with one valid recovery code, or paste the code.'
      } finally {
        field.readOnly = choose.disabled = submit.disabled = false
      }
    }
  }
  async function recover(email = '') {
    const t = gate('Recover account')
    const area = el('div')
    t.append(
      area,
      button('link', 'Return to sign in', () => signIn(email)),
    )
    const selected = { email }
    if (email) t.prepend(el('p', 'muted', email))
    let saved
    try {
      if (email) selected.owner = (await cached(email))?.owner
      saved = await journal()
    } catch {
      area.textContent = 'Recovery storage is unavailable in this browser.'
      return
    }
    if (!area.isConnected) return
    async function finish(record, password, f, original) {
      const vault = JSON.parse(record.request.snapshot).vault
      if (await queue(vault)) throw Error('Sync your pending changes before resetting this password.')
      const expected = original ?? (await marker(record.email))
      const current = () => f.isConnected && unchanged(expected)
      if (!current()) throw Error('Reopen recovery to continue.')
      const next = await api.finishRecovery(record, password, current)
      try {
        await journal(record.request.operation)
      } catch (error) {
        discardUnlock(next)
        throw error
      }
      await ready(next, f, expected)
      if (active() === next) setup(next, 'Your previous recovery code was used. ')
    }
    if (saved) {
      if (
        (email && email !== saved.email) ||
        (selected.owner && selected.owner !== JSON.parse(saved.request.snapshot).owner)
      ) {
        area.textContent =
          'Another profile has an unfinished reset. Return to sign in and select that profile first.'
        return
      }
      const conclude = async (cancel) => {
        try {
          const result = await api.recoveryStatus(saved, cancel)
          if (!area.isConnected) return
          if (result.status === 'canceled') {
            await journal(saved.request.operation)
            if (area.isConnected) recover(email)
            return
          }
          area.replaceChildren(
            el(
              'p',
              'muted',
              result.status === 'committed'
                ? 'Your password was reset. Enter your new password to reopen this vault.'
                : 'Your reset is pending. Enter the new password you chose to finish it.',
            ),
          )
          formAt(
            area,
            input('password', 'New password', 'password', 'current-password'),
            'Resume reset',
            (d, f) => finish(saved, d.password, f),
          )
          if (result.status === 'pending')
            area.append(button('link', 'Cancel reset', () => conclude(true)))
          else
            area.append(
              button('link', 'Finish with sign-in', async () => {
                await journal(saved.request.operation)
                if (area.isConnected) signIn(saved.email)
              }),
            )
        } catch (e) {
          if (!area.isConnected) return
          if (e.status === 401) {
            await journal(saved.request.operation)
            area.textContent =
              'The reset window closed. Try signing in with your new password. If it didn’t change, use the original code again.'
          } else
            area.replaceChildren(
              el('p', 'muted', 'Reconnect to check your earlier reset.'),
              button('link', 'Check status', () => recover(email)),
            )
        }
      }
      return conclude(false)
    }
    area.append(
      el('p', 'muted', 'This reset signs out your other devices and uses your recovery code once.'),
    )
    const reset = formAt(
      area,
      input('code', 'Recovery code', 'password') + newPassword,
      'Reset password',
      async (d, f) => {
        const original = email ? await marker(email) : undefined
        const valid = () => f.isConnected && (!original || unchanged(original))
        const record = await api.reserve(d.code, d.password, queue, selected, valid)
        if (!valid()) throw Error('Reopen recovery to continue.')
        await journal(record)
        if (!f.isConnected) return
        try {
          await finish(record, d.password, f, original)
        } catch (e) {
          if (f.isConnected) {
            await recover(email)
            $('#failure').textContent = e.message
          }
        }
      },
    )
    recoveryFile(reset)
  }
  async function verifySession(s, action) {
    if (!live(s) || s.pending) throw Error('Sync this profile before changing recovery.')
    const origin = content.firstChild
    const info = await api.call('session', {}, s.cloud)
    if (!live(s) || s.pending || !dialog.open || content.firstChild !== origin) return
    if (info.freshUntil > Date.now() + 5000) return action()
    modal('Confirm your password')
    content.append(
      el('p', 'muted', 'Verify your password to continue. Your sign-in time stays the same.'),
    )
    formAt(
      content,
      input('current', 'Current password', 'password', 'current-password'),
      'Continue',
      async (d, f) => {
        const valid = () => live(s) && dialog.open && f.isConnected && !s.pending && !s.blocked
        f.elements.current.value = ''
        await api.reauthenticate(s.cloud, d.current, valid)
        if (valid()) await action()
      },
    )
  }
  // Only the availability flags belong to an open session. The human-readable
  // code belongs to one dialog and is never part of a reload record.
  function recoveryOffers(s) {
    if (!live(s)) return
    const show =
      s.hasRecovery === false &&
      !s.dismissedRecovery &&
      !s.pending &&
      !s.blocked &&
      !s.offline &&
      !s.disconnected &&
      !(s.holdUntil > Date.now())
    for (const row of document.querySelectorAll('.recovery-offer')) {
      row.hidden = !show
      if (!show) continue
      const label = s.prepared ? 'Finish recovery setup' : 'Set up recovery'
      if (row.dataset.label === label) continue
      row.dataset.label = label
      const offer = button('link', label, () => {
        if (!live(s) || s.pending || s.blocked) return
        if (s.prepared) savedActivation(s)
        else security()
      })
      const dismiss = button('round', '', () => {
        if (!live(s)) return
        s.dismissedRecovery = true
        recoveryOffers(s)
      })
      dismiss.setAttribute('aria-label', 'Dismiss recovery reminder')
      dismiss.append(icon('close', 16))
      row.replaceChildren(offer, dismiss)
    }
  }
  function setRecovery(s, active, prepared) {
    s.recoveryLookup = null
    s.hasRecovery = active
    s.prepared = prepared
    recoveryOffers(s)
  }
  async function checkRecovery(s, label) {
    const lookup = Symbol()
    s.recoveryLookup = lookup
    try {
      const info = await api.call('security', {}, s.cloud)
      if (!live(s) || s.recoveryLookup !== lookup) return
      setRecovery(s, info.recovery, info.prepared)
      if (label?.isConnected)
        label.textContent = info.recovery
          ? 'Recovery code active'
          : info.prepared
            ? 'A code is waiting for activation.'
            : 'No active recovery code'
    } catch {
      if (label?.isConnected) label.textContent = 'Reconnect to check recovery.'
    }
  }
  function savedActivation(s) {
    modal('Activate a saved code')
    content.append(
      el('p', 'muted', s.cloud.email),
      el(
        'p',
        'muted',
        'Choose your file or paste its code. Your current code works until you activate a replacement.',
      ),
    )
    activationForm(s)
    content.append(button('link', 'Back to security', security))
  }
  function activationForm(s, prepared) {
    const fields = prepared
      ? '<label class="accept"><input type="checkbox" required> I saved this code somewhere safe.</label>'
      : input('code', 'Previously saved code', 'password')
    const form = formAt(content, fields, 'Activate code', async (data, f) => {
      const valid = () => live(s) && dialog.open && f.isConnected && !s.pending && !s.blocked
      if (!valid()) throw Error('Sync this profile before activating recovery.')
      const current = f.elements.current
      if (current) {
        current.value = ''
        await api.reauthenticate(s.cloud, data.current, valid)
        if (!valid()) return
        current.closest('label').remove()
      } else {
        const info = await api.call('session', {}, s.cloud)
        if (!valid()) return
        if (info.freshUntil <= Date.now() + 5000) {
          f.querySelector('.primary').insertAdjacentHTML(
            'beforebegin',
            input('current', 'Confirm your current password', 'password', 'current-password'),
          )
          f.elements.current.focus()
          return
        }
      }
      if (!valid()) return
      await api.activate(s.cloud, prepared ?? data.code, valid)
      if (!valid()) return
      setRecovery(s, true, false)
      dialog.close()
      notify('Recovery code activated.')
    })
    if (!prepared) recoveryFile(form)
    form.addEventListener('input', () => {
      form.querySelector('.err').textContent = ''
    })
  }
  async function setup(s, prefix = '') {
    if (!live(s)) return
    modal('Save your recovery code')
    const wait = el('p', 'muted', prefix + 'Preparing a new code…')
    content.append(wait)
    const valid = () => live(s) && dialog.open && wait.isConnected && !s.pending
    try {
      const r = await api.prepareRecovery(s, valid)
      if (!valid()) return
      setRecovery(s, s.hasRecovery, true)
      wait.textContent =
        prefix +
        'Save this code privately. Anyone with it can reset your password. Activating it replaces your previous code.'
      const code = el('textarea')
      code.setAttribute('aria-label', 'Recovery code')
      code.setAttribute('autocomplete', 'off')
      code.spellcheck = false
      code.readOnly = true
      code.rows = 8
      code.value = r.code
      code.className = 'recovery'
      content.append(
        code,
        button('link', 'Copy recovery code', async (ev) => {
          const b = ev.currentTarget
          if (!valid()) return
          try {
            await navigator.clipboard.writeText(r.code)
            if (valid()) b.textContent = 'Copied'
          } catch {
            if (valid()) $('#error').textContent = 'Select the code and copy it manually.'
          }
        }),
        button('link', 'Download text file', () => {
          if (!valid()) return
          const file = new Blob(
            [
              'phooey! auth recovery code\n\n',
              r.code,
              '\n\nKeep this file private. Activate the code in Security after saving. To reset your password choose Use recovery code at sign-in. Open this file or paste just the line starting with PHOOEY2. This code works once and signs out other devices.',
            ],
            { type: 'text/plain' },
          )
          const a = el('a')
          a.href = URL.createObjectURL(file)
          a.download = 'phooey-recovery.txt'
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 5000)
        }),
      )
      activationForm(s, r.code)
    } catch (e) {
      if (!valid()) return
      wait.textContent =
        prefix +
        (e instanceof TypeError || e.name === 'TimeoutError'
          ? 'Couldn’t prepare a recovery code. Check your connection and try again.'
          : e.message)
      content.append(button('plain', 'Return to security', security))
    }
  }
  function dispose(s) {
    s.key.fill(0)
    s.cloud.master.fill(0)
    s.cloud.signing.fill(0)
  }
  function status(s) {
    if (active() !== s) return
    recoveryOffers(s)
    const held = s.holdUntil > Date.now()
    $('#status').textContent = held
      ? s.pending
        ? 'Saved here'
        : 'Sync paused'
      : s.blocked
        ? 'Review changes'
        : s.pending
          ? 'Pending sync'
          : s.offline
            ? 'Offline'
            : 'Synced'
  }
  function conflict(s, latest) {
    if (!s.pending || active() !== s) return
    const previous = api.pendingEntries(s, { snapshot: s.pending.base })
    const local = api.pendingEntries(s, s.pending.tail ?? s.pending)
    const { entries, issues } = api.combine(previous, latest.entries, local)
    s.blocked = true
    status(s)
    modal('Review changes')
    content.append(
      el(
        'p',
        'muted',
        'Another device saved changes. Export your local copy before discarding it. Choose how to handle any differences, then merge or reload the cloud copy.',
      ),
    )
    const choices = []
    for (const pair of issues) {
      const label = el('label', 'fields', 'Which version should you keep?')
      const select = el('select')
      select.add(new Option('Choose a version', ''))
      for (const [side, e] of Object.entries(pair)) {
        const source = side === 'left' ? 'This device' : 'Cloud'
        const summary = e
          ? [
              e.issuer,
              e.account || 'Personal account',
              e.algorithm,
              e.digits + ' digits',
              e.period + 's',
              ...(e.favorite ? ['Favorite'] : []),
              ...e.domains,
            ].join(' · ')
          : 'Removed'
        const details = el('span', 'muted', source + ' · ' + summary)
        details.style.overflowWrap = 'anywhere'
        label.append(details)
        select.add(new Option(source, side))
      }
      if (pair.left && pair.right) {
        if (pair.left.seed !== pair.right.seed)
          label.append(el('span', 'muted', 'The setup keys differ.'))
        select.add(new Option('Keep both', 'both'))
      }
      label.append(select)
      if (pair.left && pair.right)
        label.append(el('span', 'muted', 'Keeping both adds an extra copy without AutoFill domains.'))
      content.append(label)
      choices.push([pair, select])
    }
    content.append(
      button('primary', 'Merge changes', async () => {
        if (s !== active()) return
        const result = [...entries]
        for (const [pair, select] of choices) {
          if (!select.value) {
            $('#error').textContent = 'Choose a version for every account.'
            return
          }
          if (select.value === 'both')
            result.push(pair.left, { ...pair.right, id: crypto.randomUUID(), domains: [] })
          else if (pair[select.value]) result.push(pair[select.value])
        }
        try {
          await edit(s, result, latest.snapshot)
          if (live(s)) dialog.close()
        } catch (e) {
          if (live(s)) $('#error').textContent = e.message
        }
      }),
      button('link', 'Export local copy', ui.transfers),
      reloadAction(s, latest.snapshot, () => conflict(s, latest)),
    )
  }
  function reloadAction(s, reviewed, cancel) {
    return button('plain', 'Reload from cloud', () => {
      modal('Discard local changes?')
      content.append(
        el(
          'p',
          'muted',
          'Your unsynced edits will be lost unless you export them first. This downloads the latest cloud copy and locks this profile.',
        ),
        button('primary', 'Discard changes and lock', async (event) => {
          const confirm = event.currentTarget
          const pending = s.pending
          // Cancel and Back reuse the dialog. Only this exact confirmation
          // can authorize replacement, including inside the storage transaction.
          const current = () =>
            live(s) && dialog.open && confirm.isConnected && s.blocked && s.pending === pending
          if (confirm.disabled || !pending || !current()) return
          confirm.disabled = true
          try {
            const remote = await api.refresh(s, reviewed)
            if (!current()) return
            await serial(s, () => persist(s, remote.snapshot, null, current))
            if (live(s)) leave()
          } catch (e) {
            if (!current()) return
            confirm.disabled = false
            $('#error').textContent = 'Couldn’t reload. Your pending changes were kept.'
          }
        }),
        button('link', 'Cancel', cancel),
      )
    })
  }
  function reviewProtected(s) {
    modal('Unsynced edits')
    const reload = () => reloadAction(s, s.cloud.p, () => reviewProtected(s))
    content.append(
      el(
        'p',
        'muted',
        'Your password changed while edits were waiting to sync. Enter your previous password to save those edits as an encrypted backup. You can import it after reloading.',
      ),
    )
    formAt(
      content,
      input('old', 'Previous password', 'password', 'current-password'),
      'Download backup',
      async (d, f) => {
        const pending = s.pending
        const old = await api.offline(
          s.cloud.email,
          JSON.parse((pending.tail ?? pending).snapshot),
          d.old,
        )
        try {
          if (old.cloud.p.vault !== s.cloud.p.vault || old.cloud.p.owner !== s.cloud.p.owner)
            throw Error('Check this profile.')
          if (!live(s) || !dialog.open || !f.isConnected || pending !== s.pending) return
          const file = await backup.pack(old.entries, s.cloud.p.vault, d.old)
          if (!live(s) || !dialog.open || !f.isConnected || pending !== s.pending) return
          const a = el('a')
          a.href = URL.createObjectURL(new Blob([file], { type: 'application/json' }))
          a.download = 'phooey-pending.json'
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
          modal('Keep the downloaded copy')
          content.append(
            el(
              'p',
              'muted',
              'Verify the file before reloading. You’ll need your previous password to import the backup.',
            ),
            reload(),
            button('link', 'Later', () => dialog.close()),
          )
        } finally {
          dispose(old)
        }
      },
    )
    content.append(
      reload(),
      button('link', 'Later', () => dialog.close()),
      el(
        'p',
        'muted',
        'Reloading replaces this device’s pending edits. Choose Later to keep them here.',
      ),
    )
  }
  const live = (s) => active() === s && withinLease(s)
  // Serialize local transitions only. An upload or download never holds this lock.
  function serial(s, action) {
    const task = (s.localWrites ?? Promise.resolve()).then(() => {
      if (!live(s)) throw Error('Reopen the profile.')
      return action()
    })
    s.localWrites = task.catch(() => {})
    return task
  }
  async function store(s, remote, pending) {
    await persist(s, remote, pending, () => live(s))
    if (!live(s)) return
    s.cloud.p = remote
    s.pending = pending
  }
  function retryNote(s) {
    return (
      (s.pending ? 'Changes saved here. ' : '') +
      'Sync will retry at ' +
      new Date(s.retryAt).toLocaleTimeString() +
      '.'
    )
  }
  function armRetry(s) {
    clearTimeout(s.retry)
    const delay = Math.max(0, s.retryAt - Date.now())
    s.retry = setTimeout(
      () => {
        if (!live(s)) return
        if (Date.now() < s.holdUntil) armRetry(s)
        else void sync(s, true)
      },
      Math.min(delay + 15, 2_147_483_647),
    )
  }
  async function schedule(s, error) {
    if (!live(s)) return
    clearTimeout(s.retry)
    s.attempt = Math.min((s.attempt ?? 0) + 1, 7)
    const backoff = Math.min(90000, 1000 * 2 ** s.attempt) * (0.65 + Math.random() * 0.35)
    const delay = Math.max(error.retryAfter ?? 0, backoff)
    s.retryAt = Date.now() + delay
    s.holdUntil = Date.now() + (error.retryAfter ?? 0)
    let retained = true
    if (error.retryAfter) {
      try {
        s.holdUntil = await deferSync(s, s.holdUntil)
        s.retryAt = Math.max(s.retryAt, s.holdUntil)
      } catch {
        retained = false
      }
    }
    if (!live(s)) return
    if (error.retryAfter)
      notify(retryNote(s) + (retained ? '' : ' Keep this tab open. The retry time could not be saved.'))
    armRetry(s)
  }
  async function review(s) {
    if (!live(s) || !s.pending) return
    try {
      const latest = await api.refresh(s)
      if (live(s)) conflict(s, latest)
    } catch (e) {
      if (!live(s)) return
      if (e.status === 401) {
        leave()
        return
      }
      notify('Reconnect to review. Export your local changes before discarding them.')
    }
  }
  async function sync(s, immediate = false) {
    if (!live(s) || s.busy || s.securityBusy) return
    if (s.previousPassword || s.disconnected || s.blocked) {
      status(s)
      return
    }
    if (Date.now() < (immediate ? s.holdUntil : s.retryAt)) {
      if (immediate && s.holdUntil > Date.now()) notify(retryNote(s))
      return
    }
    clearTimeout(s.retry)
    s.busy = true
    let again = false
    const submitted = s.pending,
      revision = s.revision
    try {
      // A different tab may have received Retry-After since this one opened.
      const deadline = await syncDeadline(s)
      if (!live(s)) return
      if (deadline > Date.now()) {
        s.holdUntil = s.retryAt = deadline
        armRetry(s)
        if (immediate) notify(retryNote(s))
        return
      }
      if (submitted) {
        let latest
        try {
          latest = await api.push(s, submitted)
        } catch (error) {
          // Receipts have a bounded lifetime. Recognize an identical committed
          // ciphertext even after the server retires its original receipt.
          if (![409, 412].includes(error.status) || !live(s)) throw error
          const remote = await api.refresh(s),
            wanted = JSON.parse(submitted.snapshot)
          if (remote.snapshot.version !== wanted.version || remote.snapshot.box !== wanted.box)
            throw error
          latest = remote.snapshot
        }
        await serial(s, async () => {
          if (s.pending?.operation !== submitted.operation) return
          const tail = s.pending.tail
          const ack = s.cloud.p.version > latest.version ? s.cloud.p : latest
          const rest = tail ? { ...tail, base: submitted.snapshot } : null
          await store(s, ack, rest)
          if (!live(s)) return
          if (!rest && ack.version > latest.version) {
            s.entries = api.pendingEntries(s, { snapshot: JSON.stringify(ack) })
            render()
          }
          again = !!rest
        })
      } else {
        const next = await api.refresh(s, s.cloud.p, true)
        if (!live(s)) return
        if (next && !dialog.open && !s.pending) {
          await serial(s, async () => {
            if (s.revision !== revision || s.pending || dialog.open) return
            await store(s, next.snapshot, null)
            if (live(s)) {
              s.entries = next.entries
              render()
            }
          })
        }
      }
      s.offline = false
      s.attempt = 0
      s.retryAt = s.holdUntil = 0
    } catch (e) {
      if (!live(s)) return
      if (e.status === 401 || e.status === 403) {
        leave()
        notify('Sign in again. Pending edits were retained.')
        return
      }
      if (e.stale) {
        s.blocked = true
        notify(e.message)
        return
      }
      if ([409, 412].includes(e.status) && s.pending) {
        s.blocked = true
        try {
          await serial(s, () => store(s, s.cloud.p, { ...s.pending, conflict: true }))
          if (!dialog.open) await review(s)
          else notify('Review your pending changes in Security.')
        } catch (error) {
          if (live(s)) notify(error.message)
        }
      } else if (
        e.status === 429 ||
        e.status >= 500 ||
        e instanceof TypeError ||
        e.name === 'TimeoutError'
      ) {
        s.offline = true
        await schedule(s, e)
      } else {
        s.blocked = true
        notify('Could not verify the update. Reopen your profile. Pending changes are safe.')
      }
    } finally {
      s.busy = false
      status(s)
      if ((again || (!submitted && s.pending)) && live(s)) void sync(s)
    }
  }
  async function edit(s, entries, mergeBase) {
    const before = s.entries
    await serial(s, async () => {
      if (s.securityBusy || s.entries !== before || (!mergeBase && s.blocked))
        throw Error('Reopen this account or review your pending changes in Security.')
      const remote = mergeBase ?? s.cloud.p
      const head = mergeBase ? null : s.pending
      // All later edits are full snapshots. Only the newest unsent successor
      // is needed. The submitted request stays byte-for-byte identical.
      const op = api.stage(s, entries, head ? JSON.parse(head.snapshot) : remote)
      const pending = head ? { ...head, tail: op } : { ...op, base: JSON.stringify(remote) }
      await store(s, remote, pending)
      if (!live(s)) return
      s.entries = entries
      s.blocked = false
      status(s)
      render()
    })
    void sync(s, true)
  }
  function security() {
    const s = active()
    if (!s?.cloud) return
    const c = s.cloud
    modal('Account and security')
    const list = el('div', 'fields')
    content.append(el('p', 'muted', c.email), list)
    if (s.previousPassword) {
      reviewProtected(s)
      return
    }
    if (s.disconnected) {
      list.append(
        el(
          'p',
          'muted',
          'This is your encrypted browser copy. Reconnect and sign in to sync or change security settings.',
        ),
        button('primary', 'Lock and sign in', () => leave()),
      )
      return
    }
    if (s.holdUntil > Date.now()) list.append(el('p', 'muted', retryNote(s)))
    list.append(
      button('plain', s.pending ? 'Review pending changes' : 'Sync now', async () => {
        dialog.close()
        if (s.blocked) await review(s)
        else await sync(s, true)
      }),
    )
    if (!s.pending && !(s.holdUntil > Date.now())) {
      const status = el('p', 'muted', 'Checking recovery…')
      const recovery = el('section', 'fields recovery-group')
      list.append(recovery)
      recovery.append(status)
      void checkRecovery(s, status)
      recovery.append(
        button('plain', 'Set up recovery code', async (event) => {
          const control = event.currentTarget
          if (control.disabled || !list.isConnected) return
          control.disabled = true
          try {
            await verifySession(s, () => setup(s))
          } catch (e) {
            if (list.isConnected)
              $('#error').textContent =
                e instanceof TypeError ? 'Check your connection and try again.' : e.message
          } finally {
            control.disabled = false
          }
        }),
        button('plain', 'Activate a saved code', () => savedActivation(s)),
      )
      list.append(
        button('plain', 'Change password', () => {
          modal('Change password')
          content.append(
            el(
              'p',
              'muted',
              'This signs out other devices and invalidates your recovery code. Set up another one afterward.',
            ),
          )
          formAt(
            content,
            input('current', 'Current password', 'password', 'current-password') + newPassword,
            'Change password',
            async (d, f) => {
              if (active() !== s || s.pending) return
              s.securityBusy = true
              let next,
                record,
                staged = false
              const current = () => live(s) && dialog.open && f.isConnected && !s.pending
              try {
                if (await passwordJournal(c.email))
                  throw Error('Lock and reopen this profile to finish your previous change.')
                record = await api.stagePassword(s, d.current, d.password, current)
                if (!current()) return
                await passwordJournal(c.email, record)
                staged = true
                if (!current()) return
                sessionStorage.removeItem('pa.resume')
                next = await api.finishPassword(record, d.password, current)
              } catch (e) {
                if (staged && active() === s) {
                  // Block local access. The original cookie stays bound to the
                  // encrypted journal. The replacement password must reopen it.
                  s.signedOut = true
                  leave()
                  return
                }
                throw e
              } finally {
                s.securityBusy = false
              }
              if (active() !== s) {
                dispose(next)
                return
              }
              try {
                // This snapshot has been verified against the committed password receipt.
                await persist(s, next.cloud.p, null, () => live(s), true)
                next.revision = s.revision
                next.profile.id = s.profile.id
                await passwordJournal(c.email, record.request.operation)
              } catch {
                dispose(next)
                if (active() !== s) return
                leave()
                notify('Password changed. Reopen this profile with your new password.')
                return
              }
              if (active() !== s) {
                dispose(next)
                return
              }
              if (!live(s)) {
                dispose(next)
                leave()
                return
              }
              next.lease = s.lease
              dispose(s)
              enter(next)
              setup(next, 'Password changed. ')
            },
          )
        }),
      )
    }
    list.append(
      button('plain', 'Signed-in devices', async () => {
        try {
          const { sessions } = await api.call('sessions', {}, c)
          if (!live(s) || !dialog.open || !list.isConnected) return
          modal('Signed-in devices')
          for (const device of sessions) {
            const item = el('div', 'manage'),
              me = device.id === c.session
            item.append(
              el(
                'span',
                '',
                (me ? 'This device' : device.kind === 'web' ? 'Web browser' : 'Apple device') +
                  ' · ' +
                  new Date(device.created).toLocaleString(),
              ),
            )
            if (!me)
              item.append(
                button('link', 'Sign out', async () => {
                  try {
                    await api.call('sessions/revoke', { id: device.id }, c)
                    item.remove()
                  } catch (e) {
                    if (live(s) && dialog.open && item.isConnected) $('#error').textContent = e.message
                  }
                }),
              )
            content.append(item)
          }
        } catch (e) {
          if (live(s) && dialog.open && list.isConnected) $('#error').textContent = e.message
        }
      }),
      button('link', 'Sign out of this browser', () => {
        if (active() !== s) return
        s.signedOut = true
        const result = signOut(c)
        leave()
        notify('Locked. Your encrypted copy stays in this browser.')
        result.then((done) => {
          if (!active() && !done)
            notify('Locked locally. Cloud sign-out is unconfirmed. Reconnect to retry.')
        })
      }),
    )
  }
  const revokePrefix = 'pa.logout.'
  const inProgress = new Set()
  async function submitLogout(ticket) {
    const name = revokePrefix + ticket.session
    if (inProgress.has(name)) return false
    inProgress.add(name)
    try {
      if (ticket.until > Date.now())
        await api.call('logout/pending', {
          session: ticket.session,
          route: ticket.route,
          revoke: ticket.revoke,
        })
      localStorage.removeItem(name)
      return true
    } catch {
      return false
    } finally {
      inProgress.delete(name)
    }
  }
  async function signOut(c) {
    if (!c.revoke) {
      try {
        await api.call('logout', {}, c)
        return true
      } catch {
        return false
      }
    }
    const ticket = { session: c.session, route: c.route, revoke: c.revoke, until: c.until }
    try {
      localStorage.setItem(revokePrefix + c.session, JSON.stringify(ticket))
    } catch {}
    return submitLogout(ticket)
  }
  function flushSignOuts() {
    try {
      for (const key of Object.keys(localStorage).filter((x) => x.startsWith(revokePrefix))) {
        const d = JSON.parse(localStorage.getItem(key))
        if (
          key === revokePrefix + d.session &&
          [d.route, d.session, d.revoke].every((x) => /^[a-f0-9]{64}$/.test(x))
        )
          void submitLogout(d)
      }
    } catch {}
  }
  window.addEventListener('online', flushSignOuts)
  window.addEventListener('pageshow', flushSignOuts)
  setInterval(flushSignOuts, 60000)
  flushSignOuts()
  const channel = new BroadcastChannel('pa-lock')
  let release, heldBy
  function suspend(s, owner) {
    if (owner && heldBy !== owner) return
    if (s) {
      try {
        const record = JSON.parse(sessionStorage.getItem('pa.resume'))
        if (record && record.session === s.cloud.session && withinLease(s))
          sessionStorage.setItem('pa.resume', JSON.stringify({ ...record, ...leaseFields(s) }))
        else sessionStorage.removeItem('pa.resume')
      } catch {}
    }
    if (release) {
      release()
      release = undefined
      heldBy = undefined
    }
  }
  function lock(s) {
    suspend()
    clearTimeout(s.retry)
    try {
      sessionStorage.removeItem('pa.resume')
    } catch {}
    if (!s.peerLocked && invalidate(s.profile.id, s.lease.access))
      channel.postMessage({ profile: s.profile.id, access: s.lease.access })
    if (!s.disconnected && !s.signedOut) void signOut(s.cloud)
  }
  function peerLock(profile, access) {
    const s = active()
    if (!s?.cloud || profile !== s.profile.id || (access && access !== s.lease.access)) return
    s.peerLocked = true
    leave()
  }
  channel.onmessage = ({ data }) => {
    if (typeof data === 'string') peerLock(data)
    else if (data?.access) peerLock(data.profile, data.access)
  }
  window.addEventListener('storage', (e) => {
    const s = active()
    if (!s?.cloud || (e.key !== null && e.key !== lockName(s.profile.id))) return
    if (!matchesAccess(s.profile.id, s.lease.access)) peerLock(s.profile.id)
  })
  const retain = async (id, valid) =>
    new Promise((resolve) => {
      if (!navigator.locks) {
        resolve(false)
        return
      }
      navigator.locks
        .request('pa-tab:' + id, { ifAvailable: true }, (lock) => {
          if (!lock || !valid() || release) {
            resolve(false)
            return
          }
          return new Promise((done) => {
            release = done
            heldBy = id
            resolve(true)
          })
        })
        .catch(() => resolve(false))
    })
  async function remember(s) {
    try {
      localStorage.setItem(
        'pa.profiles',
        JSON.stringify([s.cloud.email, ...accounts().filter((e) => e !== s.cloud.email)]),
      )
    } catch {}
    if (s.disconnected) return
    if (s.resumed) {
      try {
        if (live(s))
          sessionStorage.setItem(
            'pa.resume',
            JSON.stringify({ ...JSON.parse(s.resumed), ...leaseFields(s) }),
          )
      } catch {
        notify('Reloading this tab will require your password.')
      }
      delete s.resumed
      return
    }
    // A password rotation preserves the existing lock and hard deadline.
    // Releasing then immediately reacquiring a Web Lock races its own release.
    const retained = heldBy === s.cloud.session && !!release
    if (!retained) suspend()
    sessionStorage.removeItem('pa.resume')
    try {
      if (!retained && !(await retain(s.cloud.session, () => live(s)))) return
      if (!live(s)) {
        suspend(null, s.cloud.session)
        return
      }
      const sealed = await api.saveResume(s)
      if (live(s))
        sessionStorage.setItem(
          'pa.resume',
          JSON.stringify({ ...JSON.parse(sealed), profile: s.profile.id, ...leaseFields(s) }),
        )
    } catch {
      if (s === active()) notify('Reloading this tab will require your password.')
    }
  }
  async function resume(current) {
    let raw, owner
    try {
      raw = sessionStorage.getItem('pa.resume')
      sessionStorage.removeItem('pa.resume')
      if (!raw || window.opener || performance.getEntriesByType('navigation')[0]?.type !== 'reload')
        return false
      const data = JSON.parse(raw)
      owner = data.session
      if (
        !beginLease({ cloud: data }, data) ||
        !(await retain(data.session, () => current() && matchesAccess(data.profile, data.access)))
      )
        return false
      if (!current()) {
        suspend(null, owner)
        return false
      }
      const { next, sealed } = await api.loadResume(data)
      const expected = await marker(next.cloud.email)
      if (
        expected.id !== data.profile ||
        expected.access !== data.access ||
        (await passwordJournal(next.cloud.email)) ||
        !beginLease(next, data)
      ) {
        discardUnlock(next)
        suspend(null, owner)
        return false
      }
      if (!current()) {
        discardUnlock(next)
        suspend(null, owner)
        return false
      }
      next.resumed = sealed
      next.localProfile = data.profile
      await ready(
        next,
        {
          get isConnected() {
            return current()
          },
        },
        expected,
      )
      return true
    } catch {
      if (owner) suspend(null, owner)
      return false
    }
  }
  return {
    backup,
    readSetupImage,
    confirmLink,
    welcome,
    signIn,
    profiles,
    signup,
    recover,
    sync,
    security,
    edit,
    checkPassword: api.checkPassword,
    remember,
    resume,
    lock,
    suspend,
  }
}

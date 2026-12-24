# Phooey Auth support and service recovery

This is a development runbook. Local tests use fictional accounts and a temporary Worker. Check monitoring, support coverage and the restoration procedure before accepting real vaults.

## First response

Ask for the platform, build, approximate UTC time, action and visible error category. If available, record the random request ID separately. Do not ask for a password, QR image, setup key, code, recovery file, backup, cookie, network trace or screenshot of a vault. Never request access to a person's unlocked device. The support team cannot derive vault keys from the email address.

**When an account stops syncing**, preserve the local profile and pending edits. Check for a network error, service pause, clock issue or a rate-limit deadline. A rejected session needs another sign-in. If the password recently changed, export any older queued copy using its previous password before choosing reload. Confirm the encrypted file can be reopened independently. Clearing site data, deleting the app or removing a device profile can discard the only copy.

**When a message is delayed**, follow the [mail delivery runbook](MAIL.md). Use aggregate delivery counts and Queue health. Do not forward a message or ask the person to read a verification code aloud. A sign-in email alone cannot unlock the vault.

**When codes are rejected**, check automatic time, the selected profile and the service's own enrollment instructions. A fresh code should be generated at copy time. Use a disposable fixture to reproduce any display or timing problem. Suspected exposure of a setup key requires replacing that enrollment with the issuing service.

**When an account may be compromised**, help the owner review sessions and revoke unknown devices from a trusted client. A password change invalidates previous recovery material. Prepare and activate a replacement recovery code. A previously exported file remains readable with its export-time password. Changing a vault password cannot invalidate an exposed service seed.

## Cloud service controls

Configure the [Worker bindings](https://developers.cloudflare.com/workers/configuration/secrets/) under an authorized deployment identity. Keep the Auth environment separate from other products. Set `LOCAL_PREVIEW=0` for the release origin. Set `SERVICE_MODE=active` only when the database and credentials are known to be current. Set `SERVICE_MODE=paused` to suspend public account traffic. A missing or unrecognized release setting fails closed. No browser, user account or request header can enable the service. The Worker checks the mode before routing and the Account object checks it again before dispatch.

Pausing returns 503 for vault reads and writes, signup, login, session changes, recovery and operation checks. Sign-out on a device can still leave a queued revocation. The release must remain paused if authority is uncertain. Static files, the domain association response, cleanup alarms and independent delivery processing are separate. A pause cannot undo requests already admitted or guarantee that a previous deployment has drained.

1. Stop rollout and isolate public traffic first. Record the deployment versions and incident window. Apply the pause uniformly, then verify from each serving environment with a disposable test account. Check that reads, writes and recovery return 503, with no session issued. Account for requests already in progress. Stop Queue consumption separately before taking a forensic copy if mail state matters.
2. Keep the authoritative database intact. Inspect historical state only on an isolated copy with external ingress, mail and outbound bindings disabled. Do not send live traffic to a rewind. Treat stored account metadata, encrypted records and backups as sensitive.
3. Compare owner and vault IDs, epoch, version, ciphertext digest, security revision, current password verifier generation, pending and committed operations, recovery generations and revocations against the last independently trusted state. Check key continuity and client reports. A matching ciphertext digest alone cannot establish current authority. Never use a historical session list, password verifier, consumed recovery slot or earlier operation journal as a source of current authority.
4. If there is no verified current state, remain paused. The preview has no independent revocation ledger that could safely reconstruct lost authority. Preserve access to local copies and encrypted export. Escalate recovery to the security owner. Do not bypass password verification or restore access by email.
5. Reopen only the reconciled current environment. Check that a revoked session fails, a current session reads the expected revision, a queued test edit commits once under replay and conflicts keep both copies. Reconfirm delivery health. Resume traffic gradually with a rollback path to the pause. Keep a redacted timeline and document the final state.

## Abuse controls and data handling

The Worker uses [Cloudflare edge address metadata](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip). Normalize addresses, including IPv4-mapped IPv6, before applying a keyed digest. Do not forward client-controlled address values to this boundary. Review any upstream Worker that can change edge identity. A missing edge identity or required limiter key prevents service.

Each request to an active service increments one shared address counter in a fixed 900-second UTC window. Authentication is admitted through 100 and other service actions through 600. Invalid origins count. Static files do not. A separate canonical account counter allows five combined email requests, ten password exchanges including reauthentication, and twenty public recovery start, prove or commit requests. A signup challenge permits five guesses in ten minutes. A 429 includes the remaining seconds to the next window. Do not encourage repeated manual retries.

[SQLite transactions](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) protect the counters. [Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) remove expired counters, sessions, tickets and delivery records. Check eligibility at use time even when cleanup is delayed. Ordinary write receipts have a 24-hour lifetime. Logical expiration does not imply destruction of backups or platform history.

Before release, verify the logging settings for the Worker, CDN, WAF, mail provider, Queue and clients. Keep bodies, URLs containing private values, network addresses, domains, email, session identifiers and all credentials out of operational logging. Use aggregate status, latency buckets, route class and synthetic request IDs. Verify retention and deletion with each provider. Direct logo catalog requests disclose the client address and embedding origin to Brandfetch. Local tests cannot measure external retention.

## Rehearsal

Run `npm run release` on Node 24. To repeat only these tests after building, run `npm run test:operations`.

- `tests/quotas.mjs` exercises the release bundle with synthetic addresses, concurrent requests, a shared network counter, canonical login identities, recovery limits and absent configuration.
- `tests/retention.mjs` uses temporary subclasses of the built objects to seed expiring records, invoke real scheduled alarms and check the retained rows. No test endpoint is included in the app.
- `tests/maintenance.mjs` copies a stopped disposable database, revokes a session on the current database and checks both lists directly in read-only SQLite. It exercises paused and invalid modes on the historical copy. It then verifies offline backup access, resumes only the current database and retries a queued write twice.

The rehearsal tests application behavior. A separately authorized infrastructure exercise still needs to verify access control, deployment propagation, in-flight writes, backup custody, provider restore procedures, monitoring and recovery time.

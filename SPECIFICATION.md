# phooey! auth

Product and technical specification · Version 1.4 · Proposed for implementation

**Sign in with a password. Unlock a downloaded vault with Face ID or Touch ID if you choose.** Switch between personal and work profiles, copy a fresh code in one tap, or use iOS AutoFill. A local iPhone or iPad profile works entirely offline without an account.

### Engineering and delivery

- [A. Product decisions](#a-product-decisions)
- [B. Brand and everyday use](#b-brand-and-everyday-use)
- [C. Cloudflare deployment](#c-cloudflare-deployment)
- [D. End-to-end encryption](#d-end-to-end-encryption)
- [E. Identity and access](#e-identity-and-access)
- [F. Profiles, local state and sync](#f-profiles-local-state-and-sync)
- [G. AutoFill and browser integration](#g-autofill-and-browser-integration)
- [H. Security changes and recovery](#h-security-changes-and-recovery)
- [I. Portability and compatibility](#i-portability-and-compatibility)
- [J. API, abuse controls and operations](#j-api-abuse-controls-and-operations)
- [K. Build sequence and release evidence](#k-build-sequence-and-release-evidence)

### Detailed requirements

- [1. Product surfaces](#1-product-surfaces)
- [2. Profiles](#2-profiles)
- [3. Cloud access](#3-cloud-access)
- [4. Locks and sessions](#4-locks-and-sessions)
- [5. Accounts and codes](#5-accounts-and-codes)
- [6. Imports and exports](#6-imports-and-exports)
- [7. Offline use and sync](#7-offline-use-and-sync)
- [8. Recovery](#8-recovery)
- [9. AutoFill](#9-autofill)
- [10. Trust and usability](#10-trust-and-usability)
- [11. Release acceptance](#11-release-acceptance)


## A. Product decisions

Build a standalone TOTP authenticator for people who use more than one identity on the same device. The core test is a person with two logins at the same service who needs to finish signing in, confidently, in seconds.

| Decision | Commitment |
| --- | --- |
| Product | Use **phooey! auth** on the wordmark, **Phooey Auth** for the app name and spoken label. Ship an independent repository, Apple targets, web app, public site and two browser packages. |
| Cloud sign-in | Verify the email at signup. Every cloud account requires a password of at least 15 characters when created. Enter it once to sign in and unlock. Offer optional device unlock separately for each profile on each iPhone or iPad. |
| Account switching | One verified identity owns one synced vault. A device may hold many independent cloud and local profiles. The profile switcher is reachable before and after unlock. No combined search or combined codes screen. |
| Availability | Save encrypted data locally first. Generating, copying and configured Apple AutoFill need no cloud round trip. A first cloud download, cloud sign-in and security changes need a network. |
| Protection | Follow Ente Auth’s password → master key → Auth key → encrypted entry hierarchy. Keep keys and TOTP generation on the clients. Keep one activated recovery code as an independent way back in. |
| Cloud | Cloudflare Workers serve two isolated origins. One SQLite-backed Durable Object owns all mutable state for one account. Conditional commits protect security changes and whole-vault sync. |
| Distribution | Standalone web app, iOS and iPadOS 18+ preview, manually installed Chrome and Firefox extensions. Browser extensions connect to one unlocked Phooey Auth web tab in their window. |
| Portability | Preserve standard TOTP links. Retain prior formats as isolated reader and migration contracts. Require independent fixtures before claiming compatibility. |

### How to use this specification

Sections A–K define engineering decisions and platform behavior. Sections 1–11 define the product requirements and 27 release tests for this revision. Each release test has an owner in section K. If a platform limitation prevents an acceptance condition, record the gap and withhold that claim until it passes. This is a design for a new implementation. No previous Authenticator code, live data, credentials or deployments are assumed.

**Two decisions need explicit visibility.** The preview retains the requested scope with no cloud deletion feature. Before public App Store submission, add deletion initiation under Settings → Account, because the app supports account creation. Apple permits a direct link to a dedicated completion flow. Require fresh identity verification, offer export, confirm the account, revoke sessions, remove live state and describe backup expiry. Do not imply local removal deletes the account. See [Apple guideline 5.1.1(v)](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion).

The brief names three legacy formats without supplying their byte layouts or test files. Designing the new product can proceed independently. The compatibility suite in section I requires synthetic samples and format documentation, including proof of access to any old app container or cloud data for in-place migrations. No implicit migration of Finance identities is permitted.

## B. Brand and everyday use

Use the original lowercase **phooey!** artwork with its joined o’s and curled y. Add a separate lowercase **auth** in Nunito Black. Use the portfolio’s Mist and Midnight themes. Keep the finance products out of navigation, billing, identity, legal onboarding and outbound email. The public site can show fictional credentials. Production vaults always start empty.

### Navigation and first use

At getauth.phooey.foo, show **Get started** and **Sign in** with a separate **Open Phooey** shortcut. Use the destinations in section 1. An installed web app starts at the profile selector or welcome. Explicit signup, sign-in and recovery links always open the requested action. Put a link back to the public site on access screens. Keep the return URL fixed.

On iOS, offer **Use on this device**, **Sign in**, **Create account** and **Restore backup**. Show email and password together on the sign-in page. Keep signup mounted when the user switches apps for an email code. Confirm leaving a pending signup. A device-only profile can reach its first code without email, a vault password or a network. From the first empty vault, make **Add account** the main action and **Import accounts** secondary. Keep **Add profile** in the switcher. Settings show the current profile name and, for cloud profiles, the verified email above every security action.

### Two logins at the same service

Maya has a personal account and a work account at Northstar. She opens **Work** from the profile button, verifies with Face ID and taps the Northstar digits. The row briefly says **Copied**. The clipboard contains digits only. The profile button still says **Work · Synced**. To switch back, she opens that button, selects **Personal**, and sees its own access screen. No results from Work appear during the transition.

| Surface | Layout and behavior |
| --- | --- |
| iPhone | Keep the profile switcher, sync status, More and Add above search and All codes / Favorites. Tap a row to copy. Show a small star only on favorites. Swipe or hold for Favorite, Edit and Remove. Put Manage accounts in More for people who prefer taps and provide equivalent accessibility actions. Keep one sheet open at a time. |
| iPad and desktop web | Place profile switching, All codes, Favorites and Settings in the leading sidebar. Keep search, match count on web and Add above the list. Collapse the sidebar at narrow widths. Avoid permanent panels that expose setup keys. |
| Locked view | Show profile identity, local or cloud status, allowed unlock actions, switcher and recovery where applicable. Never show entry names, counts or codes. Use a distinguishing email or local device marker for identical profile names. |
| AutoFill | Show the requested domain, profile and matching label. Ask for authentication each time. A specific suggestion opens only that item. Offer an explicit cancel action. |
| Extension | Show the current profile and web status, then the exact HTTPS host. Show matching rows first. A row copies with confirmation. Offer Fill on eligible matches. Include a profile chooser, lock, refresh and a link to the web app. |

### Visual and accessibility tokens

| Role | Mist | Midnight | Use |
| --- | --- | --- | --- |
| Canvas and paper | #F2F6FA / #FBFDFF | #121526 / #21253A | Underlay and code list |
| Headings and body | #24344A / #253241 | #F7F7FE / #E9EDFF | Wordmark, labels, codes |
| Secondary and rule | #536173 / #D3DDE8 | #BAC4DD / #32394E | Time, status, separators |
| Brand accent | #789BBC | #AAACFF | Wordmark accent. Keep each timer text-only. |
| Action | #315B86 | #C1C3FF | Mist uses a dark blue button with white text. Midnight uses navy text on a pale button. |

On web, self-host Nunito Black for display and DM Sans for text. Use 16 px body, 24–30 px tabular digits, 8 px spacing increments and 12 px containers. On Apple platforms use native SwiftUI controls, SF body text, Dynamic Type and monospaced digits. Aim for 44 × 44 pt or larger touch targets. Move long labels or codes onto their own line. Test 320 px widths, 200% zoom, large type, dark appearance, increased contrast, reduced motion, keyboard, VoiceOver and Switch Control. Keep normal text at 4.5:1 contrast or higher. Never announce the countdown every second. Read remaining time on focus and announce a copy result once. These are product design choices informed by [Apple accessibility guidance](https://developer.apple.com/design/human-interface-guidelines/accessibility).

**Two list sizes.** Start with Spacious on iPhone, with grouped digits below the login. Compact aligns codes on the right. Follow system appearance on Apple devices. Keep the sun or moon button on the web and extension. Default to Compact on desktop web and Spacious on narrow screens. Use a four-arrow button beside search, pointing inward to tighten spacing or outward to loosen it. Name the action accessibly and save the spacing preference locally. Switch to a stacked row if a label, eight digits or a three-digit countdown would collide. Use hairline separators on a single background.

**Quiet controls.** Keep the exclamation mark in the wordmark. Show remaining seconds as plain text beside each code. Keep the digits stable through rollover. On web, keep row actions visible and keyboard accessible. Tap or click anywhere in the row to copy fresh digits, including the logo, service label and timer. Animate a checkmark and Copied only after a successful copy. Keep the row height stable. Report a clipboard failure instead of showing success. Use a 140 ms ease-out fade with an instant alternative for reduced motion. Reserve warning colors for failures.

### Copy people can act on

| Situation | Message | Action |
| --- | --- | --- |
| Local creation | “Only on this device. Save an encrypted backup before you replace or reset it.” | Export backup |
| Offline cloud edit | “Saved on this device. We’ll sync when you reconnect.” | Try again |
| Conflict | “This vault also changed on another device. Save your edits before you load the cloud copy.” | Export my copy · Review cloud copy |
| Device unlock canceled | “Your vault is still locked.” | Try again · Use password |
| Forgotten password | “Use your saved recovery code to set a new password. Email alone can’t unlock your vault.” | Recover account |
| Exact domain missing | “No accounts approved for login.example.com. Add that exact domain in Phooey Auth.” | Cancel |
| Clock issue | “Codes being rejected? Check automatic date and time on this device.” | Show help |

## C. Cloudflare deployment

Use a dedicated Cloudflare account or an isolated project with its own API tokens, namespaces, build pipeline, secrets, deployment roles and budgets. Domain ownership may be shared. Never consume a parent-domain cookie, accept a Finance session, embed an app in a sibling site or point production clients at a shared identity provider. Allocate distinct preview and production hosts, associated domains, Apple app groups and signing credentials.

| Component | Authority and boundary |
| --- | --- |
| getauth.phooey.foo | Public Worker with Static Assets only. Help, feature tour, download links, checksums, extension instructions, source and notices. No API binding, credentials, authenticated fetches or shared service worker. |
| auth.phooey.foo | App Worker serves versioned web assets, manifest, universal links and the same-origin /v1 API. Route API and association paths before the SPA fallback. No cached account HTML, challenges, redirects or API responses. |
| AccountDO | Internal RPC only. One deterministic object per normalized email. Handles signup challenges even before account creation, identity, login proofs, sessions, vault, recovery, security operations and account limits. SQLite is the only authority for these records. |
| NetworkLimitDO | Separate object per keyed digest of the trusted client address. Maintains an atomic fixed-window counter across routes and edge locations. Receives no account or vault payload. |
| Email Sending | Restricted sender binding for Auth transactional mail. Paid plan for arbitrary recipients. HTML and plain text, no link tracking, remote pixels or third-party templates. Process delivery failure events with message-ID matching. |
| Clients | SwiftUI app and AuthenticationServices extension, TypeScript web app, two Manifest V3 packages. A versioned Rust library supplies parsing, TOTP, crypto and validation through Swift bindings and packaged WASM. No remotely loaded crypto. |

### Why one account owns the commit

The security rules require revoking other sessions, rotating access methods, consuming a recovery code and publishing the current vault together. Co-locate those records in the same object and use **ctx.storage.transactionSync**. Run proof verification and body hashing before entry, then re-read the challenge, operation state, session, authority, time and versions inside the transaction. Never await email or another service in a transaction. A partial operation rolls back. Use bound SQL parameters, constructor-only schema migrations and alarms for expiry cleanup. Expiration checks also run on access.

A 2,000,000-character base64 payload decodes to at most 1,500,000 bytes. Store ciphertext as a binary value in its own row with a small header. Keep receipts and metadata separate. Enforce both the wire cap and decoded byte cap before allocation. This fits the documented [SQLite object limits](https://developers.cloudflare.com/durable-objects/platform/limits/). Keep the vault out of KV, D1, R2 and CDN caches. Each edit uploads one snapshot, so budget for bandwidth and test the largest allowed vault over a slow connection. Coalesce edits while preserving order. In this design the service sees changes to the entire snapshot without a separate server record identifying each entry.

### Routing, ownership and stored records

The edge derives an opaque routing value using a keyed digest of the canonical email. Keep the routing key stable, backed up, versioned and separate from rate-limit secrets. Provision one random account UUID at signup and one immutable vault UUID. Recovery codes and opaque session handles carry a versioned routing locator. Routing alone confers no authority. Every request must prove ownership inside the selected object, including account incarnation, credential binding and operation purpose. A recreated email receives new UUIDs.

| Logical SQLite table | Required data and invariants |
| --- | --- |
| account | Singleton accountId, canonical email, vaultId, createdAt, securityRevision, keyEpoch, public vault authorization key, required SRP parameters and verifier. Presence blocks another signup. |
| vault | Singleton version, opaque bytes, digest, committed operation ID and time. No clear entry list, labels, favorites or sites. Empty vault is a valid authenticated payload. |
| password_wrap | Exactly one current wrapped master key per cloud account. Store suite, key epoch, derivation parameters, random salt, nonce and ciphertext. Device unlock keys never reach Cloudflare. |
| sessions | Random session ID, token digest, type, issue / recent-auth / absolute-expiry times, coarse device label and revocation. Maximum ten live sessions. |
| challenge | Purpose, registration session, nonce or keyed code digest, subject, attempts, deadline, delivery status, consumed flag. One successful completion. |
| recovery | Active slot ID, verification public key, wrapped master key, generation and status. Prepared records store public binding only. Consumption and cancellation receipts survive retries. |
| operations | Unique operation ID, subject, request digest, outcome, resulting versions and optional client-sealed response. Never log replay tokens. Expire sensitive responses no later than session expiry. |
| limits | Window start, action and count. Store network counts outside the account. Remove expired data with an alarm. |

### Email events and untrusted input

Run a dedicated event consumer with no vault read privileges. Use a separate short-lived delivery registry keyed by provider message ID to correlate events with the opaque account locator and delivery generation. This registry can be a SQLite Durable Object per message. It handles the race where the event arrives before send completion. The account object alone decides challenge validity and never accepts delivery status supplied by a client. Suppress raw event logging. Use the [Email Sending limits](https://developers.cloudflare.com/email-service/platform/limits/) for production capacity and test the provider failure paths before public signup.

### Deployment and operating costs

Use Cloudflare CLI 1.x, typed cloudflare.config.ts, the Cloudflare Vite plugin, generated binding types, strict TypeScript and Cloudflare lint rules. Pin compatibility dates and dependency versions. Build web, API and native clients from reviewed tags. Staging uses fake inboxes and synthetic secrets. Validate routing, association files, DNS, sending authorization, SPF, DKIM, DMARC, limits and alert thresholds before release. Use expand-first schema changes and support the previous client version through rollout. Never roll a live account back to a pre-revocation security state.

For sizing, count static visits separately from Worker requests, both object calls per protected request, SQL reads and writes, storage, duration and transactional emails. One continuously open 15-minute web session generates about 30 validation polls before other activity. Load-test NAT-heavy traffic and large edits. Alert on throttling, delivery failures, storage pressure and unexpected spend. Review [Workers assets](https://developers.cloudflare.com/workers/static-assets/), [object transactions](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Email Sending](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) and [Cloudflare CLI](https://developers.cloudflare.com/cf/) before provisioning.

## D. End-to-end encryption

**Only a client with a working unlock method can read the vault.** TLS protects requests in transit. Encryption starts before any vault write to disk or network. The service can deliver encrypted data, refuse requests and see necessary metadata. It never needs a website seed, generated TOTP, password, unwrapped key, device unlock key or recovery secret. The website that issued the setup key already knows its own secret.

### Keys and data flow

```text
Password → Argon2id → password key ────────┐
Activated code → recovery key ─────────────┼→ Master key
Optional device unlock → local key ────────┘      │
                                                  ▼
                                               Auth key
                                                  │
                                                  ▼
                                          Verified entries
                                                  │
                                                  ▼
                                    Setup key + time → code
```

The cloud service holds a password-protected copy of the master key and, after activation, a recovery copy. Each enrolled Apple device keeps its own additional encrypted copy locally. Face ID or Touch ID authorizes Keychain access. No biometric data enters key derivation, sync or backup.

| Material | Creation and protection |
| --- | --- |
| Master key | Client generates 32 random bytes. Each allowed method wraps the same master independently. A local-only profile uses a device-protected random key, with no server or password dependency. |
| Auth data key | A second random 32-byte key encrypted under the master. Use it for a fresh authenticated stream per entry. Keep the wrapped Auth key in the snapshot. |
| Password | Derive a 32-byte key on the device with Argon2id v1.3, independent 16-byte random salt and versioned memory, iterations and parallelism. Never send it. Derive an independent SRP login secret using the standard library KDF and a fixed login context. |
| Recovery | A new random 32-byte secret for every preparation. Derive independent wrapping and proof keys with labeled HKDF contexts. Store only the active encrypted master, public verification material and generation. |
| Device access | One per-profile local wrap bound to the profile and key epoch. Store access keys in Keychain with a device-only accessibility class. When device unlock is enabled, require owner authentication for each use of the local key. |
| Vault authorization | Generate a client Ed25519 key pair. Protect the private key under the master, keep the public key on the account. Require an unlocked client signature on writes and sensitive changes in addition to the appropriate signed-in session. |

Use audited implementations of **Secretbox (XSalsa20 + Poly1305)** for key wraps and **Secretstream (XChaCha20 + Poly1305)** for entry data. Create an independent random 24-byte nonce per Secretbox operation and a new stream per entry. Require exactly one final message and no trailing bytes for each new entry format. Use operating system randomness, including Web Crypto for WASM. Never implement cipher primitives, randomness or password protocols by hand.

**KDF feasibility gate.** Start tests with the memory-constrained Argon2id profile in [RFC 9106 §4](https://www.rfc-editor.org/rfc/rfc9106.html#section-4), 64 MiB, three iterations, four lanes, 32-byte output. Use a compatible implementation on all clients. Measure peak memory, time and termination in the credential provider, browser and oldest supported devices. The extension has a separate memory budget. Test a cold extension launch after reboot and first device unlock, with no process or network available to assist. Do not silently reduce costs, assume a desktop setting works, or ship password-based unlock in the OTP provider before physical-device tests pass. If necessary, evaluate a separately reviewed, device-bound local password unlock path enrolled during app unlock. Keep the portable password envelope unchanged.

### Versioned snapshot contract

| Layer | Data |
| --- | --- |
| Clear routing header | format, suite, accountId, vaultId, keyEpoch, targetVersion, operationId and byte length. No profile nickname, count or issuer index. |
| Master-protected records | Wrapped Auth key, encrypted signing key and contexts. Bind purpose, owner, vault, epoch, wrapper type and slot identity inside each Secretbox plaintext and verify after opening. |
| Encrypted records | Each entry contains schema, vaultId, random entry UUID, issuer, account, canonical Base32 seed, algorithm, digit count, period, exact domains, favorite and lastChanged. Bind identity and context during encryption. |
| Collection | Package the records inside a single authenticated encrypted container under a separate master-derived subkey. Cover ordered entries, IDs, count, expected header and version. This hides boundaries and detects missing or substituted items. |
| Write proof | Sign the canonical operation, scope, expected versions, payload digest, method changes, challenge when applicable and request ID. Verify the signature, expected account and version before adopting a snapshot. |

Specify canonical UTF-8 JSON using [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), integer Unix milliseconds, bounded safe integers and unpadded base64url for new binary fields. Pack the inner container in a compact binary representation with a frozen deterministic schema to avoid nested base64 expansion. Cap the final encoded payload at 2,000,000 characters including all encrypted records and inner overhead. Reject duplicate keys, unknown suites, unsupported versions, malformed encodings, invalid KDF ranges and duplicate entry IDs. Treat the cap and 3,000-entry maximum as simultaneous limits.

On every read, validate lengths and supported algorithms before costly work. Open, authenticate, validate the entire schema and compare the authenticated identity to the requested profile before publishing any content. Preserve the previous good copy on failure. Keep a high-water version locally and refuse silent rollback. A first device cannot independently prove server freshness. An actively compromised web deployment or an unlocked compromised device can capture data. Signed releases, CSP and device protections reduce risk but cannot eliminate that trust.

### What changes from Ente

The design follows Ente’s [key generation](https://github.com/ente/ente/blob/9bea028e88f72d924a021e1cb29d3ba2bd789cd5/rust/crates/accounts/src/auth/key_gen.rs#L36-L75), [Auth key handling](https://github.com/ente/ente/blob/9bea028e88f72d924a021e1cb29d3ba2bd789cd5/mobile/apps/auth/lib/services/authenticator_service.dart#L295-L325) and [entry encryption](https://github.com/ente/ente_crypto_dart/blob/b3f17aac6973b630aff663e4d9f7c6ee92334a62/lib/src/crypto_util.dart#L107-L130). Phooey adds a whole-vault commit, optional device-local unlock, one-use recovery, write authorization and key rotation. It does not retain a recoverable copy of a recovery secret. There is no Ente dependency or claim of file compatibility.

For password changes and successful recovery, rotate the master, Auth key and signing pair, verify the new snapshot locally and re-encrypt every current entry. At this vault size, the extra work is justified by revoking old unlock methods for future data. Simply deleting old slots would leave retained keys useful. No rotation erases seeds already copied, old backups or downloaded offline snapshots. Re-enroll a compromised seed at its website.

The new envelope and authorization protocol require cross-platform test vectors and independent review. Consult [Secretbox](https://doc.libsodium.org/secret-key_cryptography/secretbox), [Secretstream](https://doc.libsodium.org/secret-key_cryptography/secretstream), [HKDF](https://www.rfc-editor.org/rfc/rfc5869.html) and [Ed25519](https://www.rfc-editor.org/rfc/rfc8032).

## E. Identity and access

### Signup and verification

1. Trim and validate the email once on both sides. Use the same case-insensitive canonicalization everywhere. Do not collapse provider-specific dots or plus tags. Reject over 254 characters. Compute the account route before accessing mutable state.
2. Reserve a new delivery generation and charge send limits. Generate a uniform six-digit string, including leading zeros. Persist a keyed digest, attempt budget and expiry with state **sending**. Never persist the readable value outside the delivery operation.
3. Send one selectable code in HTML and text through the restricted binding. Match the provider message ID and generation. Enable verification only on confirmed successful delivery status. Support retry on delay, rejection or failure. Treat late failure events as invalidation of the matching unspent challenge. Handle duplicate, out-of-order and early events. Never activate an older generation. Configure an authenticated, idempotent Cloudflare event consumer. Route by a short-lived message ID mapping with an opaque locator, retain early unmatched events until correlation and purge on expiry. See [Cloudflare email events](https://developers.cloudflare.com/email-service/platform/changelog/).
4. Consume an attempt in the account transaction. Close after five wrong guesses or ten minutes. Success issues a registration capability for 15 minutes, one account and one successful use. Only then direct an existing owner to sign in. Enforce create-if-absent again at commit.
5. Ask for a new password and confirmation. Locally create the SRP verifier, password wrapper, signed empty vault and owner proof. Check the wrapper opens the same master key before sending the registration request. Commit all required records and one session atomically. Leave the client unlocked and discard the password.
6. Offer recovery setup. On iPhone and iPad, separately offer **Use Face ID** or **Use Touch ID** where available, explain the device passcode fallback and include **Not now**. Either choice can proceed to Add account or Import accounts.

### One password, two jobs

Use a reviewed SRP-6a client and server library with pinned compatible parameters, mutual proof checking, fresh ephemeral values and independent verifier salt. The password-derived login secret is separate from the wrapping key. Use an immutable opaque user identifier as the SRP identity. Freeze the library profile, encoding, group, hash and transcripts across Rust, WASM and Workers before enabling signups. Do not implement a custom exchange. The [Ente login separation](https://github.com/ente/ente/blob/9bea028e88f72d924a021e1cb29d3ba2bd789cd5/rust/crates/accounts/src/auth/api.rs#L45-L108) is the reference.

Return a uniform challenge shape for missing accounts. On proof success, verify the server proof, establish the session and decrypt the password slot locally using the same input. A verified session that cannot open the password wrapper stays locked. Bind every SRP challenge to its purpose, account and pending session. Consume it once and reject incomplete exchanges after five minutes. Keep exact password bytes stable and never trim or case-fold passwords. A verifier-only server cannot independently inspect password length.

### Password policy

Require at least **15 characters** for a new cloud password at signup, migration, change and recovery. Count Unicode code points consistently on web and Apple clients. Require matching confirmation. Allow spaces, long passphrases, password managers, generated passwords and paste. Support at least 64 characters. Use a local common-password blocklist and avoid mandatory character combinations. Apply the new minimum when creating a password, never when checking an existing password or opening an older backup. See [NIST password guidance](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/).

Use new-password and current-password field semantics on web and the corresponding native text content types. Keep the sign-in form separate from the code provider. Phooey Auth provides verification codes to other apps. It never offers to save their passwords.

### Optional Apple device unlock

- **Enroll.** After a successful password unlock, require a configured device passcode, explicit opt-in and fresh device-owner verification. Generate a random device key and wrap this profile’s master key locally. Bind the wrapper to the account, profile, vault and key epoch. Never store the account password or the Argon2id result for convenience.
- **Protect.** Use a non-synchronizing Keychain item with kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly and userPresence. Give only the main app and its OTP provider access to the required item. Include a Face ID usage description. Explain that anyone who knows the device passcode can use the fallback. See [Apple Keychain user presence](https://developer.apple.com/documentation/security/secaccesscontrolcreateflags/userpresence).
- **Unlock.** Use a fresh LAContext per unlock or fill request. Check the profile and epoch before releasing anything. Failure or cancellation keeps the vault closed. Offer a deliberate password retry. If a device key is missing or invalid, remove the stale binding and offer enrollment after the next password unlock. Never require biometric enrollment to use a cloud vault.
- **Disable.** Turning off device unlock invalidates outstanding requests and deletes the selected profile’s device key and local wrapper. Signing out or removing a profile also clears them. A successful password change, recovery or newly detected key epoch requires fresh enrollment. A normal lock preserves enrollment and requires a new verification.
- **Boundary.** Device authentication opens a cached copy. It cannot create a cloud session, renew an expired session, change the password, activate recovery or open an export. A valid existing cloud session may still sync after local unlock.

### Existing email links

Keep previously supported email links as a compatibility step only. Confirm redemption with a POST on the exact Auth origin, expire after 15 minutes, allow one use, strip the token from browser history immediately and avoid referrer leakage. Use narrowly scoped universal links and [Apple associated domains](https://developer.apple.com/documentation/xcode/configuring-an-associated-domain). The link can identify the pending account. It cannot establish a vault session, count as fresh password verification, reset the password or release a key. Require password sign-in or the separate recovery process.

### Session isolation and locking

| Surface | Required enforcement |
| --- | --- |
| Web | One opaque, rotating host-only HttpOnly Secure SameSite=Strict cookie per saved profile with an unguessable suffix and Path=/. Bind to the matching profile handle and CSRF proof. Reject mismatched origins, multiple candidates, sibling cookies and wildcard CORS. Never store a bearer token in localStorage. Expire at 15 minutes from session creation. |
| Web tab | Unlock expires at the earlier of unlock + 15 minutes and session expiry. Check before every reveal, every 30 seconds, on focus, pageshow and visibility return. No activity renewal. Manual lock or switch destroys saved resume material and broadcasts a profile-scoped invalidation. |
| Refresh | Store only a sealed tab capsule and random resume handle in sessionStorage. Keep a complementary random wrapping share behind the valid session and profile. Server never gets the client share or capsule. On verified same-tab reload rotate the one-use handle without extending expiry. Reject copied, restored, unverifiable or concurrently held state. Use no-opener, a tab lock and reload-only navigation checks. Treat [sessionStorage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage) as potentially copied into another tab. Fail closed on browser ambiguity. |
| Native | Per-profile Keychain cloud session with a 30-day hard cap. Obscure the app and every sheet while inactive. Lock on background, manual lock or five minutes idle. Verify the owner freshly for remembered unlock after explicit password opt-in. Cancel leaves it closed. |
| Device only | Hide and Show are a device privacy control. On Apple, conceal on inactivity and background. Reopen on an unlocked device under the local policy. AutoFill always requires independent owner verification. |

A session can authorize cloud calls while the local UI is locked. A cached local unlock can work while the session is expired. Keep those states separate. An explicit online rejection locks the affected session and prevents automatic offline fallback. Offline access to an existing copy is not remote revocation. For an already loaded web app, a deliberate password unlock during genuine transport failure creates a new local-only deadline of at most 15 minutes. Do not extend an open session or restore it offline on refresh.

Check the database on every authenticated request. Cap sessions at ten by expiring the oldest in the creation transaction. Show newest first. Require a server-recorded password authentication within five minutes for password changes and recovery activation. Count completed password signup, change or recovery as fresh when the new verifier is committed. A device check never advances this timestamp. Fresh SRP password proof may reauthenticate the current session without moving its hard expiry. Sign-out locks and retains ciphertext. If offline, remove local access immediately and disclose that server revocation is unconfirmed. Use a revocation-only pending capability for retry. Remote revocation does not remove existing downloads.

## F. Profiles, local state and sync

### An account switch is a security boundary

Use a random device profile UUID independent of the account, vault and imported snapshot IDs. A unique local index maps a cloud account UUID to one profile. A second sign-in reuses it and preserves pending edits. A local profile defaults to Personal and accepts 1–40 nonblank characters. Cloud name defaults to the email prefix. Restore always allocates a new local profile, even for identical files. Never resolve a destination using the display name.

1. Increase a generation counter synchronously on lock, dismissal, removal or switch. Overlay sensitive views before transition. Cancel tasks, clear queries, active QR data, copied feedback, sheets, decrypted caches, credential prompts and web resume grants. Remove a pasteboard item only if the app still owns that same item.
2. Capture profileId, generation, taskId, localRevision and keyEpoch at operation start. Recheck before every render, file write, clipboard action, paste, AutoFill response and activation. Ensure the last check and dispatch share the same serialized UI boundary. Cancellation alone is insufficient.
3. Persist cloud results only through a transaction scoped to the original profile and expected versions. A committed upload may outlive a view. Reconcile its receipt next time that profile opens. A removed profile has a tombstone, preventing a delayed callback from recreating it.
4. Select the destination and evaluate its own unlock rules. A switch from an unlocked cloud profile never carries access into another. Removing the last profile returns to welcome. A local profile removal confirmation explicitly warns that an unbacked copy can disappear permanently.

### Device persistence

| Store | Data and protection |
| --- | --- |
| Profile registry | Random IDs, type, local display identity, cloud identity mapping, availability and generation. Protect at rest with device or browser storage controls. No seeds or code preview. |
| Local snapshot | Encrypted bytes, epoch, password wrapper for cloud profiles, localRevision, last acknowledged version and digest, pending snapshot and in-flight receipt. Write in one SQLite or IndexedDB transaction. |
| Apple shared container | App Group database with complete file protection, including journal and temporary files. Shared Keychain group limited to the app and provider for required local wrappers. Keep cloud bearer sessions and recovery attempts app-only. Exclude device-bound material from device backup. |
| Web | IndexedDB for encrypted snapshots, unique owner index and operations. Protect older local profiles with a nonextractable, origin-bound Web Crypto key after successful migration. A user clearing browser data may lose the only local copy. |
| Recovery journal | Store an encrypted operation record and device-bound key separately. Include immutable request, digest, operation ID, scoped retry capability and client response key. Never persist readable passwords or recovery codes. |

### Local-first state machine

| State | Trigger | Transition |
| --- | --- | --- |
| Clean | Edit | Validate the full candidate and limits. Encrypt first. Compare local revision and insert or update atomically. Mark dirty only after storage succeeds. |
| Dirty | Sync | Freeze the exact ciphertext, digest, submitted revision and operation ID. Send with the last cloud version and key epoch. Continue accepting newer edits locally. |
| Uploading | Success or lost reply | Acknowledge only the submitted revision. Query the receipt or compare the exact stored digest on retry. Rebase any later local revision onto the acknowledged version and retry with a new operation ID. |
| Clean | Pull | Fetch conditionally. Stage, verify, decrypt and validate. Adopt only if profile, epoch and local revision remain current and no edit is pending. |
| Any | Local revision mismatch | Reject stale save, including first creation in two tabs. Preserve the winning revision. Ask the user to reopen. |
| Dirty | Different cloud version | Freeze a conflict. Keep both copies. Disable password changes and recovery activation. Offer local export and explicit reload. Never silently merge. |
| Conflict | Discard confirmed | Retrieve and validate the latest cloud copy with the appropriate credential first. Compare local revision again, replace atomically, clear pending state and lock. On cancellation or failure preserve the original. |

Keep the exact submitted bytes until acknowledgement. New edits during a transfer are distinct from the immutable request. If the epoch changed, keep the prior encrypted copy and its password wrapper for pending work, clear obsolete remembered access and require the prior password to export that copy. Authenticate the new epoch independently before adopting it. Never upload an old-epoch snapshot over new credentials. Ordinary sync has no fields for modifying wrappers or sessions.

Retry on edit and unlock, on iOS foreground and network return, and on manual request. Back off with jitter on network failures and 5xx. Honor Retry-After. Do not retry rejected credentials or conflicts automatically. Local-only generators, copy and AutoFill must never wait on reachability. While a security transaction is in flight, freeze writes to that profile, persist a restart-safe operation and resolve its status before allowing another change.

## G. AutoFill and browser integration

### Exact website permission

Convert each comma-separated value to a trimmed lowercase ASCII hostname. Reject invalid labels, empty components, trailing dots, leading or trailing hyphens, embedded Unicode, schemes, paths, ports, wildcard forms, IPs and bare local names. Limit each label to 63 characters, total to 253, with a 2–63 letter suffix. Deduplicate, cap at 20 and reject the whole edit on error. Clearing all entries revokes site permission. Parse requested URLs with the platform URL library and compare the normalized host for equality. Never infer a permission from an issuer alias, email or logo.

| Approved domain | Request | Outcome |
| --- | --- | --- |
| example.com | https://example.com/login | Eligible after user interaction and current-record verification |
| example.com | https://login.example.com | Deny. Add that exact hostname separately. |
| example.com | https://example.com.evil.test | Deny |
| example.com | http://example.com | Browser Fill unavailable. Copy remains available. |
| No domains | Apple list without site or selected identity | Permit manual choice only after profile authentication. An invalid or unsupported supplied identifier is never “no site.” |

### Apple credential provider

Build an **ASCredentialProviderViewController** extension with the AutoFill Credential Provider entitlement and **ProvidesOneTimeCodes** enabled in ASCredentialProviderExtensionCapabilities. Use the Auth-only App Group and shared Keychain access group on both targets. Register the main app for webcredentials and universal links separately. Enable the provider in Settings with a shortcut using ASSettingsHelper where available. Explain exactly which labels and domains are shared with the system before enabling suggestions.

1. After a committed vault change, generate an **ASOneTimeCodeCredentialIdentity** for every approved domain and eligible entry. Provide a .domain service identifier, a label combining issuer, account and profile, and a random record identifier. Resolve it through a device-local mapping to profile, entry and approval generation. Never put secrets, live codes or an entire setup URI in suggestion metadata.
2. Maintain an approved metadata projection per profile in protected storage. A single writer serializes ASCredentialIdentityStore changes across profiles. Commit tombstones first, persist a desired generation and repair any failed, interrupted or stale publication with a full replacement. Check store availability and incremental-update support. Reconcile on foreground, unlock, provider re-enable, import, sync, domain change and removal. Preserve other profiles’ identities. Stale OS rows confer no access.
3. Always return **userInteractionRequired** from the noninteractive path. For a selected identity, resolve the original binding in prepareInterfaceToProvideCredential and verify it still exists. Never substitute another user, profile, entry or site. For prepareOneTimeCodeCredentialList, use only exact supplied service identifiers. If multiple unrelated origins conflict, decline. Only an explicitly empty request permits manual browsing.
4. For a site list, select a profile and authenticate before listing matching entries. Device-only profiles require fresh device-owner verification even if codes were visible in the app. Cloud profiles accept the password or an explicitly enrolled device-owner wrap with a fresh LAContext. Require a device passcode for remembered access. When device unlock is off, offer the vault password directly. With either method the extension opens the downloaded snapshot offline. Never reuse authentication from the main app or a previous fill.
5. Immediately before returning, re-read the current entry, domain permission, profile generation and request status. Generate from current device time and call **completeOneTimeCodeRequest** with an ASOneTimeCodeCredential exactly once. Cancel on failure, backgrounding, switch or invalidation. Handle the system authentication prompt without exposing inactive UI. Never transfer vault keys to the requesting app.

An Apple suggestion can identify a saved credential without revealing the independently observable browser origin. Validate every identifier actually supplied, verify the selected record’s approved domain and display it to the user. If platform matching broadens a domain and the exact site cannot be established, refuse site-specific delivery and offer Copy in the app. Test real Safari, native apps, multiple profiles and subdomains. Do not promise arbitrary origin inspection from an extension.

See [Apple OTP provider guide](https://developer.apple.com/documentation/authenticationservices/providing-one-time-passcodes-to-autofill), [OTP identities](https://developer.apple.com/documentation/authenticationservices/asonetimecodecredentialidentity), [AutoFill settings](https://developer.apple.com/documentation/authenticationservices/assettingshelper) and [Keychain accessibility](https://developer.apple.com/documentation/security/restricting-keychain-item-accessibility).

### Browser packages

Use Manifest V3 with a packaged popup and Chrome service worker or Firefox event script. Request activeTab, scripting, storage for the theme and host access only to the exact Auth origin. Firefox also uses clipboardWrite. Keep development loopback permissions out of production packages. No remote scripts, analytics, generic browsing access or direct extension calls to the account API.

- Find the open Auth tabs in the same window. Invoke the live adapter only in a top-level document with the exact configured origin. Use a direct scripting result. Never accept page messages, send the destination hostname to the app, or expose an externally callable extension service. Each operation checks the current web unlock. If several profiles are available, require a choice.
- Return the selected profile label, account display fields, favorite, period and approved hostnames to popup memory. Use opaque session and list tokens with temporary row positions. Request visible codes from the web app, then request fresh digits again for Copy or Fill. Discard results after profile change, edit, lock, reload or closure. Never return setup keys, passwords, account sessions or vault keys. The extension has no backup reader, independent timer or persistent code store.
- On Fill, pin active tab, top frame, document identity and HTTPS origin. Use an isolated-world one-shot script. Recheck focus, tab, document and host just before dispatch and insertion. Where document identifiers are unavailable, bind a one-use token to the live document. A navigation, frame or mismatch cancels the fill.
- Choose a single visible, enabled, editable OTP target. Prefer explicit autocomplete one-time-code, otherwise use unambiguous accessible labels. Permit exactly one same-form group of one-character fields matching the current digit count. Validate all targets before writing. Send only fresh digits to the selected document, dispatch input and change events, focus the final field and never submit. If ambiguous, leave every field unchanged and offer Copy.
- Provide a Chrome unpacked ZIP with developer-mode instructions and a separately signed unlisted Firefox XPI. Publish version, supported browsers, source, checksum and manual update instructions. Retire old unlock material on update. Leave any existing encrypted file untouched and never use it for code access.

References include [Chrome scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting), [Chrome storage](https://developer.chrome.com/docs/extensions/reference/api/storage), [Firefox session storage](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/session), [background models](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background) and [Firefox signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/).

## H. Security changes and recovery

### Common transaction

Every security mutation uses an immutable operation ID with expected vault version, security revision and key epoch. The account object verifies ownership, the appropriate fresh authentication and a current proof over the proposed changes. For a signed-in action require an unlocked, synced client when it changes decryption access. Check for any concurrent upload by comparing the expected versions. Locally pending work is a client-side precondition. The server cannot detect unsent edits on other devices.

| Action | Atomic outcome |
| --- | --- |
| Change password or migrate | Verify current ownership and new encrypted snapshot. Replace verifier, password wrapper, epoch, signing key and snapshot. Invalidate both active and prepared recovery codes. Revoke every other session. Keep the original current deadline. |
| Recovery activation | Atomically promote the exact prepared generation, invalidate its predecessor and mark the preparation used. Include no readable code in the request. |
| Recovery completion | Verify active slot proof, rotate keys and password, consume code, clear outstanding preparations, revoke every session and issue one replacement. |

A changed version rejects the entire action. Do not modify account credentials or sessions on rejection. Successful rotations remove obsolete remembered access and offer both a fresh recovery code and optional device unlock enrollment. Other devices discover the new epoch on their next authorized check. Offline copies retain their earlier risk.

### Prepare, activate, recover

**Proposed new code format.** Use an unambiguous new prefix PHOOEY2 with a versioned locator, account incarnation, random slot ID, generation, 256-bit secret and error-detection checksum. Encode for human copying with grouped characters. The checksum detects typos only. A distinct PHOOEY1 reader is required for historical codes. Do not label the new format as an old one.

1. **Prepare.** Generate on the client. Send only the proposed slot’s public verification key, generation and expected account binding in an authorized request. Preparation confers no recovery power. Existing active code remains valid. The new secret lives only in the user’s file, chosen clipboard or open view. Closing the view destroys the readable copy.
2. **Confirm.** Web requires the storage acknowledgement. Apple requires successful file save for a newly generated code. To resume, re-enter the saved code, verify the locator and generation, derive the same public key and compare it with the pending record. Never let a different account or a consumed slot through. Recheck the current synced version before activation.
3. **Activate.** From an unlocked vault, wrap the master key under the recovery wrapping key. Sign a fresh server challenge with the separate recovery proof key and include the current vault signature. Verify both proofs and the prepared generation. Replace the prior active slot only on commit. Failure preserves the previous code and permits retry. No future API can display the secret.
4. **Recover.** The code locates the account without an inbox. Check for pending edits in any matching local profile first. Sign a purpose-bound server challenge. Only an active slot can retrieve the latest encrypted snapshot and recovery wrap. Open and validate all entries locally. Confirm the new password twice, generate new keys and credentials and stage the replacement.
5. **Commit.** Bind the recovery proof and current vault authorization to the complete immutable replacement digest, operation ID, version and challenge. One conditional transaction performs the recovery row above. Open the validated copy only in the originating active UI. Otherwise leave it locked. Old methods cannot authorize another operation.

### Lost replies and cancellation

Before issuing a security commit, generate a random operation capability and an ephemeral response key pair. Persist the exact request and private response material in the protected local journal. For browser recovery, reserve a separate sealed cookie record at the server so a valid bound retry can set the identical cookie without persisting a readable bearer. The server stores a capability digest and seals a successful response to the bound client public key using a reviewed sealed-box library. Native clients resume the original session with that sealed result. For web, require an additional operation-bound host-only HttpOnly resume cookie and reissue only the same still-valid session cookie through a protected receipt endpoint. Never put bearer credentials in URLs or script-visible web responses.

Reserve the recovery operation before preparing the final commit. A server-side operation transitions once from pending to committed or canceled. Check the immutable digest and capability before permitting an identical retry. A retry can retrieve only its original still-live result. After expiry or revocation, require ordinary sign-in with the new password. Status lookup never creates a second session. Cancellation must commit a terminal record before the client reports success. If offline, show cancellation pending. If commit won, report success. A delayed or different request is rejected. Keep terminal records at least through all related challenge and replay windows.

## I. Portability and compatibility

### One shared implementation

Use a pure, versioned core for entry validation, Base32, TOTP, URI parsing, export and merge planning. Platform adapters own secure storage, clocks, QR capture, UI, clipboard and permissions. Use trusted implementations of [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html). Compute the time step from integer Unix seconds divided by each entry’s period, rounded down. Use decimal strings padded to the specified digits. Recompute at display boundary and immediately on copy or fill. Only refresh visible rows. Never compute and cache a list of future OTPs.

Canonicalize the Base32 secret before comparing duplicates. For imported links only, decode complete bytes and re-encode canonically, preserving every byte. Reject bad padding structure, invalid characters, impossible lengths and noncanonical stored secrets. Compare the service and account labels exactly after the section 6 parser has resolved issuer and label. Preserve the stored original spelling. Never deduplicate by icon or alias. Compare against the pre-import set. Fresh import IDs must not inherit OS suggestions.

All file readers preflight lengths, parser depth, encodings, parameter bounds and declared format before decryption. Stage all entries, validate payload ownership, enforce both caps and encrypt the candidate before a single local revision swap. Clear failed buffers. A setup URI, scanned frame, account label or failing line must never enter an error report.

### Backup file and migration contract

New portable backups use an independent password-derived key, fresh salt and authenticated encryption. Bind format, schema, original backup ID, source vault ID, algorithm choices and KDF parameters to the encrypted content. Include the complete entry set with permissions and favorites. Exclude login verifiers, sessions, account wrappers, recovery and device keys. Never derive a server login secret from an export. For cloud export, ask for the password that opens the selected snapshot, verify it locally and discard it immediately after export. Require it even after Face ID or Touch ID unlock. A local-only user chooses and confirms a separate backup password of at least 12 characters. Export-time credentials stay valid for that file.

The new portable writer must be versioned separately from the internal snapshot. Use **phooey-encrypted v2** for the new native format. Apple and web clients must read it. Retain v1 read support as a separate acceptance condition. Do not ship a guessed v1 writer or silently upgrade an existing file. When a legacy fixture contract is available, prove v1 input compatibility independently on web and Apple clients. Plaintext transfer remains the standard TOTP URI format and always requires explicit warning and consent.

| Compatibility target | Evidence needed | Required behavior |
| --- | --- | --- |
| v1 plain and encrypted JSON | Synthetic valid and corrupted files, exact encoding, field and identity rules, KDF limits, nonce and authenticated-data layout, expected plaintext | Authenticate first, preserve backup identity, apply section 6 destinations. Never replace working data on failure. |
| PHOOEY1 | Synthetic issued, pending, used and revoked codes with matching nonproduction account state and documented proof protocol | Recognize version explicitly. Verify and consume against authoritative state atomically. A code format alone cannot recover a missing vault. Never forward a raw code. |
| Older local profiles | Test stores, device access rules, previous container entitlement and Web origin continuity or an explicit portable transfer | Unlock once with old password, stage the new device-protected copy, compare IDs, fields and test outputs, verify reopen, then switch pointer. Keep original recoverable on failure. |
| Separate cloud credentials | Synthetic old account and wrapper records, prior sign-in contract, authorized migration of ciphertext and verification state | Verify independent credentials, apply section 2 migration, preserve entries, rotate under current rules and request fresh recovery. Never create a second account on failed unlock. |

**Greenfield constraint.** A new Apple bundle cannot assume access to a different app’s private container. A browser origin cannot read another origin’s IndexedDB. A fresh backend has no historic account state. In-place compatibility needs an authorized transfer or continuity mechanism. If those inputs do not exist, launch only a clearly labeled new-user preview and keep the affected compatibility tests open. No production access is required for the design.

## J. API, abuse controls and operations

### Service contract

All routes below are relative to **https://auth.phooey.foo/v1**. Use JSON over TLS. Send credentials only in authorized headers or secure cookies. Return Cache-Control no-store, strict origin checks, a restrictive referrer policy and a random request ID. The app chooses a profile locally. The server resolves authority from the verified handle and checks the expected account and vault in the object. Caller-provided IDs are never authorization.

| Method and route group | Contract |
| --- | --- |
| POST /signup/send, /signup/verify, /signup/complete | Email → delivery handle → six-digit verification → one-use registration. Require an SRP verifier, password wrapper and initial signed snapshot. Reject an incomplete registration. |
| POST /login/password/start, /login/password/finish | Return bounded public KDF settings and SRP challenge, then validate mutual proof and create the scoped session. |
| POST /login/link/request, /login/link/redeem | Return the same request acknowledgement for any valid email. Redeem by user-confirmed POST only. Return only a pending account reference. Require password proof for sign-in. |
| GET /session, /sessions, /security | Check live access, list sessions, report current epoch and recovery status. Never return a recovery secret. |
| POST /session/reauth, /session/resume, /sessions/revoke, /logout | Scope to one session or target owned by the same account. Proof refresh never extends absolute expiry. |
| GET /vault, /vault/access | Conditional snapshot read and encrypted access metadata. Return the committed version, epoch and digest. An unchanged version can return 304 after authorization. |
| PUT /vault | Require If-Match on base version, key epoch, unique operation ID, ciphertext digest and signed bytes. Exclude all credential mutations. Return the committed version and digest. |
| POST /security/password, /security/migrate | Recent password verification, valid unlocked snapshot and conditional account transition. Return rotation outcome and surviving session deadline. |
| POST /recovery/prepare, /recovery/activate | Authorize current vault, generation and prepared slot. Require recent password verification at activation. |
| POST /recovery/start, /recovery/prove, /recovery/commit | Public locator → one-use challenge → proof-gated encrypted current vault → atomic recovery and client-bound result. No inbox dependency. |
| POST /operations/status, /operations/cancel | Require owner session or operation-bound proof. A repeated request ID must match the original subject and digest. Return pending, committed, canceled or expired. |

Freeze these contracts as OpenAPI and generate typed clients before integration. Validate response sizes and schemas on clients as well as the server.

| Result | Client response |
| --- | --- |
| 400 / 422 invalid | Identify a safe field or line number. Preserve the last verified vault. |
| 401 expired or rejected | Drop online access, lock the matching view and request sign-in. Never treat a rejection as network loss. |
| 403 authority or recent proof missing | Deny access, request the required proof and leave all state unchanged. |
| 409 / 412 conflict | Keep both revisions. Resolve operation status before retry. Never overwrite. |
| 413 size exceeded | Explain the limit before replacing a file or vault. |
| 429 throttled | Honor Retry-After, show retry time and avoid duplicate automatic attempts. |
| 5xx / transport failure | Retain the encrypted local outbox. Resolve uncertain commits through operation status. |

### Exact counters and privacy

Use fixed server-time UTC windows of 900 seconds. Every service request increments a single per-network-address counter. Authentication requests are allowed through count 100 and other service calls through count 600. Classify signup, password login, reauthentication, email links and recovery as authentication. Static assets do not count. Use trusted edge address metadata only. No client-supplied forwarding headers. Additional per-account counters apply across devices and locations.

| Action | Limit per window | Counting unit |
| --- | --- | --- |
| Signup and sign-in emails together | 5 per canonical address | Every send request, including resend |
| Password login and reauthentication | 10 per canonical address | One attempt per new exchange, finish limited to its single challenge |
| Recovery | 20 per account | Every public start, prove or commit request for the locator |
| Signup confirmation | 5 guesses in 10 minutes | Separate per-challenge counter |

Use SQL transactions for authoritative counts. Edge [rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) is approximate by location and can shed excess traffic before the authoritative check. Deny sensitive activity if the authoritative limiter is unavailable. Normalize equivalent network addresses, minimize retention and review shared-network contention.

Apply strict CSP with first-party scripts and necessary WASM only, frame-ancestors none, no third-party embeds, HSTS, same-origin API checks, CSRF tokens, no service-worker interception of account traffic and no shared response caches. Sanitize every displayed label. Prevent accidental secret capture in URLs, console output, analytics, OS snapshots, exception reports and tracing. Disable automatic request logging where redaction cannot be guaranteed. Allowlist aggregate route class, status, latency bucket and synthetic correlation IDs. Keep email, IPs, domain lists, account identifiers, setup URIs, bodies and session handles out of operational logs. No analytics SDK in vault surfaces.

Test incident response using synthetic accounts. Disable uncertain writes before restoring infrastructure. Never restore a historical session, used recovery credential or old password verifier from a database rewind. Use isolated recovery inspection, reconcile revocations and verify current state before reopening. If current authority cannot be established, fail closed and preserve local export access. Support can investigate delivery and operational health without opening a vault.

## K. Build sequence and release evidence

| Milestone | Deliverable and exit condition | Primary owners |
| --- | --- | --- |
| 0 · Feasibility | Freeze threat model and wire formats. Prove iOS provider memory, exact domain handling, consistent SRP and password derivation across clients, delivery event routing and Worker crypto library compatibility. Identify independent legacy fixtures. | Security, Apple, Cloud |
| 1 · Local vault | Shared parser and OTP vectors, encrypted persistence, offline Apple profile, backup round trip, switch isolation and branded code list. | Core, Apple, Design |
| 2 · Cloud | Separate public site and app, signup, SRP, optional device unlock, snapshots, outbox, multi-account session isolation and web standalone launch. | Cloud, Web, Apple |
| 3 · Recovery | Security transitions, exact limits, recovery journal, stale-state rejection, failure injection and lost-reply replay. | Security, Cloud, Core |
| 4 · Fill and portability | Physical-device AutoFill, extension packages, full format suite, permission refresh, accessibility and offline behavior. | Apple, Extensions, QA |
| 5 · Release | Complete scenario evidence, independent crypto and application review, signed artifacts, restore drill, disclosure review, support runbook and public-store deletion requirement if applicable. | Release, Security, Product |

### Acceptance ownership

| Product tests in section 11 | Lead | Evidence |
| --- | --- | --- |
| 01, 06, 14, 24 | Web | Entry links, empty states, independent account actions and fixed-deadline browser tests |
| 02, 15, 21 | Apple | Physical iPhone and iPad traces with fake data, including inactive sheets, camera denial, offline relaunch and removed identities |
| 03, 04, 05, 27 | Identity | Concurrent signups, proof checks, password boundaries and canceled biometric prompts, two-account negative tests and isolated sessions |
| 07, 08, 09, 10, 11, 23, 26 | Core | Identical fixtures in Swift, WASM and both extensions, capacity tests and round trips |
| 12, 13, 25 | Sync | Two clients, concurrent local tabs, dropped replies, edit-during-transfer and epoch conflicts |
| 16, 17, 18 | Security | Replacement, restart, cancellation race, session count and one-time consumption checks |
| 19, 20 | Extensions | Both browser engines, document navigation races, sleep and web session invalidation |
| 22 | Migration | Versioned synthetic fixtures and reversible failure at each migration stage |

**Additional release checks.** Test all 45 aliases, canonicalization, bad input redaction, strict counter boundaries across geographic locations, status replay after session expiry, Face ID and Touch ID cancellation, passcode fallback, device passcode removal, disabling remembered access while a fill is pending, startup without secure storage, sudden process termination, stale identity-store writes and a 3,000-entry vault with up to 60,000 domain bindings. Verify limits on actual devices before promising maximum suggestion capacity. Measure unlock separately from local copy. Proposed target is p95 under 150 ms for copy feedback on an already unlocked vault. Test that 120-second timers and eight-digit values fit the smallest supported display.

Each run records build, OS, client, fixture identifier, expected outcome and redacted evidence. Do not attach real secrets or production screenshots. The 27 scenarios below are requirements. No application build has been certified by this specification.

## 1. Product surfaces

| Capability | Web app | iPhone and iPad | Chrome and Firefox extensions |
| --- | --- | --- | --- |
| Cloud signup, sign-in, settings, recovery, sync | Yes | Yes | In the web app |
| Device-only profiles | Existing profiles only | Create and restore offline | No independent profile |
| Add accounts | Manual key or authenticator link | QR scan, manual key, or authenticator link | Use the web app |
| Browse and copy current codes | Yes | Yes | Yes, matching site first |
| Search, favorites, domain editing, removal | Yes | Yes | Search and view favorites. Edit on web. |
| Import text or unencrypted Phooey data | Paste or file | File | No |
| Import encrypted backup | Add entries to the open vault | Restore into a new local profile | No file import |
| Export backup or all setup links | Yes | Yes | No |
| Fill a verification field | Through browser extension | System AutoFill on iOS/iPadOS 18+ | User-initiated fill |

### Public site and entry points

- The public site at `getauth.phooey.foo` explains how to add, find, copy, sync, recover, and export codes. Show fictional examples only. Distinguish account-free use on Apple devices from cloud signup on the web.
- **Get started** opens `auth.phooey.foo/sign-up`. **Sign in** and **Open Phooey** open `auth.phooey.foo/sign-in`. Offer a return to the public site from web account access. Support standalone launch of the web app.
- Provide feature and download sections. List the web app, the iPhone/iPad preview, and separate Chrome and Firefox downloads for manual installation. Explain live tab access and web locking. Keep licenses and source materials available.
- The public site has no access to account operations or vault data.

### Scope boundaries

This is a personal time-based one-time password (TOTP) authenticator. Exclude counter-based codes (HOTP), SMS delivery, push approvals, password storage for other sites, shared/team vaults, administrative recovery, and automated form submission. For the preview, no general entry editor, cloud account deletion, profile renaming, automatic local-to-cloud conversion, or extension cloud sync is required.

## 2. Profiles

A **Phooey account** is a verified email identity with one cloud vault. A **profile** is a selectable vault on a device. A **vault entry** is one external account, such as a particular GitHub login. In the vault, “Add account” creates an entry. “Add profile” creates or opens another vault.

### P1. Start and switch

- With no saved profile, show access choices before any vault navigation. Web offers sign-in, signup, and recovery. iOS also offers local creation and encrypted backup restoration.
- With saved profiles, select an available profile and apply its unlock rules. Let users switch from both the locked and unlocked states. Identify the current profile and whether it syncs. Show its email in cloud settings.
- Adding a cloud profile uses the normal signup or sign-in flow. Default the name to the part of the email before `@`. Signing back into the same account reuses its profile and preserves pending edits.
- Keep entries, favorites, keys, sessions, and pending changes separate. Switching closes the previous vault, dismisses sensitive tasks, clears the search, and applies the destination's access rules. A delayed result from the previous profile must never reveal its contents in the new one.

### P2. Create locally

On iOS, suggest **Personal** and accept a nonblank name up to 40 characters. Create an empty encrypted vault without an internet connection, email, or vault password. Protect it with this device's lock. Explain that removing the app, clearing data, or losing the device can lose the only copy. Offer portable backup export.

### P3. Distinguish actions that end access

| Action | Result |
| --- | --- |
| Hide codes | Conceal a device-only vault. Show codes reopens it on the unlocked device without a Phooey password. |
| Lock vault | Close access to decrypted contents and dismiss sensitive views. Keep the encrypted profile and pending changes. |
| Sign out of cloud | End this cloud session, remove remembered access for this profile on the device and lock. Retain the encrypted local copy. Tell the user it remains on the device. |
| Revoke a session | End the selected session's cloud access. This cannot erase downloaded copies or exported files. |
| Remove profile from this device | Confirm first. Remove that local profile, device-held access, and associated system suggestions. Preserve the cloud account and other profiles. Warn about unsynced edits and irreversible loss of a local vault without a backup. Select another available profile or return to first use. |
| Remove account from a vault | Delete only the selected entry after confirmation. This change syncs for a cloud profile. The external service's two-factor settings remain unchanged. |

### P4. Preserve earlier profiles

- Continue opening existing local web and Apple profiles. For older password-protected local vaults, require the old vault password once, then switch to device protection without losing entries. If conversion fails, leave the original recoverable.
- Older cloud accounts can have separate sign-in and vault passwords. On web, offer migration using the verified account password and previous vault password. Require the owner to choose and confirm a compliant password during migration if the old one does not meet the new minimum. On iOS, allow the original vault password, then direct the user to update the account password in Settings.
- Preserve every entry during migration. Apply the password-change and recovery rules below. A failed unlock must never initialize an empty vault over an existing one.

## 3. Cloud access

### A1. Create an account

1. Ask for email first. Trim surrounding whitespace, validate the address, enforce a 254-character maximum, and treat letter case as insignificant.
2. Send a single-use six-digit confirmation code. Accept typing, paste, and system code suggestions. Preserve leading zeros. Show the destination email and let the person change it or request another code.
3. Allow five attempts per challenge over ten minutes. Expiry or exhausted attempts require a new code. An unsuccessful delivery must offer retry and leave no usable challenge for that failed send.
4. Only after verification, require password setup for that email. Allow 15 minutes and one successful use of the verified signup. If the email already has an account, direct the person to sign in. Even simultaneous or delayed submissions must never overwrite an account.
5. Require at least 15 characters and matching confirmation. The same password signs in and unlocks the vault. Support password managers and paste.
6. Open the empty vault without requiring a second password entry. Make recovery setup available as described in section 8. Offer first-account actions. Never seed real vaults with example accounts.

### A2. Sign in or unlock

- Sign in with email and password. On iOS, ask for the email first. Preselect the known email for an existing profile. Offer **Use recovery code** separately if the password is lost.
- One successful password sign-in opens the matching vault. First download needs connectivity. After download, the password works offline under the rules in section 7.
- On iPhone or iPad, offer optional device unlock per cloud profile after password verification. Declining must leave both the app and AutoFill usable with the password.
- Support existing single-use email sign-in links on web and iOS. Ask for confirmation before redeeming. Expire links after 15 minutes, remove the sensitive link from browser history on arrival, and still require the account password to sign in. Link requests give the same response whether or not an account exists. This is a compatibility flow, with no dedicated request button required on the main sign-in screen.
- Send both readable email and plain-text versions. A signup email contains one selectable six-digit code. A sign-in email contains the one-time link. Include the purpose, expiry, single-use warning, and advice to ignore unsolicited messages.

### A3. Manage account security

Settings must expose the active account's signed-in devices, password, recovery, and sign-out actions. Local profiles only expose applicable device, privacy, and profile actions.

- **Device unlock.** On iPhone and iPad, show whether Face ID, Touch ID or device passcode access is enabled for this profile. Explain that the setting applies to this device’s app and AutoFill provider. Let the person turn it off without changing other profiles or the cloud password.
- **Sessions.** List active browser and native sessions newest first and allow individual revocation. Retain at most ten per account, expiring older sessions as needed. Revocation takes effect on subsequent cloud requests. Isolate these actions to the current account.
- **Change password.** Require an unlocked, synced cloud vault and a new password of at least 15 characters, entered twice. Keep all entries. Change sign-in and vault protection together, invalidate the prior recovery code, revoke other sessions, and keep the current session. Clear obsolete remembered access on this device. Offer optional device unlock setup again. Prompt for a new recovery code.
- **Recent authentication.** Require password verification within five minutes to change a password or activate recovery. Prompt for the cloud password if needed. Local device unlock and email verification never refresh this window. Recovery with an activated code is a separate flow that does not require the lost password.
- **Failure rule.** If the vault changed elsewhere, reject the entire security change. Preserve the existing credentials, recovery state, and sessions. If the response was lost, check whether the change succeeded before asking the user to repeat it.

## 4. Locks and sessions

| Surface | Required behavior |
| --- | --- |
| Web cloud vault | Keep a tab open for up to 15 minutes from unlock, bounded by the cloud session's own 15-minute expiry. Activity, a password change, and refresh never extend the original deadline. Allow same-tab refresh only after validating the session and profile. |
| Web return and expiry | Recheck when the page becomes active and every 30 seconds while open. Manual lock, switching, tab closure, expiry, or detected revocation ends the saved unlock. A brief background visit alone does not. Reject invalid, expired, or unverifiable refresh state. |
| Apple cloud vault | Obscure sensitive content, including open sheets, whenever inactive. Lock on backgrounding, manual lock, or five minutes without interaction. A cloud session lasts at most 30 days independently of this local lock. |
| Apple remembered unlock | On password unlock, let the user opt into Face ID, Touch ID, or device passcode for subsequent unlock and AutoFill. Require a device passcode and fresh device-owner verification to use remembered access. Failure or cancellation leaves the vault closed. |
| Device-only vault | Support Hide codes and Show codes. On iOS, conceal on inactivity or backgrounding and allow automatic reopening on return to an unlocked device. Explain the difference between hiding and password protection. |
| Extensions | Follow the selected web tab’s session and lock it on request. Closing the popup clears the popup while the web deadline continues. |

Across all surfaces, after lock, dismissal, or profile switch, pending sign-in, decryption, sync, copy, or fill work must never reopen the previous vault or expose a stale code. Return to a safe access screen if saved unlock information is missing or invalid.

## 5. Accounts and codes

### C1. Entry rules

| Information | Rule |
| --- | --- |
| Service or issuer | Required, nonblank, up to 100 characters. Multiple entries may use the same service. |
| Account | Optional email, username, or descriptive label up to 200 characters. Use “Personal account” as a display fallback, leaving the stored label empty. |
| Setup key | Required Base32, 16–256 characters after normalization. Accept lowercase, spacing, hyphens, and padding. Normalize to uppercase letters A–Z and digits 2–7. Reject invalid keys. |
| Algorithm | SHA-1 by default. Also support SHA-256 and SHA-512. |
| Code length | Default 6 digits. Manual choices are 6 or 8. Retain full support for imported 7-digit entries everywhere, including export and fill. |
| Refresh period | Default 30 seconds. Accept whole seconds from 15 through 120 inclusive. |
| AutoFill domains | Optional, up to 20 exact hostnames per entry. See section 9. |
| Favorite | Off for new entries. Preserve it in sync and Phooey backups. |
| Identity and changes | Give each entry a unique identity independent of its labels. Track when it was last changed. |
| Capacity | Up to 3,000 entries per vault, subject to the encrypted size limit in section 6. |

### C2. Add an account

The user starts in the external service's two-factor authentication settings, chooses an authenticator app, and brings its setup key or QR code to Phooey. After saving the entry, the user can copy the first code back to that service to finish enrollment. Only the external service can confirm that two-factor authentication is active.

- **Web.** Offer live camera scanning, file import and manual entry together. Only request the camera on user action. Process frames locally, preferring the rear camera. Stop capture after a successful scan or when the user cancels, leaves or hides the page. Accept service, account label, setup key, optional domains, and advanced code settings. Alternatively accept a single authenticator link.
- **Apple devices.** Open the QR scanner first and keep manual entry available. Explain where to find the setup QR code. Request camera access when needed. If unavailable or denied, explain how to enable it and allow manual entry immediately. Never save camera footage.
- Ignore unrelated QR codes with an explanation and keep scanning. Stop after one valid result. Let the user review the setup link, supply domains, rescan, or cancel before adding. A supplied link determines the code parameters. Manual mode also accepts pasted links.
- Handle an external `otpauth` link on iOS when a vault is open. If locked, ask the user to unlock before adding it. Never silently put the entry in another profile.
- Validate before saving. On success, add to the active vault and make the current code available immediately. On failure, explain which details to check and preserve the existing vault.

### C3. Find and use a code

1. Show **All codes** and **Favorites** for the open profile. Order by service name. Search service and account together using case-insensitive substring matching within the chosen view. Web shows the number of matching accounts.
2. Include service, account, favorite state, current code, and seconds until refresh. Resolve recognized service names and aliases locally, including Gmail, Google Workspace, GitHub (Work), AWS, and Office 365. Preserve the existing 45-service catalog. Use initials for unknown services. Recognition never grants fill permission.
3. Generate RFC 6238 codes locally from device time. Each entry follows its own period. Update the countdown every second, refresh at the time boundary, and catch up after sleep. Preserve leading zeros.
4. One tap or click copies the current digits without spaces. Recalculate at action time, including when the visible code has just rolled over. Give brief success feedback or a retryable failure. On iOS, keep copied codes on that device and expire the clipboard item after 30 seconds.
5. Let users star or unstar, edit/clear approved domains, and remove a specific entry independently of copying. Removal names the service, warns the person to back it up first, and requires confirmation. Cancel makes no change.
6. Distinguish an empty vault, no favorites, and no search results. Offer add/import in an empty vault, explain how to star an entry in empty Favorites, and suggest changing the search for no matches.

### C4. Recognized services

Match issuer names without regard to case, spacing, periods, underscores, hyphens, full-width characters, or a trailing parenthetical qualifier. Match the whole normalized name against known aliases. For example, `github.com` matches GitHub and `github.com.attacker.test` does not. Preserve the user's original label.

The 45 services are 1Password, Adobe, Airtable, Amazon, Apple, Atlassian, Binance, Bitwarden, Cloudflare, Coinbase, Discord, Docker, Dropbox, Facebook, Fastmail, Figma, GitBook, GitHub, GitLab, Google, Instagram, Linear, LinkedIn, Microsoft, Microsoft 365, Namecheap, Netlify, Notion, Okta, PayPal, Proton, Proton Mail, Reddit, Salesforce, Shopify, Slack, Spotify, Steam, Stripe, Tailscale, Twitch, Twitter/X, Vercel, Yahoo, and Zoom.

### C5. Service logos and privacy

**CDN delivery.** Use the [Brandfetch Logo API](https://docs.brandfetch.com/logo-api/overview) with the public client ID and fixed dimensions. Embed service icons directly from cdn.brandfetch.io. Use the origin alone as the referrer for logo images. Keep the general web policy at no-referrer. Display initials if images fail. The provider sees network addresses and the public catalog requests. No attribution line, third-party scripts, proxy, persistent logo store or analytics.

**Privacy and offline use.** Load the same 45 public domains for every profile in the background. Let the browser cache work normally. Keep the catalog independent of the vault, use the fixed domain map on device, and never put user-supplied issuers, emails, search strings, setup keys or approved sites into a URL. AutoFill uses no logo service. An extension connected to an already open, unlocked tab must keep working if the logo service is unreachable. Use initials on failure and wherever a network lookup is unavailable. Logo recognition never grants permission to fill a code.

**Acceptance check.** Compare requests across vaults, including unknown issuers, and verify that code generation, copy, unlock and local operations remain responsive while the CDN is offline. Check rate limits on shared networks before release.

## 6. Imports and exports

### I1. Choose the destination

| Input | Web | iPhone and iPad | Extensions |
| --- | --- | --- | --- |
| One or more TOTP links, one per line | Paste or choose a text file. Add to open vault. | Choose a text file. Add to open vault. | Reject |
| Phooey version 1 unencrypted vault JSON | Paste or choose a file. Add to open vault. | Choose a file. Add to open vault. | Reject |
| Phooey version 1 or 2 encrypted JSON backup | Paste or choose a file. Prompt for its export-time password and add entries to the open vault. | From welcome or Import accounts, create a separate locked **Imported vault**. First successful backup-password unlock converts it to a device-only profile. | Reject. Open the web app to restore. |

An iOS restore must leave every existing profile untouched, even when importing the same backup twice. Preserve the original backup identity needed to open it. Restoring a cloud backup this way creates an independent local copy with no cloud connection.

**Moving from local to cloud.** Export an encrypted backup on the Apple device. Open the intended cloud profile on the web and import that file. Once the additions sync, open the same cloud profile on the Apple device. The original local profile remains separate.

### I2. Validate and merge

- Support current `phooey-encrypted` version 1 files in the web and Apple apps. Preserve the ability to open existing files. Reject unsupported formats or versions, tampered content, invalid identities, duplicate entry IDs in a vault, invalid fields, and incorrect passwords. Never display entries from an unverified backup.
- Limit import files to 2,500,000 bytes. Enforce the existing maximum of 2,000,000 encoded characters for encrypted vault content. Check the resulting vault's capacity before replacing saved data.
- Accept `otpauth://totp/` links including uppercase `TOTP`, arbitrary parameter order, encoded characters, and line endings from different systems. Skip blank lines. Reject HOTP, unrelated links, malformed keys, and unsupported parameters that affect code generation.
- Prefer an explicit issuer. Otherwise derive the service from the label before the first colon, or the whole label if there is no colon. With an explicit issuer and an account-only label, keep that label as the account. Strip a matching issuer prefix once. Preserve embedded colons, escaped at-signs, literal encoded plus signs, and distinct accounts at one service.
- Apply defaults to missing settings and blank periods. Reject explicit invalid periods, including zero and fractions. For imported links, tolerate unused trailing Base32 bits only when every complete key byte is preserved. Validate stored vault keys strictly. Ignore unrelated display metadata, including another app's trash flag.
- Validate the full batch before adding anything. For bad text input, identify the failing line and reason without reproducing the secret. If an import fails, keep the destination unchanged.
- When adding to an open vault, skip entries whose normalized key, service, and account label all match an existing entry. Compare against the destination as it stood before import. Different labels or keys count as different accounts. Assign fresh identities to additions and leave existing entries unchanged. Web reports the number added, including zero.

### I3. Export the entire active profile

Export all entries regardless of the current search or favorites filter. Explain that other profiles need separate exports.

- **Encrypted backup.** Include all entry details, favorites, and domains. A cloud backup uses the password protecting that vault at export time. An older vault may still use its separate vault password. For a device-only profile, require a separate backup password of at least 12 characters, entered twice. This does not change how the original vault opens. Later credential changes leave previous files unchanged.
- **Plaintext transfer.** Require an open vault and explicit acknowledgement that anyone with this file can generate every account's codes. Produce a text file with one standard TOTP link per entry, including service, account, setup key, algorithm, digits, and period. Do not include Phooey-only favorites or fill permissions. Canceling the warning must produce no file.
- A backup restores a snapshot. A recovery code restores access to the current cloud vault. Explain this distinction wherever a user might rely on one in place of the other.

## 7. Offline use and sync

### S1. Availability

- **iOS.** Allow first-time local setup with no network. After one successful cloud download, unlock a cached vault with its password or remembered device access without waiting for the network. Support generation, copying, favorites, domain changes, removal, QR/manual entry, local file imports, exports, and configured AutoFill offline. Preserve edits through restarts.
- **Web.** An already loaded app may open a previously downloaded cloud copy when the network is unavailable and continue for up to 15 minutes. Show offline status. An explicit authentication rejection must be honored. Do not promise offline first load or automatic refresh restoration without session validation.
- **Extensions.** Reflect changes when they reach the selected web tab. An open offline vault can supply codes. If the tab disappears, locks or switches identity, clear the list and require reconnection. Never fall back to an exported copy.
- Initial cloud access, cloud sign-in, account security changes, recovery, and cloud transfers require connectivity. If another device changed the password, an offline copy may still require its previous password or remembered access. Reconnect and sign in with the new credential to get the updated vault. Protect pending edits throughout.

### S2. Save and reconcile

| Situation | Required outcome |
| --- | --- |
| User edits a vault | Validate, encrypt, and save locally first. If local saving fails, keep the last good copy and report failure. For cloud profiles, mark pending until the cloud confirms that version. |
| Cloud is offline or a request fails | Keep edits encrypted and usable. Distinguish “saved on this device” from “synced.” Offer retry. |
| Sync requested | For pending edits, upload only against the last known cloud version. Otherwise check for newer cloud contents and validate them before adopting. Never mix profiles. |
| Automatic retry | Attempt sync after cloud edits and on unlock. On iOS also retry when the open vault reconnects or returns to the foreground. Both main apps offer manual sync. |
| Edits during transfer | A late download cannot replace a newer local edit. An upload acknowledgement covers only the submitted changes. Keep later changes pending and retry them. |
| Cloud saved but the reply was lost | Recognize an identical cloud copy as success. Avoid duplicate writes and false conflicts. |
| Another tab or process saved locally | Reject the stale write, preserve the latest revision, and ask the user to reopen before editing. This includes concurrent first creation. |
| Another device changed the cloud vault | Keep both versions intact. Explain the conflict and advise exporting local changes. Do not silently merge or overwrite either copy. |
| User chooses to discard pending changes | Warn that a backup is needed to keep the local edits. After explicit confirmation and successful retrieval, replace the local copy with the cloud version, clear pending status, and lock. Cancel or download failure preserves the local copy. |

Ordinary sync must never change account credentials or encryption access. A device with pending changes must sync before changing the password or activating recovery.

## 8. Recovery

### R1. Prepare and activate a one-time recovery code

Recovery applies to cloud accounts only. A code gives its holder access to the account and vault. Advise private storage separate from email. Local profiles depend on portable backups and their passwords.

| State | What the user can do | Which code works |
| --- | --- | --- |
| No code activated | Set up recovery from an unlocked, synced vault | None |
| New code prepared | Save it, cancel, or finish later | The previously activated code, if any |
| New code activated | Recover the account or prepare a replacement | Only the newly activated code |
| Password changed or recovery completed | Prepare and activate another code | None until activation |

- **Web.** Automatically prepare a code after new vault setup, migration, password change, and successful recovery. Offer setup again on password unlock if missing. In Settings, show whether recovery is active and let the person save or replace a code. Offer copy and text download. Require confirmation of private storage before **Save and continue** activates it.
- **iOS.** Offer generation in Settings. Display selectable text and allow download. Enable activation of a newly generated code after a successful file save. After password change or recovery, direct the person to Settings for a replacement.
- **Both.** Include the full code, privacy warning, activation instructions, and recovery steps in the file. Support existing `PHOOEY1` codes. Copying, downloading, or viewing a code alone never activates it.
- If activation fails, keep the prepared code available while the vault remains open and explain how to retry. After locking, allow the user to paste a previously saved code in Settings for activation. Reject a different profile's code, a consumed code, or an out-of-date vault. Never keep a readable copy of the recovery secret for later retrieval.

### R2. Recover access

1. From sign-in or a locked cloud profile, accept the complete saved code and a new password of at least 15 characters, entered twice. The code identifies the account. Do not require the old password or access to the inbox.
2. Block recovery if the affected device profile has pending edits. Direct the user to sync them or export them and remove the local profile before proceeding.
3. Validate the code and open the latest cloud vault on the device. Protect it with the new password. Only complete if that cloud version is still current.
4. As one operation, update sign-in and vault access, permanently consume the code, revoke all previous sessions, and create one replacement session. Clear obsolete remembered unlock on the recovering device.
5. Open the recovered vault with all entries intact. Explain the old code has been used, offer replacement setup, and offer to set up device unlock again.
6. A malformed, invalid, consumed, or stale attempt must leave the vault and credentials intact. An interrupted attempt must survive restart without saving the password or code in readable form. An identical retry after a lost reply may resume the same successful session while valid. It cannot choose a different password or issue another session. Only an uncommitted attempt can be canceled and restarted. Once canceled, it cannot complete later.

## 9. AutoFill

### F1. Website authorization

Let users enter comma-separated domains during manual addition or edit them later. Trim and lowercase hostnames. Accept full domain names up to 253 characters with letter, digit, or internal hyphen labels and a 2–63 letter final suffix. Reject URLs, ports, paths, wildcard rules, IP addresses, and bare local names. Clearing the list removes site-specific suggestions and fill permission without affecting copying.

Match the exact hostname. Approving `example.com` does not approve `login.example.com`, `example.com.evil.test`, or any other site. Add each subdomain explicitly. An entry's service name, icon, or account email can never authorize a website.

### F2. Apple system AutoFill

- Explain how to enable Phooey as a verification-code provider and offer a shortcut to system settings.
- Make suggestions identifiable by service, account, and profile for each approved domain. Keep them current after edits, sync, imports, and removal. Never let a stale update restore a removed suggestion.
- Require interaction for each request. Let the user select a profile and authenticate. Device-only profiles require device-owner authentication. Cloud profiles use the vault password or previously enabled device authentication. Require fresh authentication for every fill, including when the main app is already open. Keep password-based AutoFill available when device unlock is disabled.
- For a specific suggestion, permit only that profile and entry. For a site request, show matching accounts only. When the system supplies no site or entry, allow manual choice from the unlocked profile.
- If nothing matches, explain how to add the exact domain. On selection, return a freshly generated code to the system. Cancel, backgrounding, changing profiles, or failed authentication must prevent disclosure of the previous selection.

### F3. Chrome and Firefox

1. Find one unlocked Phooey Auth web tab in the current window or show an action to open the web app. Offer a choice when several are unlocked. Enter passwords only in the app. No extension import or export.
2. Show the current HTTPS hostname or explain why fill is unavailable. List matching accounts first, then the rest. Show current codes, automatic rollover, manual refresh, copy, and lock. Open the web app for edits and sync. Refresh checks the current document and requests web sync.
3. Permit copying any available code. Enable **Fill** only for an exact approved HTTPS hostname. Require a user action per fill. Recheck the active page and its origin at insertion time. Restrict filling to the top-level page. Require no continuous access to other sites or background network connection.
4. Prefer visible, enabled, editable fields explicitly marked for one-time codes. Otherwise consider clearly identified OTP, TOTP, verification code, one-time code, or 2FA code fields. Fill one unambiguous field, or a single group of one-character fields in the same form with exactly one field per digit.
5. Generate the code at the moment of fill, notify the page of the input, and leave focus on the filled field or last digit. Leave review and submission to the user. If the page changed, fields are ambiguous, or no safe target exists, fill nothing and offer Copy.
6. Use the web vault’s existing lock deadline. Opening or using the popup never extends it. Lock in the popup locks the selected web profile. Closing the popup discards the displayed data. A reopened popup checks the web tab again. Expiry, browser restart and profile changes never restore a previous extension session.

## 10. Trust and usability

- **End-to-end encryption.** Encrypt vaults on the device before local storage or sync. Only authorized clients may decrypt them. The service must never receive readable setup keys, generated TOTP codes, entry labels, favorites, domain lists, raw passwords, unprotected vault keys, recovery secrets, device unlock keys or biometric data. Generate codes and resolve service identities locally. Keep account and vault responses out of shared caches, third-party analytics, and logs.
- **Limits of recovery.** Explain that support cannot decrypt a vault. Someone who loses every working unlock method, activated recovery code, and usable backup may permanently lose access. A cloud password change cannot erase old offline copies, exported files, or copied setup keys.
- **Necessary disclosures.** The service can know the account email, password verifier and public derivation parameters, sessions, timestamps, encrypted data size, and sync version. Email delivery needs the recipient and confirmation code or link. Apple suggestions use domain and label metadata. A site receiving a filled code can read that code. Keep each disclosure limited to its purpose.
- **Isolation.** Enforce account ownership for every vault, credential, session, and recovery action. Use single-use password proof challenges bound to the account, purpose and pending session. Expire incomplete proof exchanges after five minutes. Reject untrusted origins. Authentication failures must reveal no vault contents.
- **Attempt limits.** Within each fixed 15-minute window, allow up to five email sends per address across signup and sign-in, ten combined password sign-in and reauthentication attempts per address, and twenty recovery requests per account. Apply a shared per-network-address request count with thresholds of 100 for authentication requests and 600 for other service requests. On throttling, explain that the user can retry later. Signup's five guesses per code remain independent of these windows.
- **Failure handling.** Prevent duplicate submission while work is pending. Give a clear next action for invalid input, failed delivery, expired sessions, offline or unavailable storage, conflicts, denied permissions, failed copy, and failed file operations. Preserve good data. Never echo a setup key, credential, or entire failed import line in an error.
- **Accessible operation.** Support keyboard and assistive-technology access to account actions. Identify the affected entry, favorite state, countdown, copy result, and errors without relying on an icon alone. Make confirmation codes pasteable as one value. Keep hidden controls inaccessible. Support long names, eight-digit codes, and three-digit countdowns on phone, tablet, and desktop.

## 11. Release acceptance

Run these scenarios with test accounts and disposable secrets. Each row describes an observable outcome required for acceptance.

| ID | Scenario | Pass condition |
| --- | --- | --- |
| 01 | Open both public entry links with no saved profile. | Each opens the intended access flow. No example codes enter a real vault. Web offers cloud access. iOS also works locally. |
| 02 | Start a local profile in airplane mode, add an entry, restart, copy it, then export and restore. | Codes work throughout. Restoration creates a separate profile. The original remains intact. |
| 03 | Try five wrong signup codes, then the correct one. Repeat with a fresh code and two simultaneous completions. | The exhausted challenge fails. The fresh challenge creates exactly one account and cannot overwrite credentials. |
| 04 | Sign up with a password, then sign in on a second device. Try a valid email link alone. | One password entry opens the same vault. The link alone leaves codes locked and cannot be reused. |
| 05 | Try 14 characters, a mismatched confirmation, then a valid 15-character password. Decline device unlock and later enable it. Cancel an unlock, retry and disable it. | Invalid setup never creates a vault. Password and offline AutoFill work with device unlock off. Cancellation reveals nothing. Fresh owner verification opens only the enrolled profile. Disabling it removes local access through that method. |
| 06 | Use two entries for one issuer. Star one, filter, search, copy, edit its domains, and cancel deletion. | Only the intended entry changes. Copy and favorite actions are independent. Cancel preserves both entries. |
| 07 | Use the public test key `JBSWY3DPEHPK3PXP` with SHA-1 and a 30-second period. | At Unix second 59, six digits give `996554`. At second 240, seven digits give `0964230`. Copy and fill after rollover return the new digits. |
| 08 | Check all three algorithms, periods of 15 and 120 seconds, and 6, 7, and 8 digits across clients. | The same key, settings, and instant give identical results everywhere. The countdown resets at the correct boundary. |
| 09 | Import valid links around a malformed fourth line, then correct it and repeat the import. | The first attempt identifies the error without exposing a key or adding partial data. Reimporting the corrected set adds zero existing entries. |
| 10 | Export a filtered vault, change its password, and use the original backup on web and Apple. | The original export-time password opens the entire snapshot, including favorites and domains. Each client uses the destination in section 6. |
| 11 | Decline plaintext export, then acknowledge it and reimport into an empty vault. | Cancel produces no file. Approved transfer reproduces every account's code parameters without granting domain permissions. |
| 12 | Edit offline, relaunch, reconnect, edit again during upload, and drop a successful response. | All edits survive and converge without duplicates or a false conflict. A late download cannot overwrite an edit. |
| 13 | Change the same vault independently on two devices, then try to sync and change credentials from the stale one. | Both copies survive. Security settings stay unchanged. The user can export local work before explicitly reloading the cloud copy. |
| 14 | Refresh an unlocked web tab at minute 14, stay active, and test another session after revocation. | The first locks at the original deadline. The revoked session cannot restore on refresh. |
| 15 | Lock or switch profiles during sign-in, decryption, sync, and AutoFill. Background the Apple app with a sensitive task open. | No late result reveals old data. Inactive content is concealed. Returning to the cloud profile requires unlock. |
| 16 | Prepare a replacement code, close before activation, then activate it from the saved file. | The previous code stays active until successful replacement. A code for another profile is rejected. |
| 17 | Recover on a new device, lose the success reply, restart, and retry with the same information. | The original entries and one replacement session are restored. Old sessions lose cloud access. The consumed code cannot start another recovery or be reactivated. |
| 18 | Change a password with multiple sessions, active recovery and device unlock enabled. After five minutes, unlock with the newly enrolled device method and try to activate a replacement recovery code. | Only the initiating session remains. The new password opens all entries. The previous recovery code is invalid and the old local device key is gone. A fresh password check is required after five minutes. |
| 19 | Try both extensions on an exact approved site, an unapproved subdomain, an HTTP page, a split code form, and two ambiguous fields. | Only approved, unambiguous HTTPS targets receive digits. No automatic submission occurs. Copy remains available. |
| 20 | Open and close the popup, change profiles, lock the web app, close the tab, restart the browser and revoke a site permission during a fill. | The popup sees only one unlocked web profile. An old selection cannot copy or fill. No extension credentials or cached codes survive. |
| 21 | On a physical iPhone or iPad, deny camera access, then scan a valid setup QR, use system AutoFill, change domains, and remove the entry. | Manual entry remains available. Scanning adds one reviewed entry. Device verification and exact matching work. Obsolete suggestions disappear. |
| 22 | Open older local and separate-password cloud profiles, including a failed migration attempt. | Existing codes survive failure and success. Subsequent access uses the correct device or account credential. |
| 23 | Import a damaged backup, an oversized file, and a batch exceeding 3,000 entries. | Each fails without exposing secrets or replacing good data. |
| 24 | Sign out, remove a cloud profile locally, then sign in again. | Sign-out retains the encrypted copy. Removal clears this device's profile. Signing back in retrieves the cloud vault without affecting other profiles. |
| 25 | Add a key on web, sync to iOS, change favorites and domains there, then sync back and remove the entry. | Both clients generate the same code at the same instant. Edits and removal propagate in both directions. The live extension reflects each web change without file transfer. |
| 26 | Open a cloud profile with Face ID or Touch ID and export a backup. Restore it on a second device. Also export a local-only profile. | Cloud export verifies the vault password. The file opens with its export-time password. The local-only export requires a separate confirmed backup password. Neither file transfers device unlock access. |
| 27 | Use two different cloud accounts on one device. Attempt to use one profile's session, recovery code or remembered device unlock to change the other. | No cross-account access or modification occurs. Each profile's sessions and pending changes remain independent. |

# Phooey Auth email delivery

## Preview

Run `npm run dev` on loopback and use disposable addresses ending in `@example.test`. The preview shows a test code in the app and simulates a delivery receipt. It never sends the message. The release API requires the configured Auth origin and `LOCAL_PREVIEW=0`.

Run `npm run release` with Node 24 to generate the binding types, check the source, build the app, site and mail consumer, and exercise the bundled Workers in Miniflare. To repeat the delivery checks alone after that build, run `node tests/delivery.mjs`. The harness substitutes an in-memory mailbox and pushes synthetic queue events through the consumer and named service entrypoint. No DNS, live sender, paid service or external inbox is involved.

## Before enabling mail

Verify the deployed resources against these settings.

1. Use an isolated Auth project. Verify the sending domain `notify2.phooey.foo`, its DNS authentication, sender identity and capacity with [Cloudflare Email Sending](https://developers.cloudflare.com/email-service/platform/limits/). Check mail to controlled test inboxes before opening registration. Keep tracking, raw message previews and body logging disabled.
2. Configure the `phooey-auth-2` Worker from `server/cloudflare.config.ts` with the restricted `MAIL` binding for `codes@notify2.phooey.foo`. Supply independent random `ROUTE_KEY` and `LIMIT_KEY` secrets and the release settings described in [README](README.md). Keep a protected backup of the routing key. Check the SQLite namespaces and the named `MailEvents` export. Keep public signup closed during setup.
3. Create a private Queue named `phooey-auth-2-delivery`. Route all six [Email Sending events](https://developers.cloudflare.com/queues/event-subscriptions/events-schemas/) for the sending zone into that Queue. For the prefix `cf.email.sending.message.` include `delivered`, `deferred`, `failed`, `bounced`, `rejected` and `complained`. Limit producer and administrative permissions to this integration. Anyone allowed to enqueue arbitrary messages could impersonate a provider event. The field checks are additional filtering.
4. Configure `phooey-auth-2-mail-events` from `mail/cloudflare.config.ts`. Set the secret `EMAIL_ZONE_ID` to the sending zone’s 32 lowercase hex digits. Its only service binding is `EVENTS` targeting the `MailEvents` export on `phooey-auth-2`. It needs no public route, account namespace, routing key or email-send permission. Use batches of at most 10 with a one-second batch timeout, five-second retry delay and ten retries.
5. Restrict access to queue bodies. They can include recipient, subject and SMTP metadata. Minimize queue retention, review provider retention separately, and monitor aggregate age, retries, exhausted messages and rejection rates. Keep addresses, credentials, challenge IDs, email bodies and link fragments out of logs. Agree on an incident owner and a procedure for closing signup if delivery is delayed.

## What confirms delivery

The [Workers sending API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) provides a message identifier. The account reserves a challenge before sending. Only a matching delivered event permits use. The mail consumer checks source, zone, domain, sender, status and terminal flag. It sends only an outcome and a digest of the provider ID and canonical recipient to Auth. There is no public delivery endpoint.

Each digest gets an isolated SQLite receipt. Early events may wait up to 16 minutes. Matched records expire by the challenge deadline. A duplicate cannot extend a deadline. Deferred events cannot reverse a delivery. A terminal failure invalidates the matching unspent generation, even if a delivery event also arrives. A new code replaces the previous signup code. The account rechecks the receipt when processing the user’s request. Expiry checks apply on read even if a cleanup alarm runs late.

A code lasts ten minutes with five guesses. Signup and link requests share a limit of five sends per address per fixed 15-minute window. A sign-in link lasts 15 minutes and selects the account once. The normal password step still applies.

| Signal | Client action |
| --- | --- |
| 425, pending or deferred | Preserve input. Retry after five seconds. No guess is consumed. |
| 401, unavailable or incorrect | Check the code, request another, or sign in directly if a link is unavailable. |
| 410, invalidated | Check the address and request a replacement. |
| 429, throttled | Wait for the next rate window. |
| 503, unavailable | Check service health. Never bypass delivery checks. |

## Live acceptance still required

Use consenting test inboxes. Check the actual message ID and recipient correlation, inbox delivery and duplicate or delayed notices. Test rejection and bounce paths with provider-approved test facilities. Confirm the old code stays invalid after replacement, preview fields are absent, a link cannot open a vault, and both mail clients render the text and HTML versions. Observe cleanup after the deadlines and confirm raw data stays out of logs. If the subscription stops, keep the gate closed and restore the integration before retrying.

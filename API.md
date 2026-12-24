# Phooey Auth service contract

This development preview uses the [machine-readable contract](api/openapi.json) for **31 HTTP operations on 30 paths**. The two operation status and cancellation paths each support two kinds of request. The client libraries expose 33 actions. The planned service origin is `https://auth2.phooey.foo/v1`. For local testing use the loopback Worker in the [setup instructions](README.md).

## Upgrading this preview

Update the Worker, web bundle and Apple app together. Save an encrypted backup and verify it opens before replacing a preview with unsynced edits. Finish outstanding password or recovery changes on the original build first. Close older tabs. The earlier `/api/` requests are rejected. There is no redirect that could forward credentials. Portable v2 backup files remain compatible. New credentials use [versioned key records](KEYS.md) inside the [signed snapshot](SNAPSHOTS.md). The master field uses a 202-character record and auth contains two records separated by a period. Earlier 96-character pairs remain readable. Upgrade both fields together when rotating credentials. The offline extensions do not call this API. There is no historical cloud migration endpoint.

## Changing an operation

Edit [the contract source](api/contract.mjs). Run `npm run contract` and inspect the resulting OpenAPI document, [TypeScript definitions](src/api.generated.ts) and [Swift rules](ios/App/API.generated.swift) together. The [browser transport](src/transport.ts) uses generated argument and return types. The [Apple transport](ios/App/Wire.swift) uses a generated action enum and validates fields before decoding client models. The Worker applies the contract before account dispatch and checks successful replies. Both clients also check snapshot consistency. Schema validation is only one layer. Signature verification, scope, expiry, decryption and local revision checks still apply.

Run `npm run check` to detect drift, type-check and run unit tests. To check the published document with [OpenAPI Spec Validator](https://openapi-spec-validator.readthedocs.io/en/latest/), run `python3 -m openapi_spec_validator api/openapi.json` in an environment with that package. Run `npm run release` and `npm run integration` for release-bundle and client checks. The document follows [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html). Generic HTTP clients need custom handling for dynamic cookie names, signatures and sealed results.

## Request rules

- Use the exact origin and path without query parameters. [Cloudflare Worker-first routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) keeps API paths out of the single-page fallback. GET requests have no body. Send JSON as UTF-8 with `Content-Type: application/json` and a known body length for POST and PUT. The message limit is 2,100,000 bytes. Clients refuse redirects, unexpected fields and oversized successful responses, including streams of unknown length.
- Browser writes require the matching Origin. A browser GET without Origin requires same-origin Fetch Metadata. Session-bound calls use the specific Secure, HttpOnly cookie named `__Host-pa-{session}`, plus `X-Phooey-Route`, `X-Phooey-Session` and `X-CSRF`. The Apple app sends `X-Client: apple`, omits Origin and cookies and uses a bearer token on secured requests with the same three headers.
- A route selects an account object. It grants no access. Grants, one-use link secrets, operation capabilities and revocation tickets use the corresponding `X-Phooey-Grant`, `X-Phooey-Link`, `X-Phooey-Capability` and `X-Phooey-Revoke` headers. Never log the headers, target identifiers, request bodies or responses. Use the random response `X-Request-ID` for short-lived incident correlation. Responses carry `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
- Email verification gates registration. A sign-in link selects the account and still requires the password exchange. The proof exchange uses start and finish calls. Reauthentication for sensitive operations does not extend the original session deadline.

## Reading and writing a vault

New writes carry a [signed revision 2 cloud payload](SNAPSHOTS.md). The HTTP API stays at /v1. Complete the Worker and client upgrades together. Once the account accepts a signed payload it requires that format for all later writes. JSON keys use literal ASCII identifiers. Reject duplicate fields and nesting deeper than 16 levels before decoding service responses or accepting operations.

1. Fetch `GET /vault`. Check the vault, account, epoch, version and ciphertext digest against the authenticated response and local profile. The strong entity tag is the quoted string `"vaultUUID.epoch.version"`. The digest is lowercase hexadecimal SHA-256 over the bytes obtained by decoding the canonical Base64 snapshot box. The encrypted access metadata is available separately with `GET /vault/access`.
2. For a verified local copy, set `If-None-Match` to that tag. Authorization still runs. Accept a bodyless 304 only when both the returned tag and `X-Vault-Digest` agree with the local copy. On a 200 validate and decrypt before adopting. Recheck the profile, local revision and pending edits.
3. For `PUT /vault`, freeze the signed next version and operation UUID in local storage. Set `If-Match` to the base tag and supply `X-Vault-Epoch` and the new `X-Vault-Digest`. Preserve the exact snapshot string inside the JSON body. The existing signature covers the UTF-8 bytes of `JSON.stringify(["vault/write", operation, snapshot])`. The Worker verifies the signature, checks unchanged credential fields and commits the snapshot and receipt in one transaction. See [HTTP conditional requests](https://www.rfc-editor.org/rfc/rfc9110.html#section-13).
4. Verify the committed epoch, version and digest. Acknowledge only that local revision. If the response is lost, retry the identical signed operation. A matching receipt lasts 24 hours and can acknowledge an earlier write even when a later version exists. The caller must still be authorized. If no receipt remains, compare the current encrypted copy before deciding whether to resolve a conflict. Preserve any later local edit.

## Account changes and errors

Password change and recovery have their own operation journal. Use the matching capability and `X-Operation-Kind` of `password` or `recovery` for `POST /operations/status` and `POST /operations/cancel`. Web recovery also uses an operation-specific HttpOnly cookie to resume a committed session. Status returns only pending, committed, canceled or expired. Resume a committed change using the original request and its protected client reply key. Never generate a replacement operation while the first outcome is uncertain.

| Result | Handling |
| --- | --- |
| 400, 413, 415, 422, 428 | Correct invalid input, size, media type, digest or missing precondition. Preserve saved data. |
| 401, 403 | Lock the affected rejected session on 401. For missing authority or recent proof, obtain the required authorization. |
| 409, 412 | Keep both copies. Resolve a previous operation or review conflicting edits. |
| 410, 425 | Request a new expired message or wait for pending delivery. |
| 429 | Honor the server delay in seconds, including manual sync. |
| 5xx or network loss | Keep the encrypted outgoing request. Resolve an uncertain commit before attempting another change. |

These checks were exercised with disposable accounts. They do not establish resistance to compromise of the origin, an independent protocol review or production readiness.

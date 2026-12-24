# Signed cloud snapshots

This development preview writes revision 2 of the encrypted cloud payload. It keeps the existing HTTP routes, account identity, password, recovery code, and browser and Apple cache formats. The cloud payload is independent of a portable backup. Browser extensions continue to read exported files and have no account session.

## What a reader checks

1. Check the account, vault, revision, credential epoch, field types and byte limits before adopting a change. Compare the response with the saved copy. A same-version read must reproduce the same metadata and ciphertext. A newer ordinary write must retain the access fields. Only an authenticated credential change or a verified sign-in can move to a newer key epoch.
2. Establish the master key through the selected unlock path. Open the protected signing seed with the master for current credentials and require the corresponding Ed25519 public key to equal the pinned snapshot key. Open the wrapped Auth key. The Worker receives neither of these clear keys.
3. Reconstruct the associated data and verify the persistent signature below. A valid server response, an ETag or a transport digest alone cannot authorize a replacement. The Worker separately checks the request signature, operation, session, digest, current epoch and write preconditions.
4. Open the outer stream with a separate collection key and authenticate each entry with the Auth key. Require a final tag for each stream, a valid count, exact length framing, unique IDs and valid canonical records. Only publish the fully verified set. Errors leave the previous encrypted copy available.

## Wire representation

The HTTP snapshot contains the existing owner, vault, epoch, version, salt, master, auth, publicKey and box fields. The public key, salt and box retain canonical padded Base64. See [access records](KEYS.md) for master and auth encoding. New framing inside box is binary. It uses no additional Base64 layer. The complete box is limited to 2,000,000 encoded characters or 1,500,000 decoded bytes.

| Offset in decoded box | Length | Contents |
| --- | ---: | --- |
| 0 | 6 | ASCII PHOOEY |
| 6 | 1 | Format 2 |
| 7 | 1 | Suite 1 |
| 8 | 36 | ASCII UUID of this operation, preserving case |
| 44 | 64 | Detached Ed25519 signature |
| 108 | Remaining bytes | Collection secretstream header and one final message |

A new account generates its first snapshot UUID locally. Ordinary edits, recovery and password changes reuse the operation UUID of the corresponding signed request. Replaying an acknowledged operation uses the original bytes. A new operation receives fresh streams.

The associated data for both levels is UTF-8 JSON with no whitespace. The outer array contains the strings `phooey-cloud-2`, `secretstream-ed25519-1`, followed by an array of nine strings in this order.

```text
owner, vault, decimal version, decimal epoch, publicKey, salt, master, auth, operation
```

The fields use the exact wire spelling, with positive, bounded, canonical decimal strings. The signature covers the concatenation of the associated data, the four-byte big-endian length of the complete decoded box, and the 32-byte SHA-256 digest of everything from byte 108 onward. The signing key is the existing account Ed25519 key. The Worker verifies the stored signature independently of the request signature. See the [libsodium signature API](https://doc.libsodium.org/public-key_cryptography/public-key_signatures).

The outer key uses [HKDF-SHA256](https://www.rfc-editor.org/rfc/rfc5869) with the 32-byte master as input, a 32-byte all-zero salt, UTF-8 info `phooey-auth-v1/snapshot-collection-v2` and a 32-byte output. Each encrypted entry and the outer collection use a fresh [libsodium secretstream](https://doc.libsodium.org/secret-key_cryptography/secretstream) with XChaCha20-Poly1305, a 24-byte stream header and 17 bytes of overhead for one final message.

The outer plaintext starts with the four-byte big-endian entry count. Each entry follows in order as a four-byte big-endian length and exactly that many encrypted bytes, including its stream header. The maximum packed plaintext is 1,499,851 bytes. An empty snapshot uses 153 bytes after decoding Base64. At most 3,000 entries are allowed.

Each entry plaintext is the UTF-8 JSON array `[2, vault, row]`. The Rust core uses the fixed ASCII property order below. The last-change timestamp is optional for older undated entries and uses integer Unix milliseconds. The ID is a lowercase UUID and domains are sorted, unique, exact ASCII names. Decoding validates the schema and compares the bytes with a fresh canonical encoding. This restricted schema uses integers, strings, booleans and arrays. See [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) for JSON canonicalization.

```text
account, algorithm, digits, domains, favorite, id, issuer, modifiedAt, period, seed
```

## Upgrading and limits of this implementation

Update all three online components together. Preserve an encrypted backup first. Previously registered preview accounts can finish queued writes from the earlier preview until the first signed-format snapshot commits. The next edit or credential change writes revision 2. After adoption the Worker rejects unsigned-format updates and both clients refuse to downgrade on refresh. Unknown versions under the PHOOEY marker fail closed. The fixture in tests/native/preview-cloud.json is an encrypted synthetic snapshot from this project's prior development build. It does not establish compatibility with an unrelated historical app.

New credentials use [contextual key records](KEYS.md). Ordinary writes keep the current credential epoch and its access format. Password changes and recovery replace the keys and update earlier records. This preview requires independent protocol review. A fresh client cannot prove the server returned the latest valid revision. A compromised origin can change a web client, and an attacker with an unlocked endpoint can access codes.

## Reproduce the checks

Run `npm run check` for unit tests and `npm run integration` on macOS for the isolated Worker and native checks. The capacity case creates 3,000 disposable entries sized to fill the final byte. It checks one extra byte, one extra entry, identity collisions, replay, metadata, a conditional read, native editing, and a complete read back on web. The two writers use different library adapters. Keep production accounts and real setup keys out of these tests.

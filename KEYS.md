# How Phooey Auth protects vault keys

This is the access format for the development preview. Use disposable accounts until a security review and physical device tests are complete. The design borrows the key hierarchy from Ente. The formats and account service are specific to Phooey Auth.

## From password to codes

1. The client generates a random master key, a random Auth key for entries and an independent random Ed25519 signing seed. Each is 32 bytes. The signing seed creates the account's signing key pair. The Worker receives the public key.
2. Argon2id derives a 32-byte key from the exact password and a fresh 16-byte salt with 64 MiB, three passes and four lanes. The client uses the result to protect the master key. A separate login secret comes from HKDF-SHA256 with the label `phooey-auth-v1/srp-login`. Password authentication uses an SRP verifier and proofs. The Worker sees the verifier and salts. Password strength matters even with an expensive KDF.
3. The master opens two separate encrypted records, one for the Auth key and one for the signing seed. The client checks the corresponding public key against the snapshot. The Auth key opens individual entries. A different key derived from the master opens the enclosing collection. See [signed snapshots](SNAPSHOTS.md) for the ordering and integrity checks.
4. Each successful password change or recovery reset creates new master, Auth and signing keys. It also updates the password salt, login verifier, credential epoch and encrypted contents together. Old exports keep their original password. A routine vault edit leaves these keys in place.
5. Recovery has its own random secret and separate proof and wrapping keys. The active recovery record holds an encrypted copy of the master. Saving a newly generated code leaves the previous code active until the new one is confirmed. Keep the active code outside this vault. An email link alone cannot decrypt the vault.

## Access record format

[Secretbox](https://doc.libsodium.org/secret-key_cryptography/secretbox) authenticates the plaintext including a fixed context constructed by the [shared core](core/src/backup.rs). Each record uses a fresh random 24-byte nonce. The 109-byte plaintext contains the following fields.

| Offset | Size | Value |
| ---: | ---: | --- |
| 0 | 4 | ASCII PAK1 |
| 4 | 1 | Purpose number in the table below |
| 5 | 16 | Owner UUID in byte order as written |
| 21 | 16 | Vault UUID |
| 37 | 8 | Positive credential epoch in big-endian order |
| 45 | 32 | SHA-256 of the complete context |
| 77 | 32 | Protected key or signing seed |

The digest input is compact UTF-8 JSON of `["phooey-secretbox-1", fields]`. The fields array contains strings for purpose, owner, vault, decimal epoch, signing public key, password salt, then any additional fields below. UUID spelling is preserved. Public key and salt use canonical standard Base64. Context fields are reconstructed from the expected account and operation. After authenticated decryption the readers compare all 77 prefix bytes before releasing a key. The ordinary vault version is authenticated by the snapshot and excluded here so a normal edit can keep device access.

| ID | Purpose | Protected material | Additional fields in order |
| ---: | --- | --- | --- |
| 1 | password | Master under password key | None |
| 2 | auth | Auth key under master | None |
| 3 | signing | [Ed25519 seed](https://doc.libsodium.org/public-key_cryptography/public-key_signatures) under master | None |
| 4 | recovery | Master under recovery wrapping key | Recovery UUID and decimal generation |
| 5 | device | Master under device-derived key | Local profile and enrollment UUIDs |
| 6 | tab | Master under short-lived browser session material | Route, session, one-use handle, decimal expiry in milliseconds |
| 7 | local-master | Local master | Local key revision UUID |
| 8 | local-auth | Local Auth key | Local key revision UUID |

For device-only records both identity fields are the profile UUID. Epoch is 1 and both public key and salt fields are empty. Apple uses the profile revision and generates new keys on save. The separate browser development format has a key ID that lasts for the lifetime of that key pair. Neither local format is an exchange format. Use an encrypted v2 export for transfers.

Each record contains the 24-byte nonce followed by the combined 16-byte authenticator and 109-byte encrypted payload. Native local storage uses these 149 bytes directly. Text records use `k1.` followed by 199 characters of [unpadded Base64url](https://www.rfc-editor.org/rfc/rfc4648#section-5). The master field is 202 characters. The auth field is 405 characters with two complete records joined by a single period in Auth, signing order. The Worker checks the encoding and signatures. Only a client with the keys checks the contents.

## Locking a browser profile

Each saved browser profile has a random lock marker in local storage. This value carries no login credential or decryption key. Explicit lock and account switching change that profile’s marker. An unlock captures the original profile and marker, verifies both again inside the browser database transaction and checks them before publishing entries. An open tab watches both storage events and the profile lock broadcast. Each unlock deadline check also reads the current marker.

Reload is restricted to one tab holding a Web Lock. The resume key uses the client share followed by the server share as input to HKDF-SHA256. Its label is `phooey-auth-v1/tab/{profile}/{access}` using the original browser profile UUID and lock marker UUID. The client checks the marker before sending the one-use handle, after fetching the encrypted vault, during binding and before storing the rotated record. A missing marker or old resume format requires another password unlock. This coordinates cooperating tabs on a trusted origin. Code with arbitrary access to that origin could modify browser storage.

## Compatibility and tests

New accounts require the current records. Earlier development accounts with two 96-character standard Base64 records still use their original signing derivation until password change or recovery. A normal edit upgrades the signed collection independently. Clients reject mixed access formats and a downgrade from the current pair. A newly prepared recovery or device record can use the current context even for an older account. The original product's historical formats are outside this new build.

Run `npm run check` to validate purpose, account, salt, signing identity, slot, generation, session, expiry, format and corruption checks. The two fixtures in tests/native/preview-*.json contain synthetic entries from earlier builds. On macOS, `npm run integration` exercises both clients, the Worker, Apple password change and browser recovery. See [verification record](STATUS.md) for device and deployment limits.

The server sees the account identity, timing, ciphertext sizes and access metadata. A new device cannot independently establish the freshness of an otherwise valid snapshot. A compromised web origin can serve modified code. Wiping temporary byte buffers is best effort because runtimes can retain copies. These tests establish functional behavior for the cases exercised. They do not establish security against a compromised endpoint or replace independent review.

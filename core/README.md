# Phooey Core 1.0.0

This library implements account field checks, exact hostname rules, Base32, setup-link parsing and export, import duplicate planning, v2 backup validation, backup authenticated data and generation of time-based verification codes. The browser and both extension popups use the same packaged WebAssembly. The SwiftUI app and its credential provider link the native build through the C module. The host still owns clocks, new UUIDs, profile permissions, batch boundaries, revision checks, password derivation, key operations, encryption and storage.

## Build

The source package contains the WebAssembly module and static libraries. Running the app from that package does not require a Rust install. To rebuild, use Node 24 with the [Rust toolchain](https://rust-lang.github.io/rustup/installation/other.html). The current artifacts were built with Rust 1.100.1 on Apple silicon. Use Xcode with the iOS SDK for Apple targets. See [Rust iOS targets](https://doc.rust-lang.org/rustc/platform-support/apple-ios.html).

Run from the project root.

```sh
rustup target add wasm32-unknown-unknown aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
cargo fetch --manifest-path core/Cargo.toml --locked
cargo test --manifest-path core/Cargo.toml --locked
bash core/build.sh
npm run check
npm run build
npm run extensions
```

For the browser and extensions alone use `bash core/build.sh --web` with the WebAssembly target. The web-only command verifies the output against the packaged checksums. A different compiler may generate different bytes. Rebuild all targets and review the changes together when upgrading the compiler or dependencies.

- `core/wasm.js` contains the complete module encoded in Base64. The build rejects host imports. Loading, compiling and running it requires no third-party script or network call.
- `core/lib/iphoneos` has arm64. The simulator archive includes arm64 and x86_64. The macOS command-line tests use the arm64 library.
- `node core/artifacts.mjs` checks sources, generated notices, WebAssembly and the static libraries. This detects accidental drift. The checksums are stored beside the code and cannot establish a trusted build by themselves. Use a reviewed build and signed distribution before release.
- [Dependency notices](THIRD-PARTY.txt) are assembled from the locked Rust crates and included with the Apple app, web build and extension packages. Full supply-chain review is still required.

## Behavior

[The TOTP implementation](https://docs.rs/totp-rs/5.7.2/totp_rs/struct.TOTP.html) receives integer Unix seconds. Each account specifies its own SHA algorithm, period and digit count. The adapter checks that period and length are in range before invoking the library. Codes remain strings so leading zeros survive. The app accepts existing setup keys starting at 16 Base32 characters, including 80-bit keys. This compatibility requirement is the reason for the separately validated constructor.

Direct entry tolerates ASCII whitespace, hyphens, lowercase and correctly placed padding. Stored keys must already be canonical. Imported links may have nonzero unused trailing bits. The link parser clears only those bits before decoding. Malformed padding, impossible lengths and unsupported code parameters fail without displaying the input. Both adapters measure label limits in UTF-16 code units to match the existing web fields. Combining marks and emoji can use more than one unit.

Duplicate detection compares the original destination against NFC-equivalent case-sensitive issuer and account names and the canonical key. Two equal incoming entries are both kept if the original vault contained neither. Only accepted indices leave the planner. The clients assign fresh IDs to new entries.

## Signed cloud snapshots

Both online clients use the core to encode and validate revision 2 records, bind each record to its vault and construct the secretstream associated data. The [binary layout and compatibility rules](../SNAPSHOTS.md) describe the separate collection key, stored signature, account checks and count and byte limits.

## Encrypted backups

The v2 reader receives the original UTF-8 file before either platform parses the envelope. It checks the size, exact field set, integer version, declared algorithm and work factors, both UUIDs, canonical padded Base64 and decoded lengths. Duplicate keys and unknown fields fail. The same function constructs the authenticated metadata used by both readers and writers, preserving the original case of each UUID. No password, derived key or device credential passes through this interface.

The clients use [libsodium secretstream](https://doc.libsodium.org/secret-key_cryptography/secretstream) and require a final message. Rust separately validates the decrypted array, including unique identities, canonical secrets, field types, counts and timestamps. Each adapter compares the returned count with the number of rows it decoded. Only a fully validated snapshot is offered for import. A successful header check alone cannot establish authenticity.

## Host boundary

The C declarations are in [PhooeyCore.h](include/PhooeyCore.h). The interface exports revision 1. `pa_invoke` accepts a single caller-owned byte buffer and replaces the input with either output or a fixed error. Positive sizes indicate success, negative sizes indicate a safe message, and zero indicates an invalid buffer or insufficient space. Capacity is capped at 12,000,000 bytes. The file limit remains 2,500,000 bytes. The larger temporary capacity allows two account lists while planning an import.

| Action | Input | Result |
| --- | --- | --- |
| 1 | Entry fields without IDs or metadata | Validated and normalized fields |
| 2 | One UTF-8 setup URI | Validated entry fields |
| 3 | Entry fields | UTF-8 setup URI |
| 4 | Destination and source arrays of issuer, label and key triples | Zero-based source indices |
| 5 | Hostname array | Sorted, deduplicated lowercase exact hosts |
| 6 | Canonical key, algorithm, digits, period and integer seconds | ASCII digits |
| 7 | Original encrypted v2 file | UTF-8 associated data for reading |
| 8 | v2 metadata with empty header and box | UTF-8 associated data for writing |
| 9 | Authenticated or newly encoded v2 plaintext | Validated row count |
| 10 | Vault and transfer row | Canonical UTF-8 cloud record |
| 11 | Decrypted cloud record | Validated vault and row |
| 12 | Nine snapshot fields | UTF-8 associated data |
| 13 | [Key purpose and context fields](../KEYS.md) | 77-byte binary prefix for the protected key |

Inputs use UTF-8 JSON except for direct URIs and byte-oriented file and record readers. Action 13 takes metadata only. Its binary output contains no secret keys. The native wrapper clears its working buffer. The WebAssembly wrapper releases its allocation in a finally block and reacquires the memory view after each call. The library uses zeroization for the transient key and request buffers. JavaScript strings, Swift copies and runtime allocations cannot be guaranteed to disappear immediately.

## Verification

Rust tests include all 18 [RFC 6238 Appendix B](https://www.rfc-editor.org/rfc/rfc6238.html#appendix-B) answers, Base32 lengths and padding, hostname validation, safe link diagnostics, import planning and buffer bounds. The independent OTPAuth JavaScript package supplies expected values for 135 further combinations in `bash tests/interop.sh`. The script checks both the packaged WebAssembly and the Swift adapter against those values. `bash tests/setup.sh` exercises 3,000 link imports and 96 malformed batches on both surfaces. Use `bash tests/qr.sh` and `bash tests/registry.sh` for image review, permission checks and native storage tests.

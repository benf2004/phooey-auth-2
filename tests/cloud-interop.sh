#!/bin/bash
set -euo pipefail
base=ios/Frameworks/Clibsodium.xcframework/macos-arm64_arm64e_x86_64
dir=$(mktemp -d)
for f in ios/Argon/src/{argon2,core,encoding,ref,thread,blake2/blake2b}.c; do
  clang -O2 -I ios/Argon/include -c "$f" -o "$dir/$(basename "$f").o"
done
swiftc -I core/include -L core/lib/macosx -D DEBUG -enable-bare-slash-regex -module-cache-path "$dir/modules" -I "$base/Headers/Clibsodium" -L "$base" -lsodium -I ios/Argon/include "$dir"/*.o ios/Shared/{Entry,Backup,CloudCrypto,Vault,CloudCache,Registry,Identity}.swift ios/App/{CloudClient,Wire,API.generated}.swift tests/native/cloud.swift -o "$dir/check"
export SWIFT_CLOUD_CHECK="$dir/check"
node tests/cloud-interop.mjs
if [[ "${PA_INTEGRATION:-}" == 1 ]]; then node tests/cloud-capacity.mjs; fi

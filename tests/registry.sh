#!/bin/bash
set -euo pipefail
base=ios/Frameworks/Clibsodium.xcframework/macos-arm64_arm64e_x86_64
dir=$(mktemp -d)
for f in ios/Argon/src/{argon2,core,encoding,ref,thread,blake2/blake2b}.c; do
  clang -O2 -I ios/Argon/include -c "$f" -o "$dir/$(basename "$f").o"
done
swiftc -I core/include -L core/lib/macosx -enable-bare-slash-regex -module-cache-path "$dir/modules" -I "$base/Headers/Clibsodium" -L "$base" -lsodium -I ios/Argon/include "$dir"/*.o ios/Shared/{Entry,Backup,CloudCrypto,Vault,CloudCache,Registry,Identity}.swift ios/App/SuggestionPublisher.swift tests/native/{RegistryRace,Publication,SuggestionCapacity}.swift -o "$dir/registry"
"$dir/registry"

#!/bin/bash
set -euo pipefail
dir=$(mktemp -d)
swiftc -I core/include -L core/lib/macosx -enable-bare-slash-regex -module-cache-path "$dir/modules" ios/Shared/{Entry,Links}.swift ios/App/SetupQR.swift tests/native/QR.swift -o "$dir/check"
"$dir/check" "$dir"
PA_QR_IMAGES="$dir" node tests/qr.mjs
PA_QR_IMAGES="$dir" node tests/camera.mjs

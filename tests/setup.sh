#!/bin/bash
set -euo pipefail
dir=$(mktemp -d)
export PA_SETUP_FIXTURES="$dir/cases.json"
export PA_SETUP_EXPORT="$dir/links"
node --test tests/setup.test.mjs
swiftc -I core/include -L core/lib/macosx -enable-bare-slash-regex -module-cache-path "$dir/modules" ios/Shared/{Entry,Links}.swift tests/native/Setup.swift -o "$dir/check"
"$dir/check" "$PA_SETUP_FIXTURES" "$PA_SETUP_EXPORT"
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parseLines } from './src/portable.js'
const actual = parseLines(readFileSync(process.env.PA_SETUP_EXPORT,'utf8'))
const {valid} = JSON.parse(readFileSync(process.env.PA_SETUP_FIXTURES,'utf8'))
assert.equal(actual.length, valid.length)
actual.forEach((row,i) => {
  for (const key of ['issuer','account','seed','algorithm','digits','period']) assert.equal(row[key], valid[i][key])
})
console.log('Web parsed all Swift setup links.')
JS

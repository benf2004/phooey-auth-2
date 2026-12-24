#!/bin/bash
set -euo pipefail
base=ios/Frameworks/Clibsodium.xcframework/macos-arm64_arm64e_x86_64
dir=$(mktemp -d)
export DEMO_DIR="$dir"
swiftc -I core/include -L core/lib/macosx -enable-bare-slash-regex -module-cache-path "$dir/modules" -I "$base/Headers/Clibsodium" -L "$base" -lsodium ios/Shared/{Entry,Backup}.swift tests/native/main.swift -o "$dir/check"
node --input-type=module <<'JS'
import {pack} from './src/backup.js'
import {entry,generate} from './src/core.js'
import {TOTP} from 'otpauth'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
const vectors=[]
for(const period of [15,30,120])for(const digits of [6,7,8])for(const algorithm of ['SHA1','SHA256','SHA512']){
  const item=entry({issuer:'Example',account:'',seed:'JBSWY3DPEHPK3PXP',period,digits,algorithm})
  const reference=new TOTP({secret:item.seed,period,digits,algorithm})
  for(const seconds of [0,period-1,period,240,1735603200]){
    const expected=reference.generate({timestamp:seconds*1000})
    assert.equal(generate(item,seconds*1000),expected)
    vectors.push({period,digits,algorithm,seconds,expected})
  }
}
writeFileSync(process.env.DEMO_DIR+'/vectors.json',JSON.stringify(vectors))
const rows=Array.from({length:3000}, (_,i)=>({
  ...entry({issuer:'Service '+i,account:'user'+i+'@example.test',seed:'JBSWY3DPEHPK3PXP',digits:6+i%3}),
  domains:['service'+i+'.example.test'],favorite:i%2===1,modifiedAt:1735603200123+i,
}))
const make=(items)=>pack(items,crypto.randomUUID(),'only for tests 123')
await assert.rejects(make([...rows, {...rows[0],id:crypto.randomUUID()}]))
await assert.rejects(make(rows.map(r=>({...r,account:'ü'.repeat(200)}))), /size limit/)
writeFileSync(process.env.DEMO_DIR+'/capacity',await make(rows))
writeFileSync(process.env.DEMO_DIR+'/expected.json',JSON.stringify(rows))
writeFileSync(process.env.DEMO_DIR+'/sample',await pack([{...entry({issuer:'Demo',account:'test',seed:'JBSWY3DPEHPK3PXP'}),domains:['example.com'],favorite:true,modifiedAt:1735603200123}],crypto.randomUUID(),'only for tests 123'))
JS
"$dir/check" "$dir/sample" "$dir/apple" "$dir/vectors.json" "$dir/capacity" "$dir/capacity-apple"
node --input-type=module <<'JS'
import {unpack} from './src/backup.js'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [e]=await unpack(readFileSync(process.env.DEMO_DIR+'/apple','utf8'),'only for tests 123')
assert.equal(e.seed,'JBSWY3DPEHPK3PXP')
assert.deepEqual(e.domains,['example.com'])
assert(e.favorite)
assert.equal(e.modifiedAt,1735603200123)
console.log('JS opened Swift backup and verified fields.')
const expected=JSON.parse(readFileSync(process.env.DEMO_DIR+'/expected.json','utf8'))
const restored=await unpack(readFileSync(process.env.DEMO_DIR+'/capacity-apple','utf8'),'only for tests 123')
assert.equal(restored.length,3000)
for(let i=0;i<restored.length;i++){
  // On mismatch, keep setup data out of test diagnostics.
  assert.ok(Object.keys(expected[i]).every(k=>JSON.stringify(restored[i][k])===JSON.stringify(expected[i][k])), 'Unexpected field at index '+i)
}
console.log('Round-tripped 3,000 entries through both encrypted writers and readers. Both size and count limits held.')
JS

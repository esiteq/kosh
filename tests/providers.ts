import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { providers, deviceUrl } from '../src/providers.ts'

test('device flow discloses a code only to the initiator and checks status after completion', async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-auth-'))
  const cli = join(dir, 'fake-cli')
  const auth = providers(dir, () => {}, cli)
  ctx.after(() => {
    auth.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function fixture(url = deviceUrl, complete = true) {
    writeFileSync(
      cli,
      `#!/usr/bin/env node
 const fs=require('node:fs'),path=__dirname+'/connected'
 if(process.argv[2]==='login'){ console.error('Not logged in'); process.exit(fs.existsSync(path)?0:1) }
 if(process.argv[2]==='logout'){ fs.unlinkSync(path);process.exit(0) }
 const send=m=>console.log(JSON.stringify(m))
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method}=JSON.parse(line)
 if(method==='initialize')send({id,result:{}})
 if(method==='account/login/start'){
 send({id,result:{type:'chatgptDeviceCode',loginId:'private-id',verificationUrl:'${url}',userCode:'DEMO-12345'}})
 if(${complete})setTimeout(()=>{fs.writeFileSync(path,'');send({method:'account/login/completed',params:{loginId:'private-id',success:true}})},250)
 }
 })`,
      { mode: 0o700 },
    )
  }
  fixture()
  assert.equal((await auth.perform('status')).state, 'signedOut')
  assert.deepEqual(await auth.perform('login'), {
    state: 'waiting',
    code: 'DEMO-12345',
  })
  assert.ok(!JSON.stringify(await auth.perform('status')).includes('DEMO'))
  assert.equal((await auth.perform('login')).state, 'busy')
  const settled = async () => {
    for (let n = 0; n < 100; n++) {
      const { state } = await auth.perform('status')
      if (state !== 'waiting') return state
      await delay(40)
    }
    throw Error('timeout')
  }
  assert.equal(await settled(), 'connected')
  const holder = spawn('flock', [
    join(dir, 'runner.lock'),
    'sh',
    '-c',
    'echo ready; cat',
  ])
  await once(holder.stdout, 'data')
  try {
    assert.equal((await auth.perform('logout')).state, 'busy')
    assert.equal((await auth.perform('login')).state, 'busy')
  } finally {
    holder.stdin.end()
    await once(holder, 'close')
  }
  await settled()
  assert.equal((await auth.perform('logout')).state, 'signedOut')
  fixture('https://example.org')
  assert.deepEqual(await auth.perform('login'), { state: 'failed' })
  await settled()
  fixture(deviceUrl, false)
  assert.equal((await auth.perform('login')).state, 'waiting')
  assert.equal((await auth.perform('cancel')).state, 'cancelled')
  assert.equal(await settled(), 'signedOut')
})

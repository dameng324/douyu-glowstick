import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inventory, allocate, settings, defaults, clock, runTask, parseBarkUrl, sendBark } from '../src/core.js'
import { Store } from '../src/store.js'

const config = {...defaults, rooms:[{room:'1',amount:1},{room:'2',amount:2}]}
test('HTTP 200 business failures and malformed stock cannot become an empty bag', () => {
  assert.throws(() => inventory({error:403,data:{}}))
  assert.throws(() => inventory({error:0,data:{}}))
  assert.equal(inventory({error:0,data:{list:[]}}),0)
  assert.equal(inventory({error:0,data:{list:[{id:268,count:'8'}]}}),8)
})
test('fixed allocations preserve remaining stock and reject shortages', () => {
  assert.deepEqual(allocate(config,12).map(r=>r.count),[1,2])
  assert.throws(()=>allocate(config,2))
})
test('percentage allocations tolerate small inventories without overspending', () => {
  const pct = {...config,mode:'percent',rooms:[{room:'1',amount:50},{room:'2',amount:50}]}
  for(let n=0;n<100;n++) assert.equal(allocate(pct,n).reduce((a,r)=>a+r.count,0),n)
  assert.equal(allocate({...pct,rooms:[{room:'1',amount:50}]},5)[0].count,2)
})
test('settings reject duplicates, out of range percentages and invalid schedule', () => {
  assert.throws(()=>settings({...config,rooms:[config.rooms[0],config.rooms[0]]}))
  assert.throws(()=>settings({...config,mode:'percent',rooms:[{room:'1',amount:110}]}))
  assert.throws(()=>settings({...config,time:'24:60'}))
  assert.deepEqual(settings(config),config)
})
test('uses the Shanghai calendar day', () => {
  assert.deepEqual(clock(new Date('2025-01-01T16:05:00Z')),{day:'2025-01-02',time:'00:05'})
})
function mock() {return {identity:async()=>({id:'7'}),stock:async()=>8,visitRoom:async()=>{},owner:async()=> '11',send:async()=>{}}}
test('an unreachable room is skipped, an unconfirmed send is never retried',async()=>{
  const api=mock(), calls=[]
  api.owner=async id=>{if(id==='1') throw Error();return '11'}
  api.send=async r=>{calls.push(r.room)}
  assert.equal(await runTask(api,config,'7',()=>{}),'partial')
  assert.deepEqual(calls,['2'])
  api.owner=async()=> '11'; calls.length=0
  api.send=async r=>{calls.push(r.room);throw Error()}
  assert.equal(await runTask(api,config,'7',()=>{}),'review')
  assert.deepEqual(calls,['1'])
})
test('claim-only mode leaves unchanged inventory unconfirmed and never sends',async()=>{
  const api=mock(), logs=[]
  api.send=assert.fail
  assert.equal(await runTask(api,defaults,'7',m=>logs.push(m)),'done')
  assert.ok(logs.some(s=>s.includes('未确认')))
  await assert.rejects(runTask(api,config,'8',()=>{}))
})
test('settings survive restart and interrupted runs require review',()=>{
  const dir=mkdtempSync(join(tmpdir(),'glowstick-'))
  try{
    const first=new Store(dir)
    first.set('config:7',config); first.createRun('manual'); first.db.close()
    const next=new Store(dir)
    assert.deepEqual(next.config('7'),config)
    assert.equal(next.history()[0].state,'review')
    next.db.close()
  } finally {rmSync(dir,{recursive:true,force:true})}
})
test('barkUrl validation, legacy config merge, and sendBark payload', async () => {
  assert.equal(parseBarkUrl('https://api.day.app/mykey/'), 'https://api.day.app/mykey')
  assert.equal(parseBarkUrl(''), '')
  assert.throws(() => parseBarkUrl('ftp://api.day.app/mykey'))
  assert.throws(() => settings({ ...config, barkUrl: 'not-a-url' }))
  assert.equal(settings({ ...config, barkUrl: 'https://api.day.app/key///' }).barkUrl, 'https://api.day.app/key')

  const calls = []
  await sendBark('https://api.day.app/key/', '标题', '内容', async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ code: 200, message: 'success' }), { status: 200 })
  })
  assert.deepEqual(calls, [{ url: 'https://api.day.app/key', body: { title: '标题', body: '内容', group: 'douyu-glowstick' } }])
  await assert.rejects(sendBark('https://api.day.app/key', 't', 'b', async () => new Response('{"code":400,"message":"bad key"}', { status: 200 })))

  const dir = mkdtempSync(join(tmpdir(), 'glowstick-legacy-'))
  try {
    const store = new Store(dir)
    store.set('config:7', { mode: 'fixed', rooms: [], enabled: true, time: '20:47' })
    assert.equal(store.config('7').barkUrl, '')
    store.db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

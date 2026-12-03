import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/store.js'
import { createApp } from '../src/server.js'

function setup(options = {}) {
  const password = options.password || '测试密码-at-least-12'
  const dir = mkdtempSync(join(tmpdir(), 'glowstick-srv-'))
  const distDir = join(dir, 'dist')
  mkdirSync(distDir)
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><title>斗鱼荧光棒</title>')
  const db = new Store(dir)
  if (options.seed) options.seed(db)
  const app = createApp({ password, db, distDir, enableSchedule: false, browserLauncher: options.browserLauncher, notifier: options.notifier })
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        base: `http://127.0.0.1:${port}`,
        db,
        close: () => new Promise((done) => server.close(() => { db.db.close(); rmSync(dir, { recursive: true, force: true }); done() }))
      })
    })
  })
}

test('static frontend loads without browser Basic Auth popup while API stays protected', async () => {
  const password = '测试密码-at-least-12'
  const srv = await setup({ password })
  try {
    const health = await fetch(srv.base + '/healthz')
    assert.equal(health.status, 200)

    const page = await fetch(srv.base + '/')
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('www-authenticate'), null)
    assert.match(await page.text(), /斗鱼荧光棒/)

    const unauth = await fetch(srv.base + '/api/state')
    assert.equal(unauth.status, 401)
    assert.equal(unauth.headers.get('www-authenticate'), null)
    const unauthBody = await unauth.json()
    assert.ok(unauthBody.error)

    const wrong = await fetch(srv.base + '/api/state', {
      headers: { Authorization: 'Basic ' + Buffer.from('admin:wrong-password', 'utf8').toString('base64') }
    })
    assert.equal(wrong.status, 401)
    assert.equal(wrong.headers.get('www-authenticate'), null)

    const token = Buffer.from('admin:' + password, 'utf8').toString('base64')
    const ok = await fetch(srv.base + '/api/state', {
      headers: { Authorization: 'Basic ' + token }
    })
    assert.equal(ok.status, 200)
    const state = await ok.json()
    assert.equal(state.login.state, 'idle')

    const csrfBlocked = await fetch(srv.base + '/api/logout', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + token }
    })
    assert.equal(csrfBlocked.status, 403)
  } finally {
    await srv.close()
  }
})

test('sends Bark notification when a run fails and supports test notification endpoint', async () => {
  const password = '测试密码-at-least-12'
  const notifications = []
  const srv = await setup({
    password,
    seed: (db) => {
      db.set('session', { user: { id: '7', name: '测试主播' }, storage: {} })
      db.set('config:7', { mode: 'fixed', rooms: [], enabled: true, time: '20:47', barkUrl: 'https://api.day.app/test-key' })
    },
    browserLauncher: async () => { throw Error('模拟浏览器失败') },
    notifier: async (url, title, body) => { notifications.push({ url, title, body }) }
  })
  try {
    const headers = {
      Authorization: 'Basic ' + Buffer.from('admin:' + password, 'utf8').toString('base64'),
      'X-Glowstick': 'web',
      'Content-Type': 'application/json'
    }
    const testRes = await fetch(srv.base + '/api/bark/test', {
      method: 'POST',
      headers,
      body: JSON.stringify({ barkUrl: 'https://api.day.app/test-key/' })
    })
    assert.equal(testRes.status, 204)
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].url, 'https://api.day.app/test-key')

    const runRes = await fetch(srv.base + '/api/run', { method: 'POST', headers })
    assert.equal(runRes.status, 202)
    for (let i = 0; i < 30 && notifications.length < 2; i++) {
      await new Promise(r => setTimeout(r, 20))
    }
    assert.equal(notifications.length, 2)
    assert.equal(notifications[1].title, '斗鱼荧光棒任务失败')
    assert.match(notifications[1].body, /模拟浏览器失败/)
  } finally {
    await srv.close()
  }
})

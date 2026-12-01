import { chromium } from 'playwright-core'
import { setTimeout as sleep } from 'node:timers/promises'
import { inventory, business } from './core.js'

const origin = 'https://www.douyu.com'
const room = '4120796'
export async function openBrowser(storageState) {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined, headless:true})
  try {
    const context = await browser.newContext({storageState, locale:'zh-CN', viewport:{width:1200,height:800}})
    context.setDefaultTimeout(15000)
    return {context, close:() => browser.close()}
  } catch (err) { await browser.close(); throw err }
}

export class Douyu {
  constructor(context) { this.context = context }
  async get(path) {
    const response = await this.context.request.get(origin + path, {timeout:15000,headers:{Referer:origin + '/'}})
    try {
      if (!response.ok()) throw Error('斗鱼 HTTP ' + response.status())
      return await response.text()
    } finally { await response.dispose() }
  }
  async identity() {
    const cookies = await this.context.cookies(origin)
    const id = cookies.find(c => c.name === 'acf_uid')?.value
    if (!id || !/^\d+$/.test(id)) throw Error('请扫码登录斗鱼')
    const raw = await this.get('/member/cp/cp_rpc_ajax')
    let body
    try { body = JSON.parse(raw) } catch { throw Error('登录态未通过账号校验，请重新扫码') }
    if (!body?.info || !(body.info.nickname || body.info.mobile_phone || body.info.uid))
      throw Error('无法确认登录账号，请重新扫码')
    if (body.info.uid && String(body.info.uid) !== id) throw Error('账号信息不一致')
    return {id, name:String(body.info.nickname || '用户 ' + id)}
  }
  async stock() {
    const raw = await this.get('/japi/prop/backpack/web/v1?rid=' + room)
    let body
    try { body = JSON.parse(raw) } catch { throw Error('背包未返回 JSON，请检查登录态') }
    return inventory(body)
  }
  async visitRoom() {
    const page = await this.context.newPage()
    try {
      const response = await page.goto(origin + '/' + room,{waitUntil:'domcontentloaded',timeout:30000})
      if (!response?.ok()) throw Error('领取用直播间无法访问')
      await sleep(10000)
    } finally { await page.close() }
  }
  async owner(id) {
    const html = await this.get('/' + id)
    const owner = html.match(/\bowner_uid\s*[:=]\s*["']?(\d+)["']?\s*[,;]/)?.[1]
    if (!owner) throw Error('无法读取主播 ID')
    return owner
  }
  async send({ room, count }, owner) {
    const jar = await this.context.cookies(origin)
    const cookie = name => jar.find(c => c.name === name)?.value
    if (!cookie('acf_uid') || !cookie('dy_did')) throw Error('登录态缺失')
    let response
    try {
      response = await this.context.request.post(origin + '/member/prop/send', {
        headers:{Referer:origin + '/' + room, Origin:origin}, timeout:15000, maxRedirects:0,
        multipart:{rid:room, prop_id:'268', num:String(count), sid:cookie('acf_uid'), did:owner, dy:cookie('dy_did')}
      })
      if (!response.ok()) throw Error()
      const body = await response.json()
      business(body)
    } catch { throw Error('请检查斗鱼端记录') }
    finally { await response?.dispose() }
  }
  async badges() {
    const html = await this.get('/member/cp/getFansBadgeList')
    const table = html.match(/<table\b[^>]*fans-badge-list[^>]*>[\s\S]*?<\/table>/i)?.[0]
    if (!table) throw Error('未找到粉丝牌列表，请核对登录态')
    const rows = []
    for (const match of table.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const room = match[0].match(/data-fans-room="(\d+)"/)?.[1]
      if (room) rows.push({room, name:match[0].match(/data-anchor_name="([^"]+)"/)?.[1] || room})
    }
    return rows
  }
}

export class Login {
  status = {state:'idle'}
  active = false
  async start(save) {
    if (this.active) throw Error('登录正在进行')
    this.active = true
    this.status = {state:'loading'}
    let session
    try {
      session = await openBrowser()
      const page = await session.context.newPage()
      await page.goto('https://passport.douyu.com/member/login?client_id=1',{waitUntil:'domcontentloaded',timeout:35000})
      const api = new Douyu(session.context)
      const end = Date.now() + 150000
      let qr
      while (Date.now() < end) {
        if ((await session.context.cookies(origin)).some(c => c.name === 'acf_uid')) {
          try {
            const user = await api.identity()
            save({user, storage:await session.context.storageState()})
            this.status = {state:'success'}
            return
          } catch { /* Official redirects can finish setting the session over several steps. */ }
        }
        if (await page.locator('.js-scancode-box.status-scanfail').isVisible()) break
        if (await page.locator('.js-scancode-box.status-scansucceed').isVisible()) {
          this.status = {state:'confirm'}
        } else {
          const code = page.locator('.js-qrcode-con').first()
          if (!qr && await code.locator('canvas, img, table, svg').first().isVisible()) {
            const png = await code.screenshot({timeout:8000})
            qr = 'data:image/png;base64,' + png.toString('base64')
          }
          if (qr) this.status = {state:'scan', qr}
          if (await page.locator('iframe[src*="captcha" i]:visible, [class*="geetest_panel"]:visible').count()) {
            this.status = {state:'challenge'}
            return
          }
        }
        await sleep(1200)
      }
      this.status = {state:qr ? 'expired' : 'unavailable'}
    } catch { this.status = {state:'unavailable'} }
    finally { try { await session?.close() } finally { this.active = false } }
  }
}

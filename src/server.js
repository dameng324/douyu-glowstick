import express from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Store } from './store.js'
import { defaults, settings, clock, runTask, parseBarkUrl, sendBark } from './core.js'
import { Login, openBrowser, Douyu } from './douyu.js'

const hash = input => createHash('sha256').update(input).digest()

export function createApp({
  password,
  db,
  login = new Login(),
  browserLauncher = openBrowser,
  notifier = sendBark,
  distDir = resolve('dist'),
  enableSchedule = true
}) {
  if (!password || password.length < 12) throw Error('ADMIN_PASSWORD 至少需要 12 个字符')
  const expected = hash('admin:' + password)
  const app = express()
  let busy = false
  // Preserve the uncertainty of a process interruption across restarts.
  if (db.get('activeRun', false)) {
    db.set('hold:' + db.get('activeRun'), true)
    db.set('activeRun', null)
  }
  const saved = () => db.get('session', null)
  function account() {
    const session = saved()
    if (!session) throw Error('请先扫码登录')
    return session
  }
  function available() {
    if (busy || login.active) throw Error('已有操作正在进行')
  }

  app.disable('x-powered-by')
  app.get('/healthz', (_, res) => res.json({ok:true}))
  app.use((req, res, next) => {
    res.set({'Cache-Control':'no-store', 'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff',
      'Referrer-Policy':'no-referrer', 'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"})
    next()
  })
  app.use(express.static(distDir))
  app.use('/api', (req, res, next) => {
    const header = req.get('authorization') || ''
    if (!header.startsWith('Basic ') || !timingSafeEqual(expected, hash(Buffer.from(header.slice(6), 'base64')))) {
      return res.status(401).json({ error: header ? '用户名或密码错误' : '请先登录管理后台' })
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('X-Glowstick') !== 'web')
      return res.sendStatus(403)
    next()
  })
  app.use('/api', express.json({limit:'32kb'}))
  app.get('/api/state', (_,res) => {
    const user = saved()?.user
    res.json({user, config:user ? db.config(user.id) : defaults, busy, login:login.status,
      hold:user ? db.get('hold:' + user.id,false) : false, history:db.history()})
  })
  app.post('/api/login', (_,res) => {
    available()
    void login.start(session => db.set('session',session))
    res.sendStatus(202)
  })
  app.post('/api/logout', (_,res) => {
    available()
    db.set('session',null)
    login.status = {state:'idle'}
    res.sendStatus(204)
  })
  app.put('/api/config', (req,res) => {
    available()
    const user = account().user
    db.set('config:' + user.id,settings(req.body))
    res.sendStatus(204)
  })
  app.post('/api/reviewed', (_,res) => {
    available()
    db.set('hold:' + account().user.id,false)
    res.sendStatus(204)
  })
  app.post('/api/bark/test', async (req, res) => {
    account()
    const barkUrl = parseBarkUrl(req.body?.barkUrl)
    if (!barkUrl) throw Error('请先填写 Bark 推送地址')
    await notifier(barkUrl, '斗鱼荧光棒通知测试', 'Bark 通知配置正常，任务执行失败时将通过此通道提醒。')
    res.sendStatus(204)
  })

  async function withSession(session, fn) {
    const browser = await browserLauncher(session.storage)
    try {
      const result = await fn(new Douyu(browser.context))
      db.set('session',{user:session.user,storage:await browser.context.storageState()})
      return result
    } finally { await browser.close() }
  }
  app.get('/api/badges', async (_,res) => {
    available()
    const session = account()
    busy = true
    try {
      const result = await withSession(session, async api => {
        await api.identity()
        const badges = await api.badges()
        try {
          return {userId:session.user.id, badges, stock:await api.stock()}
        } catch {
          return {userId:session.user.id, badges, stock:null, stockError:'背包读取失败'}
        }
      })
      res.json(result)
    } finally { busy = false }
  })
  function startRun(trigger, day) {
    available()
    const session = account()
    const id = session.user.id
    if (db.get('hold:' + id,false)) throw Error('请先核对上次赠送记录')
    const config = db.config(id)
    const run = db.createRun(trigger)
    if (day) db.set('scheduled:' + id,day)
    db.set('activeRun',id)
    busy = true
    const logs = []
    const log = msg => { logs.push(msg); db.log(run, msg) }
    void (async () => {
      let finalState = 'failed'
      try {
        finalState = await withSession(session, api => runTask(api,config,id,log))
        if (finalState === 'review') db.set('hold:' + id,true)
        db.finish(run,finalState)
      } catch (err) {
        log(err.message)
        db.finish(run,'failed')
      } finally {
        db.set('activeRun',null)
        busy = false
      }
      if (config.barkUrl && finalState !== 'done') {
        const titles = {
          failed: '斗鱼荧光棒任务失败',
          review: '斗鱼荧光棒任务异常（待核对）',
          partial: '斗鱼荧光棒任务部分失败'
        }
        const kind = trigger === 'manual' ? '手动任务' : '定时任务'
        const accountLabel = session.user.name ? `${session.user.name} (${id})` : id
        const detail = logs.slice(-5).join('\n') || '无详细日志'
        try {
          await notifier(config.barkUrl, titles[finalState] || titles.failed, `${accountLabel} · ${kind}\n${detail}`)
        } catch (err) {
          db.log(run, 'Bark 通知发送失败: ' + err.message)
        }
      }
    })()
    return run
  }
  app.post('/api/run', (_,res) => res.status(202).json({id:startRun('manual')}))
  app.use('/api', (_, res) => res.status(404).json({ error: '接口不存在' }))
  if (enableSchedule) {
    setInterval(() => {
      if (busy || login.active) return
      const id = saved()?.user.id
      if (!id || db.get('hold:' + id,false)) return
      const config = db.config(id)
      const {day,time} = clock()
      if (config.enabled && time === config.time && db.get('scheduled:' + id) !== day)
        startRun('schedule',day)
    },5000).unref()
  }

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    res.status(400).json({error:err.message || '操作失败'})
  })
  return app
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const db = new Store(process.env.DATA_DIR || 'data')
  const app = createApp({ password: process.env.ADMIN_PASSWORD, db })
  app.listen(Number(process.env.PORT || 8080), process.env.BIND_ADDRESS || '0.0.0.0', () => console.log('Douyu Glowstick ready'))
}

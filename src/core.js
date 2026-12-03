export const defaults = { mode: 'fixed', rooms: [], enabled: false, time: '09:00', barkUrl: '' }

export function parseBarkUrl(raw) {
  if (raw == null || raw === '') return ''
  if (typeof raw !== 'string') throw Error('Bark 推送地址格式无效')
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (trimmed.length > 500) throw Error('Bark 推送地址过长')
  let url
  try { url = new URL(trimmed) } catch { throw Error('Bark 推送地址须为有效的 http(s) URL') }
  if (!['http:', 'https:'].includes(url.protocol)) throw Error('Bark 推送地址须为有效的 http(s) URL')
  return trimmed
}

export async function sendBark(barkUrl, title, body, fetchImpl = fetch) {
  const endpoint = parseBarkUrl(barkUrl)
  if (!endpoint) return
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ title, body, group: 'douyu-glowstick' }),
    signal: AbortSignal.timeout(10000)
  })
  if (!res.ok) throw Error('Bark HTTP ' + res.status)
  const data = await res.json().catch(() => null)
  if (data && data.code !== undefined && data.code !== 200)
    throw Error(data.message || 'Bark 响应异常（' + data.code + '）')
}

export function settings(input) {
  if (!input || !['fixed', 'percent'].includes(input.mode) || typeof input.enabled !== 'boolean'
      || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) || !Array.isArray(input.rooms) || input.rooms.length > 100)
    throw Error('请检查执行时间、分配方式和房间列表')
  const barkUrl = parseBarkUrl(input.barkUrl)
  const seen = new Set()
  let total = 0
  const rooms = input.rooms.map(({ room, amount }) => {
    if (typeof room !== 'string' || !/^[1-9]\d{0,11}$/.test(room) || seen.has(room))
      throw Error('房间号必须为数字且不能重复')
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1000000) throw Error('请填写有效的正整数')
    seen.add(room)
    total += amount
    return { room, amount }
  })
  if (input.mode === 'percent' && total > 100) throw Error('总比例不能超过 100%')
  return { mode: input.mode, rooms, enabled: input.enabled, time: input.time, barkUrl }
}

export function allocate(config, stock) {
  const total = config.rooms.reduce((sum, r) => sum + r.amount, 0)
  if (config.mode === 'fixed' && total > stock) throw Error('背包数量不足，未执行赠送')
  // Distribute rounding remainders consistently in descending fractional order.
  const rows = config.rooms.map(({ room, amount }, i) => ({
    room, count: config.mode === 'percent' ? Math.floor(stock * amount / 100) : amount,
    remainder: stock * amount % 100, i
  }))
  if (config.mode === 'percent') {
    const extra = Math.floor(stock * total / 100) - rows.reduce((sum, r) => sum + r.count, 0)
    const ordered = [...rows].sort((a, b) => b.remainder - a.remainder || a.i - b.i)
    for (const row of ordered.slice(0, extra)) row.count++
  }
  return rows.filter(r => r.count > 0).map(({room, count}) => ({room, count}))
}

export function business(body) {
  const code = body?.error ?? body?.code
  if (code !== 0 && code !== '0') throw Error('斗鱼业务响应异常（' + (String(code ?? '未知').slice(0, 16)) + '）')
  return body.data
}

export function inventory(body) {
  const data = business(body)
  if (!Array.isArray(data?.list)) throw Error('斗鱼背包数据格式已变化')
  const gift = data.list.find(item => String(item.id) === '268')
  if (!gift) return 0
  const count = Number(gift.count)
  if (gift.count == null || gift.count === '' || !Number.isSafeInteger(count) || count < 0 || count > 1000000000)
    throw Error('荧光棒数量无效')
  return count
}

export function clock(date = new Date()) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).format(date).split(' ')
  return { day:parts[0], time:parts[1] }
}

export async function runTask(api, config, accountId, log) {
  const user = await api.identity()
  if (user.id !== accountId) throw Error('账号已变化，请重新扫码并检查配置')
  const before = await api.stock()
  await api.visitRoom()
  const after = await api.stock()
  log(after > before ? '领取后背包增加 ' + (after - before) + ' 个' : '访问后背包无增加，未确认有新领取')
  log('当前荧光棒 ' + after + ' 个')
  if (!after || !config.rooms.length) return 'done'
  let failed = false
  for (const row of allocate(config, after)) {
    let owner
    try { owner = await api.owner(row.room) }
    catch { log('房间 ' + row.room + ' 无法读取，跳过'); failed = true; continue }
    log('提交房间 ' + row.room + '，数量 ' + row.count)
    try { await api.send(row, owner) }
    catch (err) {
      log('赠送未获成功回执，停止本次任务；再次执行前请核对背包。' + err.message)
      return 'review'
    }
    log('房间 ' + row.room + ' 已收到成功回执')
  }
  return failed ? 'partial' : 'done'
}

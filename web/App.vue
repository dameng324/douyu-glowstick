<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
const AUTH_KEY = 'douyu-glowstick:auth'
const tabs = ['任务概览','分配规则','执行记录']
const tab = ref(tabs[0]), state = ref(null), draft = ref(null), badges = ref([]), stock = ref(null)
const notice = ref(''), pending = ref(false), loading = ref(false)
const badgeRoom = ref('')
const badgesLoaded = ref(false), badgesLoading = ref(false), badgeError = ref(''), stockError = ref('')
let lastBadgeRequest
const statusText = {idle:'未登录',loading:'正在打开斗鱼登录页…',scan:'请用斗鱼 App「我的 → 扫一扫」扫码',confirm:'请在手机上确认登录',success:'登录已确认',expired:'二维码已过期，请重新获取',challenge:'斗鱼要求额外人工验证，本次扫码已暂停',unavailable:'登录页或二维码暂不可用，请重新获取'}
const resultText = {running:'执行中',done:'已完成',failed:'失败',review:'待核对',partial:'部分完成'}
const timeFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
})
function formatTime(iso) {
  return timeFormatter.format(new Date(iso))
}

function encodeBasic(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}
function loadSavedAuth() {
  try {
    const raw = localStorage.getItem(AUTH_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (typeof parsed?.token === 'string' && parsed.token) {
      return { username: typeof parsed.username === 'string' && parsed.username ? parsed.username : 'admin', token: parsed.token }
    }
  } catch { /* ignore malformed storage */ }
  return null
}
function saveAuth(username, token) {
  localStorage.setItem(AUTH_KEY, JSON.stringify({ username, token }))
}
function clearAuth() {
  localStorage.removeItem(AUTH_KEY)
}

const initialAuth = loadSavedAuth()
const authToken = ref(initialAuth?.token || '')
const authUser = ref(initialAuth?.username || 'admin')
const authenticated = ref(false)
const checkingAuth = ref(Boolean(initialAuth?.token))
const authForm = ref({ username: initialAuth?.username || 'admin', password: '' })
const showPassword = ref(false)
const authPending = ref(false)
const authError = ref('')
const authTouched = ref({ username: false, password: false })
const authSubmitted = ref(false)
const usernameInvalid = computed(() => (authTouched.value.username || authSubmitted.value) && !authForm.value.username.trim())
const passwordInvalid = computed(() => (authTouched.value.password || authSubmitted.value) && !authForm.value.password)

const locked = computed(() => pending.value || badgesLoading.value || state.value?.busy || ['loading','scan','confirm'].includes(state.value?.login.state))
const badgeKey = computed(() => {
  if (!state.value?.user) return null
  const latest = state.value.history[0]
  return [state.value.user.id, latest?.id, latest?.state].join('/')
})

let poll
function startPolling() {
  if (!poll) poll = setInterval(refresh, 2500)
}
function stopPolling() {
  if (poll) { clearInterval(poll); poll = null }
}
function resetDashboard() {
  state.value = null; draft.value = null; badges.value = []; stock.value = null
  badgeRoom.value = ''; badgesLoaded.value = false; badgeError.value = ''; stockError.value = ''
  lastBadgeRequest = null; notice.value = ''
}
function handleUnauthorized(message) {
  clearAuth()
  authToken.value = ''
  authenticated.value = false
  checkingAuth.value = false
  stopPolling()
  resetDashboard()
  authError.value = message || '认证已失效，请重新输入用户名和密码'
}

async function api(path, method='GET', body, tokenOverride) {
  const token = tokenOverride ?? authToken.value
  const res = await fetch('/api/' + path, {
    method,
    headers: {
      'X-Glowstick': 'web',
      ...(token ? { Authorization: 'Basic ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const message = data.error || '请求失败（' + res.status + '）'
    if (res.status === 401 && !tokenOverride) handleUnauthorized(message)
    throw Error(message)
  }
  return res.headers.get('content-type')?.includes('application/json') ? res.json() : null
}

function applyState(next) {
  if (!draft.value || next.user?.id !== state.value?.user?.id) {
    draft.value = structuredClone(next.config)
    badges.value = []; stock.value = null; badgeRoom.value = ''
    badgesLoaded.value = false; badgeError.value = ''; stockError.value = ''; lastBadgeRequest = null
  }
  state.value = next
}

async function refresh() {
  if (loading.value || !authToken.value) return
  loading.value = true
  try {
    const next = await api('state')
    applyState(next)
    authenticated.value = true
    notice.value = notice.value === '无法连接服务，正在重试…' ? '' : notice.value
  } catch (e) {
    if (authToken.value) notice.value = e.message || '无法连接服务，正在重试…'
  } finally {
    loading.value = false
    checkingAuth.value = false
  }
}

async function submitAuth() {
  if (authPending.value) return
  authSubmitted.value = true
  const username = authForm.value.username.trim()
  const password = authForm.value.password
  if (!username || !password) {
    authError.value = '请输入用户名和密码'
    document.getElementById(!username ? 'auth-username' : 'auth-password')?.focus()
    return
  }
  authPending.value = true
  authError.value = ''
  try {
    const token = encodeBasic(username, password)
    const next = await api('state', 'GET', undefined, token)
    authToken.value = token
    authUser.value = username
    saveAuth(username, token)
    authForm.value.password = ''
    authTouched.value = { username: false, password: false }
    authSubmitted.value = false
    showPassword.value = false
    applyState(next)
    authenticated.value = true
    startPolling()
  } catch (e) {
    authError.value = e.message || '用户名或密码错误'
  } finally {
    authPending.value = false
  }
}

function signOutAdmin() {
  clearAuth()
  authToken.value = ''
  authenticated.value = false
  checkingAuth.value = false
  stopPolling()
  resetDashboard()
  authForm.value.username = authUser.value || 'admin'
  authForm.value.password = ''
  authTouched.value = { username: false, password: false }
  authSubmitted.value = false
  showPassword.value = false
  authError.value = ''
}

async function action(fn, success='') {
  if (pending.value) return
  pending.value = true; notice.value = ''
  try { await fn(); await refresh(); notice.value = success }
  catch (e) { if (authenticated.value) notice.value = e.message }
  finally { pending.value = false }
}
async function testBark() {
  await action(() => api('bark/test', 'POST', { barkUrl: draft.value.barkUrl }), '测试通知已发送')
}
async function queryBadges() {
  if (!badgeKey.value || locked.value) return
  const userId = state.value.user.id
  lastBadgeRequest = badgeKey.value
  badgesLoading.value = true
  badgeError.value = ''
  try {
    const data = await api('badges')
    if (state.value?.user?.id !== userId || data.userId !== userId) return
    badges.value = data.badges
    stock.value = data.stock
    stockError.value = data.stockError || ''
    badgesLoaded.value = true
  } catch (err) {
    if (state.value?.user?.id === userId) badgeError.value = err.message
  } finally {
    badgesLoading.value = false
  }
}
watch([tab, badgeKey, locked], () => {
  if (authenticated.value && tab.value === tabs[0] && badgeKey.value && badgeKey.value !== lastBadgeRequest && !locked.value)
    void queryBadges()
})
function add(room='') {
  if (room && draft.value.rooms.some(r => r.room === room)) {notice.value='房间已在列表中'; return}
  draft.value.rooms.push({room,amount:1})
  badgeRoom.value = ''
}
onMounted(() => {
  if (authToken.value) {
    void refresh().then(() => { if (authToken.value) startPolling() })
  }
})
onBeforeUnmount(() => stopPolling())
</script>

<template>
<header>
  <div class="brand"><i aria-hidden="true">✦</i>斗鱼荧光棒</div>
  <span>粉丝牌管理</span>
  <button v-if="authToken" type="button" class="header-action" @click="signOutAdmin">退出认证</button>
</header>
<main>
  <article v-if="checkingAuth" class="auth-card">
    <p>正在验证本地认证信息…</p>
  </article>
  <section v-else-if="!authToken" class="auth-shell" aria-labelledby="auth-heading">
    <article class="auth-card">
      <h1 id="auth-heading">管理后台认证</h1>
      <p class="auth-hint">请输入部署时设置的用户名和密码（默认用户名为 <code>admin</code>）。认证成功后会保存在当前浏览器的本地存储中，后续访问无需重复输入。</p>
      <form class="auth-form" novalidate @submit.prevent="submitAuth">
        <div class="auth-field">
          <label for="auth-username">用户名</label>
          <input
            id="auth-username"
            v-model.trim="authForm.username"
            name="username"
            type="text"
            autocomplete="username"
            autocorrect="off"
            autocapitalize="none"
            spellcheck="false"
            enterkeyhint="next"
            required
            :aria-invalid="String(usernameInvalid)"
            :aria-describedby="usernameInvalid ? 'auth-username-error' : undefined"
            @blur="authTouched.username = true"
            @input="authError=''"
          >
          <span v-if="usernameInvalid" id="auth-username-error" class="field-error">请输入用户名。</span>
        </div>
        <div class="auth-field">
          <label for="auth-password">密码</label>
          <div class="password-wrap">
            <input
              id="auth-password"
              v-model="authForm.password"
              name="password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              enterkeyhint="done"
              required
              :aria-invalid="String(passwordInvalid)"
              :aria-describedby="passwordInvalid ? 'auth-password-error' : undefined"
              @blur="authTouched.password = true"
              @input="authError=''"
            >
            <button
              type="button"
              class="toggle-password"
              :aria-pressed="String(showPassword)"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >{{ showPassword ? '隐藏' : '显示' }}</button>
          </div>
          <span v-if="passwordInvalid" id="auth-password-error" class="field-error">请输入密码。</span>
        </div>
        <p v-if="authError" role="status" class="message auth-error">{{ authError }}</p>
        <button type="submit" class="primary auth-submit" :disabled="authPending">{{ authPending ? '正在验证…' : '登录管理后台' }}</button>
      </form>
    </article>
  </section>
  <template v-else>
  <nav aria-label="管理页面"><button v-for="name in tabs" :key="name" type="button" :aria-current="tab===name?'page':undefined" @click="tab=name">{{name}}</button></nav>
  <p v-if="notice" role="status" class="message">{{notice}} <button type="button" class="quiet" @click="notice=''">关闭</button></p>
  <p v-if="!state">正在连接服务…</p>
  <template v-else>
  <section v-if="tab===tabs[0]">
    <h1>任务概览</h1>
    <article class="account"><div><small>斗鱼账号</small><h2>{{state.user?.name || '连接斗鱼账号'}}</h2>
      <p v-if="!state.user || !['success','idle'].includes(state.login.state)">{{statusText[state.login.state]}}</p>
      <p v-else>账号 ID {{state.user.id}}</p>
      <button type="button" class="primary" :disabled="locked" @click="action(() => api('login','POST'))">{{state.user?'重新扫码':'获取登录二维码'}}</button>
      <button v-if="state.user" type="button" :disabled="locked" @click="action(() => api('logout','POST'))">退出账号</button>
    </div><div v-if="state.login.qr" class="qr"><img :src="state.login.qr" alt="斗鱼官方登录二维码"></div></article>
    <div class="grid"><article><small>背包荧光棒</small><strong>{{stock ?? '—'}}</strong><small v-if="stockError">{{stockError}}</small></article>
    <article><small>每日任务 · 北京时间（24小时制）</small><strong>{{state.config.enabled?state.config.time:'已关闭'}}</strong><button type="button" @click="tab=tabs[1]">设置定时任务</button></article></div>
    <article class="row"><div><h2>手动执行</h2><p>访问直播间领取，按已保存的规则赠送荧光棒。</p></div>
      <button v-if="state.hold" type="button" :disabled="locked" @click="action(() => api('reviewed','POST'),'已解除暂停')">已核对背包，解除暂停</button>
      <button v-else type="button" class="primary" :disabled="locked || !state.user" @click="action(async () => {await api('run','POST');tab=tabs[2]})">开始任务</button></article>
    <article aria-labelledby="badges-heading">
      <div class="badge-header"><h2 id="badges-heading">我的粉丝牌</h2>
        <button type="button" :disabled="locked || !state.user" @click="queryBadges">{{badgesLoading ? '正在刷新…' : '刷新背包和粉丝牌'}}</button>
      </div>
      <p v-if="badgeError" role="status">{{badgeError}}{{badgesLoaded ? '（显示上次读取结果）' : ''}}</p>
      <div v-if="badges.length" class="badge-scroll">
        <table class="badge-table" aria-labelledby="badges-heading">
          <thead><tr><th>主播名称</th><th>房间号</th><th>粉丝牌等级</th><th>粉丝牌排名</th><th>今日亲密度</th><th>亲密度</th></tr></thead>
          <tbody><tr v-for="b in badges" :key="b.room">
            <td>{{b.name}}</td><td>{{b.room}}</td><td>{{b.level ?? '—'}}</td><td>{{b.rank ?? '—'}}</td><td>{{b.today ?? '—'}}</td><td>{{b.intimacy ?? '—'}}</td>
          </tr></tbody>
        </table>
      </div>
      <p v-else-if="!state.user">登录后可查看粉丝牌。</p>
      <p v-else-if="badgesLoading">正在读取粉丝牌…</p>
      <p v-else-if="badgesLoaded && !badgeError">当前账号暂无粉丝牌。</p>
    </article>
  </section>
  <section v-if="tab===tabs[1]"><h1>分配规则</h1><p v-if="!state.user">登录斗鱼后可保存当前账号的设置。</p>
    <fieldset :disabled="locked || !state.user"><article><h2>赠送目标</h2><label>分配方式 <select v-model="draft.mode"><option value="fixed">固定数量</option><option value="percent">按背包百分比</option></select></label>
    <p>{{draft.mode==='fixed'?'数量不足时停止赠送。':'总比例可小于 100%，剩余荧光棒保留在背包。'}} 留空房间列表即可只领取。</p>
    <div v-for="(r,i) in draft.rooms" :key="i" class="fields"><label>房间号<input v-model.trim="r.room" inputmode="numeric" placeholder="直播间数字 ID"></label><label>{{draft.mode==='fixed'?'数量':'百分比'}}<input v-model.number="r.amount" type="number" min="1"></label><button type="button" @click="draft.rooms.splice(i,1)">移除</button></div>
    <button type="button" @click="add()">添加房间</button><button type="button" @click="queryBadges">读取粉丝牌</button>
    <p v-if="badgeError" role="status">{{badgeError}}</p>
    <select v-if="badges.length" v-model="badgeRoom" aria-label="选择粉丝牌" @change="add(badgeRoom)"><option value="">从粉丝牌选择</option><option v-for="b in badges" :key="b.room" :value="b.room">{{b.name}} · {{b.room}}</option></select></article>
    <article><h2>定时执行</h2><label><input v-model="draft.enabled" type="checkbox"> 每天自动运行</label>
    <label>北京时间 <input v-model="draft.time" type="time" required></label>
    <span class="time-hint">24小时制：{{draft.time || '—'}}</span></article>
    <article><h2>失败通知（Bark）</h2>
    <p>任务执行失败、异常待核对或部分房间失败时发送通知；留空则关闭。</p>
    <div class="bark-row">
      <label class="bark-label">推送地址<input v-model.trim="draft.barkUrl" type="url" inputmode="url" placeholder="https://api.day.app/你的Key" autocomplete="off" spellcheck="false" autocapitalize="none"></label>
      <button type="button" :disabled="!draft.barkUrl" @click="testBark">发送测试通知</button>
    </div></article>
    <button type="button" class="primary" @click="action(() => api('config','PUT',draft),'规则已保存')">保存规则</button></fieldset>
  </section>
  <section v-if="tab===tabs[2]"><h1>执行记录</h1><p>以下时间均为北京时间（24小时制）。</p><article v-if="!state.history.length">还没有执行记录。</article>
    <details v-for="(r,i) in state.history" :key="r.id" :open="i===0"><summary><b>{{resultText[r.state]}}</b> {{formatTime(r.started)}}（24小时制） · {{r.trigger==='manual'?'手动':'定时'}}</summary><pre>{{r.log || '正在读取账号和背包…'}}</pre></details>
  </section>
  </template>
  </template>
</main>
</template>

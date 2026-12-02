<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
const tabs = ['任务概览','分配规则','执行记录']
const tab = ref(tabs[0]), state = ref(null), draft = ref(null), badges = ref([]), stock = ref(null)
const notice = ref(''), pending = ref(false), loading = ref(false)
const badgeRoom = ref('')
const badgesLoaded = ref(false), badgesLoading = ref(false), badgeError = ref(''), stockError = ref('')
let lastBadgeRequest
const statusText = {idle:'未登录',loading:'正在打开斗鱼登录页…',scan:'请用斗鱼 App「我的 → 扫一扫」扫码',confirm:'请在手机上确认登录',success:'登录已确认',expired:'二维码已过期，请重新获取',challenge:'斗鱼要求额外人工验证，本次扫码已暂停',unavailable:'登录页或二维码暂不可用，请重新获取'}
const resultText = {running:'执行中',done:'已完成',failed:'失败',review:'待核对',partial:'部分完成'}
const locked = computed(() => pending.value || badgesLoading.value || state.value?.busy || ['loading','scan','confirm'].includes(state.value?.login.state))
const badgeKey = computed(() => {
  if (!state.value?.user) return null
  const latest = state.value.history[0]
  return [state.value.user.id, latest?.id, latest?.state].join('/')
})
async function api(path, method='GET', body) {
  const res = await fetch('/api/' + path,{method,headers:{'X-Glowstick':'web',...(body ? {'Content-Type':'application/json'} : {})}, body:body ? JSON.stringify(body) : undefined})
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw Error(data.error || '请求失败（' + res.status + '）')
  }
  return res.headers.get('content-type')?.includes('application/json') ? res.json() : null
}
async function refresh() {
  if (loading.value) return
  loading.value = true
  try {
    const next = await api('state')
    if (!draft.value || next.user?.id !== state.value?.user?.id) {
      draft.value = structuredClone(next.config)
      badges.value = []; stock.value = null; badgeRoom.value = ''
      badgesLoaded.value = false; badgeError.value = ''; stockError.value = ''; lastBadgeRequest = null
    }
    state.value = next
  } catch (e) { notice.value = e.message }
  finally { loading.value = false }
}
async function action(fn, success='') {
  if (pending.value) return
  pending.value = true; notice.value = ''
  try { await fn(); await refresh(); notice.value = success }
  catch (e) { notice.value = e.message }
  finally { pending.value = false }
}
async function queryBadges() {
  if (!badgeKey.value || locked.value) return
  const userId = state.value.user.id
  lastBadgeRequest = badgeKey.value
  badgesLoading.value = true
  badgeError.value = ''
  try {
    const data = await api('badges')
    if (state.value.user?.id !== userId || data.userId !== userId) return
    badges.value = data.badges
    stock.value = data.stock
    stockError.value = data.stockError || ''
    badgesLoaded.value = true
  } catch (err) {
    if (state.value.user?.id === userId) badgeError.value = err.message
  } finally {
    badgesLoading.value = false
  }
}
watch([tab, badgeKey, locked], () => {
  if (tab.value === tabs[0] && badgeKey.value && badgeKey.value !== lastBadgeRequest && !locked.value)
    void queryBadges()
})
function add(room='') {
  if (room && draft.value.rooms.some(r => r.room === room)) {notice.value='房间已在列表中'; return}
  draft.value.rooms.push({room,amount:1})
  badgeRoom.value = ''
}
let poll
onMounted(() => {refresh(); poll=setInterval(refresh,2500)})
onBeforeUnmount(() => clearInterval(poll))
</script>

<template>
<header><div class="brand"><i aria-hidden="true">✦</i>斗鱼荧光棒</div><span>粉丝牌管理</span></header>
<main>
  <nav aria-label="管理页面"><button v-for="name in tabs" :key="name" :aria-current="tab===name?'page':undefined" @click="tab=name">{{name}}</button></nav>
  <p v-if="notice" role="status" class="message">{{notice}} <button class="quiet" @click="notice=''">关闭</button></p>
  <p v-if="!state">正在连接服务…</p>
  <template v-else>
  <section v-if="tab===tabs[0]">
    <h1>任务概览</h1>
    <article class="account"><div><small>斗鱼账号</small><h2>{{state.user?.name || '连接斗鱼账号'}}</h2>
      <p v-if="!state.user || !['success','idle'].includes(state.login.state)">{{statusText[state.login.state]}}</p>
      <p v-else>账号 ID {{state.user.id}}</p>
      <button class="primary" :disabled="locked" @click="action(() => api('login','POST'))">{{state.user?'重新扫码':'获取登录二维码'}}</button>
      <button v-if="state.user" :disabled="locked" @click="action(() => api('logout','POST'))">退出账号</button>
    </div><div v-if="state.login.qr" class="qr"><img :src="state.login.qr" alt="斗鱼官方登录二维码"></div></article>
    <div class="grid"><article><small>背包荧光棒</small><strong>{{stock ?? '—'}}</strong><small v-if="stockError">{{stockError}}</small></article>
    <article><small>每日任务 · 北京时间</small><strong>{{state.config.enabled?state.config.time:'已关闭'}}</strong><button @click="tab=tabs[1]">设置定时任务</button></article></div>
    <article class="row"><div><h2>手动执行</h2><p>访问直播间领取，按已保存的规则赠送荧光棒。</p></div>
      <button v-if="state.hold" :disabled="locked" @click="action(() => api('reviewed','POST'),'已解除暂停')">已核对背包，解除暂停</button>
      <button v-else class="primary" :disabled="locked || !state.user" @click="action(async () => {await api('run','POST');tab=tabs[2]})">开始任务</button></article>
    <article aria-labelledby="badges-heading">
      <div class="badge-header"><h2 id="badges-heading">我的粉丝牌</h2>
        <button :disabled="locked || !state.user" @click="queryBadges">{{badgesLoading ? '正在刷新…' : '刷新背包和粉丝牌'}}</button>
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
    <div v-for="(r,i) in draft.rooms" :key="i" class="fields"><label>房间号<input v-model.trim="r.room" inputmode="numeric" placeholder="直播间数字 ID"></label><label>{{draft.mode==='fixed'?'数量':'百分比'}}<input v-model.number="r.amount" type="number" min="1"></label><button @click="draft.rooms.splice(i,1)">移除</button></div>
    <button @click="add()">添加房间</button><button @click="queryBadges">读取粉丝牌</button>
    <p v-if="badgeError" role="status">{{badgeError}}</p>
    <select v-if="badges.length" v-model="badgeRoom" aria-label="选择粉丝牌" @change="add(badgeRoom)"><option value="">从粉丝牌选择</option><option v-for="b in badges" :key="b.room" :value="b.room">{{b.name}} · {{b.room}}</option></select></article>
    <article><h2>定时执行</h2><label><input v-model="draft.enabled" type="checkbox"> 每天自动运行</label>
    <label>北京时间 <input v-model="draft.time" type="time" required></label></article>
    <button class="primary" @click="action(() => api('config','PUT',draft),'规则已保存')">保存规则</button></fieldset>
  </section>
  <section v-if="tab===tabs[2]"><h1>执行记录</h1><article v-if="!state.history.length">还没有执行记录。</article>
    <details v-for="(r,i) in state.history" :key="r.id" :open="i===0"><summary><b>{{resultText[r.state]}}</b> {{new Date(r.started).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})}} · {{r.trigger==='manual'?'手动':'定时'}}</summary><pre>{{r.log || '正在读取账号和背包…'}}</pre></details>
  </section>
  </template>
</main>
</template>

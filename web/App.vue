<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
const tabs = ['任务概览','分配规则','执行记录']
const tab = ref(tabs[0]), state = ref(null), draft = ref(null), badges = ref([]), stock = ref(null)
const notice = ref(''), pending = ref(false), loading = ref(false)
const badgeRoom = ref('')
const statusText = {idle:'未登录',loading:'正在打开斗鱼登录页…',scan:'请用斗鱼 App「我的 → 扫一扫」扫码',confirm:'请在手机上确认登录',success:'登录已确认',expired:'二维码已过期，请重新获取',challenge:'斗鱼要求额外人工验证，本次扫码已暂停',unavailable:'登录页或二维码暂不可用，请重新获取'}
const resultText = {running:'执行中',done:'已完成',failed:'失败',review:'待核对',partial:'部分完成'}
const locked = computed(() => pending.value || state.value?.busy || ['loading','scan','confirm'].includes(state.value?.login.state))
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
function queryBadges() {
  action(async () => { const data = await api('badges'); badges.value = data.badges; stock.value = data.stock }, '背包和粉丝牌已刷新')
}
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
    <div class="grid"><article><small>背包荧光棒</small><strong>{{stock ?? '—'}}</strong><button :disabled="locked || !state.user" @click="queryBadges">读取背包和粉丝牌</button></article>
    <article><small>每日任务 · 北京时间</small><strong>{{state.config.enabled?state.config.time:'已关闭'}}</strong><button @click="tab=tabs[1]">设置定时任务</button></article></div>
    <article class="row"><div><h2>手动执行</h2><p>访问直播间领取，按已保存的规则赠送荧光棒。</p></div>
      <button v-if="state.hold" :disabled="locked" @click="action(() => api('reviewed','POST'),'已解除暂停')">已核对背包，解除暂停</button>
      <button v-else class="primary" :disabled="locked || !state.user" @click="action(async () => {await api('run','POST');tab=tabs[2]})">开始任务</button></article>
  </section>
  <section v-if="tab===tabs[1]"><h1>分配规则</h1><p v-if="!state.user">登录斗鱼后可保存当前账号的设置。</p>
    <fieldset :disabled="locked || !state.user"><article><h2>赠送目标</h2><label>分配方式 <select v-model="draft.mode"><option value="fixed">固定数量</option><option value="percent">按背包百分比</option></select></label>
    <p>{{draft.mode==='fixed'?'数量不足时停止赠送。':'总比例可小于 100%，剩余荧光棒保留在背包。'}} 留空房间列表即可只领取。</p>
    <div v-for="(r,i) in draft.rooms" :key="i" class="fields"><label>房间号<input v-model.trim="r.room" inputmode="numeric" placeholder="直播间数字 ID"></label><label>{{draft.mode==='fixed'?'数量':'百分比'}}<input v-model.number="r.amount" type="number" min="1"></label><button @click="draft.rooms.splice(i,1)">移除</button></div>
    <button @click="add()">添加房间</button><button @click="queryBadges">读取粉丝牌</button>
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

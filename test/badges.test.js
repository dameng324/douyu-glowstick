import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBadges } from '../src/badges.js'

test('badge rows keep room choices and expose levels, ranks and intimacy in level order', () => {
  const badges = parseBadges(`<table class="account fans-badge-list"><tbody>
    <tr><th>主播</th></tr>
    <tr data-fans-room="101" data-anchor_name="A" data-fans-level="2"><td>A</td></tr>
    <tr><td><span data-anchor_name='B &amp; C' data-fans-room='202'>B</span></td>
      <td data-fans-level="12" data-fans-rank="8"></td>
      <td><span>12,345</span> / 20,000</td><td><b>0</b></td></tr>
  </tbody></table>`)
  assert.deepEqual(badges, [
    {room:'202', name:'B & C', level:'12', rank:'8', intimacy:'12,345 / 20,000', today:'0'},
    {room:'101', name:'A', level:'2', rank:null, intimacy:null, today:null}
  ])
})

test('distinguishes an empty badge table from a missing one', () => {
  assert.deepEqual(parseBadges('<table id="fans-badge-list"><tr><td>暂无记录</td></tr></table>'), [])
  assert.throws(() => parseBadges('<h1>登录</h1>'), /未找到粉丝牌/)
})

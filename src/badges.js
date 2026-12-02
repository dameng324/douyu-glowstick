import { load } from 'cheerio/slim'

export function parseBadges(html) {
  const $ = load(html)
  const table = $('table.fans-badge-list, table#fans-badge-list').first()
  if (!table.length) throw Error('未找到粉丝牌列表，请核对登录态')

  const badges = []
  for (const element of table.find('tr')) {
    const row = $(element)
    const attribute = key => (row.attr(key) ?? row.find('[' + key + ']').first().attr(key))?.trim()
    const room = attribute('data-fans-room')
    if (!/^\d+$/.test(room ?? '')) continue
    const cells = row.children('td')
    const cellText = index => cells.eq(index).text().replace(/\s+/g, ' ').trim() || null
    badges.push({
      room,
      name: attribute('data-anchor_name') || room,
      level: attribute('data-fans-level') || null,
      rank: attribute('data-fans-rank') || null,
      intimacy: cellText(2),
      today: cellText(3)
    })
  }
  return badges.sort((a, b) => Number(b.level) - Number(a.level))
}

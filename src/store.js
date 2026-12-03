import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { defaults } from './core.js'

export class Store {
  constructor(dir) {
    mkdirSync(dir, { recursive:true, mode:0o700 })
    this.db = new DatabaseSync(join(dir, 'glowstick.db'))
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, started TEXT, trigger TEXT, state TEXT, log TEXT);
      UPDATE runs SET state='review', log=log || char(10) || '服务中断，请核对背包' WHERE state='running';`)
  }
  get(key, fallback) {
    const row = this.db.prepare('SELECT value FROM kv WHERE key=?').get(key)
    return row ? JSON.parse(row.value) : fallback
  }
  set(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(key, JSON.stringify(value))
  }
  config(id) { return { ...defaults, ...this.get('config:' + id, {}) } }
  createRun(trigger) {
    this.db.prepare('DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT 99)').run()
    return Number(this.db.prepare("INSERT INTO runs(started,trigger,state,log) VALUES (?,?, 'running','')").run(new Date().toISOString(), trigger).lastInsertRowid)
  }
  log(id, msg) { this.db.prepare("UPDATE runs SET log=log || ? || char(10) WHERE id=?").run(msg,id) }
  finish(id, state) { this.db.prepare('UPDATE runs SET state=? WHERE id=?').run(state,id) }
  history() { return this.db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 100').all() }
}

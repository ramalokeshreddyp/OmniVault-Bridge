const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

class SQLiteStorage {
  constructor(dbPath) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(dbPath);
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS processed_nonces (
        event_type TEXT NOT NULL,
        nonce INTEGER NOT NULL,
        processed_at INTEGER NOT NULL,
        PRIMARY KEY (event_type, nonce)
      );

      CREATE TABLE IF NOT EXISTS last_blocks (
        chain TEXT PRIMARY KEY,
        block_number INTEGER NOT NULL
      );
    `);
  }

  isProcessed(eventType, nonce) {
    const stmt = this.db.prepare('SELECT 1 FROM processed_nonces WHERE event_type = ? AND nonce = ?');
    return stmt.get(eventType, nonce) !== undefined;
  }

  markProcessed(eventType, nonce) {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO processed_nonces (event_type, nonce, processed_at)
      VALUES (?, ?, ?)
    `);
    stmt.run(eventType, nonce, Date.now());
  }

  getLastProcessedBlock(chain) {
    const stmt = this.db.prepare('SELECT block_number FROM last_blocks WHERE chain = ?');
    const row = stmt.get(chain);
    return row ? row.block_number : 0;
  }

  setLastProcessedBlock(chain, blockNumber) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO last_blocks (chain, block_number)
      VALUES (?, ?)
    `);
    stmt.run(chain, blockNumber);
  }

  getProcessedCount() {
    const stmt = this.db.prepare('SELECT COUNT(*) as count FROM processed_nonces');
    const row = stmt.get();
    return row ? row.count : 0;
  }

  close() {
    this.db.close();
  }
}

module.exports = SQLiteStorage;

const fs = require('fs');
const path = require('path');

class JSONStorage {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.data = { processedNonces: {} };
    this.ensureDbExists();
    this.load();
  }

  ensureDbExists() {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(this.dbPath)) {
      this.save();
    }
  }

  load() {
    try {
      const data = fs.readFileSync(this.dbPath, 'utf8');
      this.data = JSON.parse(data);
      if (!this.data.processedNonces) {
        this.data.processedNonces = {};
      }
    } catch (error) {
      console.log('No existing data file, starting fresh');
      this.data = { processedNonces: {} };
      this.save();
    }
  }

  save() {
    const tempPath = this.dbPath + '.tmp';
    fs.writeFileSync(tempPath, JSON.stringify(this.data, null, 2));
    fs.renameSync(tempPath, this.dbPath);
  }

  isProcessed(eventType, nonce) {
    const key = `${eventType}_${nonce}`;
    return this.data.processedNonces[key] === true;
  }

  markProcessed(eventType, nonce) {
    const key = `${eventType}_${nonce}`;
    this.data.processedNonces[key] = true;
    this.save();
  }

  getLastProcessedBlock(chain) {
    return this.data[`lastBlock_${chain}`] || 0;
  }

  getProcessedCount() {
    return Object.keys(this.data.processedNonces).length;
  }

  setLastProcessedBlock(chain, blockNumber) {
    this.data[`lastBlock_${chain}`] = blockNumber;
    this.save();
  }
}

module.exports = JSONStorage;

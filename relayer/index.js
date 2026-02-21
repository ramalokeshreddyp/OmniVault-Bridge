require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');

const JSONStorage = require('./storage');
const SQLiteStorage = require('./sqliteStorage');

// Configuration
const CONFIG = {
  chainA: {
    rpc: process.env.CHAIN_A_RPC_URL || 'http://chain-a:8545',
    chainId: parseInt(process.env.CHAIN_A_ID) || 1111,
  },
  chainB: {
    rpc: process.env.CHAIN_B_RPC_URL || 'http://chain-b:9545',
    chainId: parseInt(process.env.CHAIN_B_ID) || 2222,
  },
  confirmations: parseInt(process.env.CONFIRMATION_DEPTH) || 3,
  dbPath: process.env.DB_PATH || './data/processed_nonces.json',
  storageMode: process.env.STORAGE_MODE || 'json',
  privateKey: process.env.DEPLOYER_PRIVATE_KEY,
  pollInterval: 2000, // 2 seconds
};

// Contract ABIs (minimal for events and functions we need)
const BRIDGE_LOCK_ABI = [
  'event Locked(address indexed user, uint256 amount, uint256 nonce)',
  'function unlock(address user, uint256 amount, uint256 nonce) external',
  'function processedUnlockNonces(uint256) view returns (bool)',
];

const BRIDGE_MINT_ABI = [
  'event Burned(address indexed user, uint256 amount, uint256 nonce)',
  'function mintWrapped(address user, uint256 amount, uint256 nonce) external',
  'function processedMintNonces(uint256) view returns (bool)',
];

const GOVERNANCE_VOTING_ABI = [
  'event ProposalPassed(uint256 indexed proposalId, bytes data)',
];

const GOVERNANCE_EMERGENCY_ABI = [
  'function pauseBridge(uint256 proposalId) external',
  'function processedProposals(uint256) view returns (bool)',
];

class BridgeRelayer {
  constructor() {
    this.storage = null;
    this.providerA = null;
    this.providerB = null;
    this.walletA = null;
    this.walletB = null;
    this.contracts = {
      bridgeLock: null,
      bridgeMint: null,
      governanceVoting: null,
      governanceEmergency: null,
    };
    this.pendingEvents = {
      locked: [],
      burned: [],
      proposalPassed: [],
    };
    this.isRunning = false;
  }

  async init() {
    console.log('🚀 Initializing Bridge Relayer...');
    
    // Initialize storage
    if (CONFIG.storageMode === 'sqlite') {
      this.storage = new SQLiteStorage(CONFIG.dbPath.replace('.json', '.db'));
      console.log('✅ Using SQLite storage');
    } else {
      this.storage = new JSONStorage(CONFIG.dbPath);
      console.log('✅ Using JSON storage');
    }

    if (this.storage.getProcessedCount) {
      console.log(`✅ Loaded processed nonces: ${this.storage.getProcessedCount()}`);
    }

    // Initialize providers with retry logic
    await this.initProviders();
    
    // Load deployment addresses
    await this.loadContracts();
    
    console.log('✅ Bridge Relayer initialized successfully');
  }

  async initProviders() {
    let retries = 10;
    while (retries > 0) {
      try {
        this.providerA = new ethers.JsonRpcProvider(CONFIG.chainA.rpc);
        this.providerB = new ethers.JsonRpcProvider(CONFIG.chainB.rpc);

        // Test connections
        await Promise.all([
          this.providerA.getBlockNumber(),
          this.providerB.getBlockNumber(),
        ]);

        this.walletA = new ethers.Wallet(CONFIG.privateKey, this.providerA);
        this.walletB = new ethers.Wallet(CONFIG.privateKey, this.providerB);

        console.log('✅ Connected to Chain A:', CONFIG.chainA.rpc);
        console.log('✅ Connected to Chain B:', CONFIG.chainB.rpc);
        console.log('✅ Relayer address:', this.walletA.address);
        return;
      } catch (error) {
        retries--;
        console.log(`⚠️ Connection failed, retrying... (${retries} attempts left)`);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
    throw new Error('Failed to connect to blockchain nodes');
  }

  async loadContracts() {
    const deploymentsDir = this.resolveDeploymentsDir();
    
    // Load Chain A contracts
    const chainAPath = path.join(deploymentsDir, 'chainA.json');
    if (!fs.existsSync(chainAPath)) {
      throw new Error(`Chain A deployment file not found: ${chainAPath}`);
    }
    const chainA = JSON.parse(fs.readFileSync(chainAPath, 'utf8'));

    // Load Chain B contracts
    const chainBPath = path.join(deploymentsDir, 'chainB.json');
    if (!fs.existsSync(chainBPath)) {
      throw new Error(`Chain B deployment file not found: ${chainBPath}`);
    }
    const chainB = JSON.parse(fs.readFileSync(chainBPath, 'utf8'));

    // Initialize contract instances
    this.contracts.bridgeLock = new ethers.Contract(
      chainA.contracts.BridgeLock,
      BRIDGE_LOCK_ABI,
      this.walletA
    );

    this.contracts.bridgeMint = new ethers.Contract(
      chainB.contracts.BridgeMint,
      BRIDGE_MINT_ABI,
      this.walletB
    );

    this.contracts.governanceVoting = new ethers.Contract(
      chainB.contracts.GovernanceVoting,
      GOVERNANCE_VOTING_ABI,
      this.walletB
    );

    this.contracts.governanceEmergency = new ethers.Contract(
      chainA.contracts.GovernanceEmergency,
      GOVERNANCE_EMERGENCY_ABI,
      this.walletA
    );

    console.log('✅ Contracts loaded:');
    console.log('  - BridgeLock:', chainA.contracts.BridgeLock);
    console.log('  - BridgeMint:', chainB.contracts.BridgeMint);
    console.log('  - GovernanceVoting:', chainB.contracts.GovernanceVoting);
    console.log('  - GovernanceEmergency:', chainA.contracts.GovernanceEmergency);
  }

  resolveDeploymentsDir() {
    const candidates = [];
    if (process.env.DEPLOYMENTS_DIR) {
      candidates.push(process.env.DEPLOYMENTS_DIR);
    }
    candidates.push(
      path.join(__dirname, 'deployments'),
      path.join(__dirname, '..', 'deployments')
    );

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    throw new Error('Deployments directory not found. Set DEPLOYMENTS_DIR or ensure deployments exist.');
  }

  async start() {
    this.isRunning = true;
    console.log('🎯 Starting event listeners...\n');

    // Get starting blocks
    const lastBlockA = this.storage.getLastProcessedBlock('chainA');
    const lastBlockB = this.storage.getLastProcessedBlock('chainB');
    
    const currentBlockA = await this.providerA.getBlockNumber();
    const currentBlockB = await this.providerB.getBlockNumber();

    const startBlockA = lastBlockA || Math.max(0, currentBlockA - 100);
    const startBlockB = lastBlockB || Math.max(0, currentBlockB - 100);

    console.log(`📡 Listening from block ${startBlockA} on Chain A`);
    console.log(`📡 Listening from block ${startBlockB} on Chain B\n`);

    // Start polling loops
    this.pollChainA(startBlockA);
    this.pollChainB(startBlockB);
    this.processConfirmedEvents();
  }

  async pollChainA(fromBlock) {
    let currentBlock = fromBlock;

    while (this.isRunning) {
      try {
        const latestBlock = await this.providerA.getBlockNumber();
        
        if (currentBlock <= latestBlock) {
          const toBlock = Math.min(currentBlock + 100, latestBlock);

          // Query Locked events
          const lockedEvents = await this.contracts.bridgeLock.queryFilter(
            this.contracts.bridgeLock.filters.Locked(),
            currentBlock,
            toBlock
          );

          for (const event of lockedEvents) {
            const { user, amount, nonce } = event.args;
            const blockNumber = event.blockNumber;
            
            if (!this.storage.isProcessed('mint', nonce)) {
              this.pendingEvents.locked.push({
                user,
                amount: amount.toString(),
                nonce: nonce.toString(),
                blockNumber,
                confirmedAt: blockNumber + CONFIG.confirmations,
              });
              console.log(`🔒 Locked event detected: user=${user}, amount=${amount}, nonce=${nonce}, block=${blockNumber}`);
            }
          }

          this.storage.setLastProcessedBlock('chainA', toBlock);
          currentBlock = toBlock + 1;
        }

        await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval));
      } catch (error) {
        console.error('❌ Error polling Chain A:', error.message);
        await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval * 2));
      }
    }
  }

  async pollChainB(fromBlock) {
    let currentBlock = fromBlock;

    while (this.isRunning) {
      try {
        const latestBlock = await this.providerB.getBlockNumber();
        
        if (currentBlock <= latestBlock) {
          const toBlock = Math.min(currentBlock + 100, latestBlock);

          // Query Burned events
          const burnedEvents = await this.contracts.bridgeMint.queryFilter(
            this.contracts.bridgeMint.filters.Burned(),
            currentBlock,
            toBlock
          );

          for (const event of burnedEvents) {
            const { user, amount, nonce } = event.args;
            const blockNumber = event.blockNumber;
            
            if (!this.storage.isProcessed('unlock', nonce)) {
              this.pendingEvents.burned.push({
                user,
                amount: amount.toString(),
                nonce: nonce.toString(),
                blockNumber,
                confirmedAt: blockNumber + CONFIG.confirmations,
              });
              console.log(`🔥 Burned event detected: user=${user}, amount=${amount}, nonce=${nonce}, block=${blockNumber}`);
            }
          }

          // Query ProposalPassed events
          const proposalEvents = await this.contracts.governanceVoting.queryFilter(
            this.contracts.governanceVoting.filters.ProposalPassed(),
            currentBlock,
            toBlock
          );

          for (const event of proposalEvents) {
            const { proposalId, data } = event.args;
            const blockNumber = event.blockNumber;
            
            if (!this.storage.isProcessed('proposal', proposalId)) {
              this.pendingEvents.proposalPassed.push({
                proposalId: proposalId.toString(),
                data,
                blockNumber,
                confirmedAt: blockNumber + CONFIG.confirmations,
              });
              console.log(`🗳️ ProposalPassed event detected: proposalId=${proposalId}, block=${blockNumber}`);
            }
          }

          this.storage.setLastProcessedBlock('chainB', toBlock);
          currentBlock = toBlock + 1;
        }

        await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval));
      } catch (error) {
        console.error('❌ Error polling Chain B:', error.message);
        await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval * 2));
      }
    }
  }

  async processConfirmedEvents() {
    while (this.isRunning) {
      try {
        const currentBlockA = await this.providerA.getBlockNumber();
        const currentBlockB = await this.providerB.getBlockNumber();

        // Process locked events (mint on Chain B)
        for (let i = this.pendingEvents.locked.length - 1; i >= 0; i--) {
          const event = this.pendingEvents.locked[i];
          if (currentBlockA >= event.confirmedAt) {
            await this.processMint(event);
            this.pendingEvents.locked.splice(i, 1);
          }
        }

        // Process burned events (unlock on Chain A)
        for (let i = this.pendingEvents.burned.length - 1; i >= 0; i--) {
          const event = this.pendingEvents.burned[i];
          if (currentBlockB >= event.confirmedAt) {
            await this.processUnlock(event);
            this.pendingEvents.burned.splice(i, 1);
          }
        }

        // Process governance proposals (emergency action on Chain A)
        for (let i = this.pendingEvents.proposalPassed.length - 1; i >= 0; i--) {
          const event = this.pendingEvents.proposalPassed[i];
          if (currentBlockB >= event.confirmedAt) {
            await this.processGovernance(event);
            this.pendingEvents.proposalPassed.splice(i, 1);
          }
        }

        await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval));
      } catch (error) {
        console.error('❌ Error processing events:', error.message);
        await new Promise(resolve => setTimeout(resolve, CONFIG.pollInterval * 2));
      }
    }
  }

  async processMint(event) {
    const { user, amount, nonce } = event;
    
    try {
      // Double-check on-chain to ensure idempotency
      const alreadyProcessed = await this.contracts.bridgeMint.processedMintNonces(nonce);
      if (alreadyProcessed) {
        console.log(`⚠️ Mint nonce ${nonce} already processed on-chain, skipping`);
        this.storage.markProcessed('mint', nonce);
        return;
      }

      console.log(`✨ Processing mint: user=${user}, amount=${amount}, nonce=${nonce}`);
      
      const tx = await this.contracts.bridgeMint.mintWrapped(user, amount, nonce, {
        gasLimit: 200000,
      });
      
      console.log(`⏳ Mint transaction sent: ${tx.hash}`);
      await tx.wait();
      
      this.storage.markProcessed('mint', nonce);
      console.log(`✅ Mint completed for nonce ${nonce}\n`);
    } catch (error) {
      console.error(`❌ Error processing mint for nonce ${nonce}:`, error.message);
      // Re-add to pending if it's a temporary error
      if (error.message.includes('nonce already processed')) {
        this.storage.markProcessed('mint', nonce);
      }
    }
  }

  async processUnlock(event) {
    const { user, amount, nonce } = event;
    
    try {
      // Double-check on-chain to ensure idempotency
      const alreadyProcessed = await this.contracts.bridgeLock.processedUnlockNonces(nonce);
      if (alreadyProcessed) {
        console.log(`⚠️ Unlock nonce ${nonce} already processed on-chain, skipping`);
        this.storage.markProcessed('unlock', nonce);
        return;
      }

      console.log(`🔓 Processing unlock: user=${user}, amount=${amount}, nonce=${nonce}`);
      
      const tx = await this.contracts.bridgeLock.unlock(user, amount, nonce, {
        gasLimit: 200000,
      });
      
      console.log(`⏳ Unlock transaction sent: ${tx.hash}`);
      await tx.wait();
      
      this.storage.markProcessed('unlock', nonce);
      console.log(`✅ Unlock completed for nonce ${nonce}\n`);
    } catch (error) {
      console.error(`❌ Error processing unlock for nonce ${nonce}:`, error.message);
      if (error.message.includes('nonce already processed')) {
        this.storage.markProcessed('unlock', nonce);
      }
    }
  }

  async processGovernance(event) {
    const { proposalId, data } = event;
    
    try {
      // Double-check on-chain to ensure idempotency
      const alreadyProcessed = await this.contracts.governanceEmergency.processedProposals(proposalId);
      if (alreadyProcessed) {
        console.log(`⚠️ Proposal ${proposalId} already processed on-chain, skipping`);
        this.storage.markProcessed('proposal', proposalId);
        return;
      }

      console.log(`🚨 Processing governance proposal: proposalId=${proposalId}`);
      
      const tx = await this.contracts.governanceEmergency.pauseBridge(proposalId, {
        gasLimit: 200000,
      });
      
      console.log(`⏳ Governance transaction sent: ${tx.hash}`);
      await tx.wait();
      
      this.storage.markProcessed('proposal', proposalId);
      console.log(`✅ Governance action completed for proposal ${proposalId}\n`);
    } catch (error) {
      console.error(`❌ Error processing governance for proposal ${proposalId}:`, error.message);
      if (error.message.includes('proposal already processed')) {
        this.storage.markProcessed('proposal', proposalId);
      }
    }
  }

  stop() {
    console.log('\n🛑 Stopping relayer...');
    this.isRunning = false;
    if (this.storage && this.storage.close) {
      this.storage.close();
    }
  }
}

// Main execution
async function main() {
  const relayer = new BridgeRelayer();

  // Handle graceful shutdown
  process.on('SIGINT', () => {
    relayer.stop();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    relayer.stop();
    process.exit(0);
  });

  try {
    await relayer.init();
    await relayer.start();
  } catch (error) {
    console.error('❌ Fatal error:', error);
    process.exit(1);
  }
}

main();

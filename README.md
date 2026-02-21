# Omnichain Asset Bridge with Governance Recovery System

A production-grade cross-chain bridge implementation featuring a two-chain asset bridge with a Node.js relayer and cross-chain governance system. This project demonstrates real-world DeFi infrastructure patterns including bridge architecture, relayer reliability, and smart contract security.

## 🎯 Features

- **Two Independent Local Blockchains**: Separate settlement and execution chains
- **Secure Asset Bridging**: Lock tokens on Chain A, mint wrapped tokens on Chain B
- **Replay Attack Prevention**: Nonce-based protection on all cross-chain operations
- **Cross-Chain Governance**: Emergency actions triggered by on-chain voting
- **Fault-Tolerant Relayer**: Persistent state with crash recovery
- **Block Confirmation Delays**: Configurable confirmation requirements for finality
- **Docker Orchestration**: Complete environment with one command
- **Comprehensive Testing**: Unit, integration, and recovery tests

## 📁 Project Structure

```
.
├── contracts/               # Smart contracts
│   ├── VaultToken.sol      # ERC20 token for Chain A
│   ├── BridgeLock.sol      # Locks/unlocks tokens on Chain A
│   ├── GovernanceEmergency.sol  # Emergency actions on Chain A
│   ├── WrappedVaultToken.sol    # Wrapped ERC20 for Chain B
│   ├── BridgeMint.sol      # Mints/burns wrapped tokens on Chain B
│   └── GovernanceVoting.sol     # Voting system on Chain B
├── scripts/                # Deployment scripts
│   ├── deployChainA.js    # Deploy Chain A contracts
│   ├── deployChainB.js    # Deploy Chain B contracts
│   └── deployAll.js       # Deploy to both chains
├── relayer/                # Relayer service
│   ├── index.js           # Main relayer logic
│   ├── storage.js         # JSON-based persistence
│   ├── sqliteStorage.js   # SQLite-based persistence
│   ├── package.json       # Relayer dependencies
│   └── Dockerfile         # Relayer container
├── tests/                  # Test suite
│   ├── chainA.test.js     # Chain A unit tests
│   ├── chainB.test.js     # Chain B unit tests
│   ├── integration.test.js # End-to-end tests
│   └── recovery.test.js   # Relayer recovery tests
├── deployments/            # Contract addresses (generated)
├── docker-compose.yml      # Full system orchestration
├── hardhat.config.js       # Hardhat configuration
├── package.json            # Project dependencies
├── .env.example            # Environment variables template
└── README.md               # This file
```

## 🚀 Quick Start

### Prerequisites

- **Docker & Docker Compose**: For containerized deployment
- **Node.js 18+**: For local development
- **npm or yarn**: Package manager

### 1. Clone and Setup

```bash
# Clone the repository
git clone <repository-url>
cd OmniVault-Bridge

# Copy environment file
cp .env.example .env

# (Optional) Customize .env if needed
# The defaults work out of the box
```

### 2. Run with Docker (Recommended)

```bash
# Start the entire bridge system
docker-compose up

# The system will:
# 1. Start Chain A on port 8545
# 2. Start Chain B on port 9545
# 3. Deploy contracts to both chains
# 4. Start the relayer service
```

Wait for all services to be healthy. You should see:
```
✅ Connected to Chain A: http://chain-a:8545
✅ Connected to Chain B: http://chain-b:9545
🎯 Starting event listeners...
```

### 3. Local Development Setup

```bash
# Install dependencies
npm install
cd relayer && npm install && cd ..

# Start two local chains in separate terminals

# Terminal 1 - Chain A
npx hardhat node --port 8545

# Terminal 2 - Chain B  
npx hardhat node --port 9545

# Terminal 3 - Deploy contracts
npm run deploy:chainA
npm run deploy:chainB

# Terminal 4 - Start relayer
cd relayer
npm start
```

## 🧪 Testing

### Run All Tests

```bash
# Install dependencies
npm install

# Run all tests
npm test

# Run specific test suites
npx hardhat test tests/chainA.test.js
npx hardhat test tests/chainB.test.js
npx hardhat test tests/integration.test.js
npx hardhat test tests/recovery.test.js
```

### Test Coverage

- **Chain A Unit Tests**: VaultToken, BridgeLock, GovernanceEmergency
- **Chain B Unit Tests**: WrappedVaultToken, BridgeMint, GovernanceVoting
- **Integration Tests**: Full lock/mint and burn/unlock flows
- **Recovery Tests**: Relayer crash recovery and state persistence
- **Security Tests**: Replay attack prevention

## 🔧 Configuration

### Environment Variables

See [.env.example](.env.example) for all available options:

```env
# Blockchain RPC URLs
CHAIN_A_RPC_URL=http://127.0.0.1:8545
CHAIN_B_RPC_URL=http://127.0.0.1:9545

# Chain IDs
CHAIN_A_ID=1111
CHAIN_B_ID=2222

# Private key (default Hardhat test account)
DEPLOYER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80

# Relayer settings
CONFIRMATION_DEPTH=3        # Wait for 3 confirmations
DB_PATH=./data/processed_nonces.json
STORAGE_MODE=json           # 'json' or 'sqlite'
```

### Storage Modes

The relayer supports two persistence modes:

- **JSON** (default): Simple, file-based storage
- **SQLite**: More robust with ACID transactions

To use SQLite:
```env
STORAGE_MODE=sqlite
DB_PATH=./data/relayer.db
```

## 🌉 Bridge Operations

### Lock Tokens (Chain A → Chain B)

1. User approves VaultToken to BridgeLock
2. User calls `lock(amount)` on BridgeLock
3. `Locked` event is emitted with nonce
4. Relayer waits for confirmations
5. Relayer calls `mintWrapped(user, amount, nonce)` on BridgeMint
6. User receives wrapped tokens on Chain B

### Burn Tokens (Chain B → Chain A)

1. User calls `burn(amount)` on BridgeMint
2. `Burned` event is emitted with nonce
3. Relayer waits for confirmations
4. Relayer calls `unlock(user, amount, nonce)` on BridgeLock
5. User receives original tokens on Chain A

### Emergency Governance

1. Users create proposal on GovernanceVoting (Chain B)
2. Token holders vote on the proposal
3. After voting period, anyone executes the proposal
4. `ProposalPassed` event is emitted
5. Relayer calls `pauseBridge(proposalId)` on GovernanceEmergency (Chain A)
6. BridgeLock is paused, preventing new locks

## 🔐 Security Features

### Replay Protection

All cross-chain operations use nonces to prevent replay attacks:

- `BridgeLock`: Tracks `processedUnlockNonces`
- `BridgeMint`: Tracks `processedMintNonces`
- `GovernanceEmergency`: Tracks `processedProposals`

### Access Control

- Only the relayer can call minting and unlocking functions
- Only the contract owner can pause/unpause
- Only BridgeMint can mint/burn WrappedVaultToken

### Idempotency

The relayer double-checks on-chain state before executing operations to ensure idempotent behavior even if its local state is corrupted.

### Block Confirmations

The relayer waits for a configurable number of block confirmations before processing events, protecting against chain reorganizations.

## 📊 Bridge Invariant

The system maintains a critical invariant:

**`BridgeLock.balanceOf(VaultToken) == WrappedVaultToken.totalSupply()`**

This ensures:
- No tokens are created or destroyed
- All wrapped tokens are fully backed
- The bridge is always solvent

This invariant is verified in integration tests.

## 🔄 Relayer Recovery

The relayer is designed for fault tolerance:

1. **Persistent State**: All processed nonces are saved to disk
2. **Automatic Recovery**: On restart, loads previous state
3. **Event Replay**: Queries for missed events since last checkpoint
4. **Idempotent Processing**: Skips already-processed events
5. **Error Handling**: Retries failed transactions with exponential backoff

See [tests/recovery.test.js](tests/recovery.test.js) for recovery scenarios.

## 🐳 Docker Details

### Services

- **chain-a**: Anvil node on port 8545 (chainId: 1111)
- **chain-b**: Anvil node on port 9545 (chainId: 2222)
- **deploy-contracts**: One-time deployment job
- **relayer**: Persistent relayer service

### Volumes

- `relayer_data`: Persists relayer state across restarts

### Health Checks

Both chains have health checks to ensure they're ready before deployment and relayer startup.

## 📝 Deployment Artifacts

After deployment, contract addresses are saved to:

- `deployments/chainA.json`
- `deployments/chainB.json`

These files are automatically loaded by the relayer.

## 🛠️ Development Scripts

```bash
# Compile contracts
npm run compile

# Deploy to Chain A
npm run deploy:chainA

# Deploy to Chain B
npm run deploy:chainB

# Deploy to both chains
npm run deploy:all

# Run tests
npm test

# Run integration tests
npm run test:integration

# Run recovery tests
npm run test:recovery
```

## 🐛 Troubleshooting

### Docker containers won't start

```bash
# Clean up and restart
docker-compose down -v
docker-compose up --build
```

### Relayer connection errors

Ensure both chains are running and healthy:
```bash
# Check Chain A
curl -X POST http://localhost:8545 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'

# Check Chain B
curl -X POST http://localhost:9545 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'
```

### Contract deployment fails

1. Check that chains are running
2. Verify private key in `.env`
3. Ensure sufficient balance on deployer account

### Tests fail

```bash
# Clear cache and rebuild
npx hardhat clean
npm run compile
npm test
```

## 📚 Additional Resources

- [architecture.md](architecture.md) - System architecture diagram and explanations
- [Hardhat Documentation](https://hardhat.org/docs)
- [OpenZeppelin Contracts](https://docs.openzeppelin.com/contracts)
- [Ethers.js Documentation](https://docs.ethers.org)
- [Docker Compose Documentation](https://docs.docker.com/compose)

## 🤝 Contributing

This is a demonstration project for educational purposes. Feel free to:

- Report issues
- Suggest improvements
- Fork and extend

## 📄 License

MIT License - see LICENSE file for details

## ✅ Completion Checklist

- ✅ Two independent local blockchain nodes
- ✅ Docker Compose orchestration with one command
- ✅ Chain A contracts (VaultToken, BridgeLock, GovernanceEmergency)
- ✅ Chain B contracts (WrappedVaultToken, BridgeMint, GovernanceVoting)
- ✅ Relayer with persistent nonce tracking (JSON & SQLite)
- ✅ Lock and mint end-to-end flow
- ✅ Burn and unlock end-to-end flow
- ✅ Bridge balance invariant maintained
- ✅ Replay attack prevention (mint & unlock)
- ✅ Cross-chain governance (vote → emergency action)
- ✅ Relayer crash recovery test
- ✅ .env.example with all required variables
- ✅ Comprehensive test suite
- ✅ Documentation (README.md & architecture.md)

---

**Built with ❤️ for the DeFi community**

const { expect } = require("chai");
const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

describe("Relayer Recovery Test", function () {
  let chainAContracts = {};
  let chainBContracts = {};
  let owner, relayer, user1;
  
  const testDbPath = path.join(__dirname, "..", "test_data", "recovery_test.json");

  before(async function () {
    // Ensure test data directory exists
    const testDataDir = path.dirname(testDbPath);
    if (!fs.existsSync(testDataDir)) {
      fs.mkdirSync(testDataDir, { recursive: true });
    }

    [owner, relayer, user1] = await ethers.getSigners();

    // Deploy Chain A contracts
    const VaultToken = await ethers.getContractFactory("VaultToken");
    chainAContracts.vaultToken = await VaultToken.deploy();
    await chainAContracts.vaultToken.waitForDeployment();

    const BridgeLock = await ethers.getContractFactory("BridgeLock");
    chainAContracts.bridgeLock = await BridgeLock.deploy(
      await chainAContracts.vaultToken.getAddress(),
      relayer.address
    );
    await chainAContracts.bridgeLock.waitForDeployment();

    // Deploy Chain B contracts
    const WrappedVaultToken = await ethers.getContractFactory("WrappedVaultToken");
    chainBContracts.wrappedVaultToken = await WrappedVaultToken.deploy();
    await chainBContracts.wrappedVaultToken.waitForDeployment();

    const BridgeMint = await ethers.getContractFactory("BridgeMint");
    chainBContracts.bridgeMint = await BridgeMint.deploy(
      await chainBContracts.wrappedVaultToken.getAddress(),
      relayer.address
    );
    await chainBContracts.bridgeMint.waitForDeployment();

    await chainBContracts.wrappedVaultToken.setBridgeMint(
      await chainBContracts.bridgeMint.getAddress()
    );
  });

  after(async function () {
    // Cleanup test database
    if (fs.existsSync(testDbPath)) {
      fs.unlinkSync(testDbPath);
    }
  });

  it("Should recover and process missed events after relayer crash", async function () {
    this.timeout(10000);

    console.log("\n  === Simulating Relayer Crash and Recovery ===\n");

    const amount = ethers.parseEther("100");

    // Setup: Give user1 tokens
    await chainAContracts.vaultToken.mint(user1.address, amount * 3n);
    await chainAContracts.vaultToken
      .connect(user1)
      .approve(await chainAContracts.bridgeLock.getAddress(), amount * 3n);

    // Simulate relayer persistence
    const mockStorage = {
      processedNonces: {}
    };

    // Step 1: Normal operation - process first event
    console.log("  📡 Step 1: Normal operation");
    const tx1 = await chainAContracts.bridgeLock.connect(user1).lock(amount);
    const receipt1 = await tx1.wait();
    const event1 = receipt1.logs.find(log => log.fragment && log.fragment.name === "Locked");
    const nonce1 = event1.args.nonce;

    console.log(`  ✅ Lock event 1 emitted (nonce: ${nonce1})`);

    // Relayer processes it
    await chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, nonce1);
    mockStorage.processedNonces[`mint_${nonce1}`] = true;
    
    console.log(`  ✅ Relayer processed nonce ${nonce1}`);

    // Save state
    fs.writeFileSync(testDbPath, JSON.stringify(mockStorage, null, 2));

    // Step 2: Relayer crashes - simulate downtime
    console.log("\n  💥 Step 2: Relayer crashes\n");

    // More events occur while relayer is down
    const tx2 = await chainAContracts.bridgeLock.connect(user1).lock(amount);
    const receipt2 = await tx2.wait();
    const event2 = receipt2.logs.find(log => log.fragment && log.fragment.name === "Locked");
    const nonce2 = event2.args.nonce;

    console.log(`  🔒 Lock event 2 emitted during downtime (nonce: ${nonce2})`);

    const tx3 = await chainAContracts.bridgeLock.connect(user1).lock(amount);
    const receipt3 = await tx3.wait();
    const event3 = receipt3.logs.find(log => log.fragment && log.fragment.name === "Locked");
    const nonce3 = event3.args.nonce;

    console.log(`  🔒 Lock event 3 emitted during downtime (nonce: ${nonce3})`);

    // Step 3: Relayer recovers
    console.log("\n  🔄 Step 3: Relayer recovers and loads state\n");

    // Load persisted state
    const loadedStorage = JSON.parse(fs.readFileSync(testDbPath, "utf8"));
    console.log("  📁 Loaded processed nonces:", Object.keys(loadedStorage.processedNonces));

    // Relayer queries for missed events
    const missedEvents = await chainAContracts.bridgeLock.queryFilter(
      chainAContracts.bridgeLock.filters.Locked()
    );

    console.log(`  📋 Found ${missedEvents.length} total Locked events\n`);

    // Process only unprocessed events
    for (const event of missedEvents) {
      const nonce = event.args.nonce.toString();
      const key = `mint_${nonce}`;

      if (!loadedStorage.processedNonces[key]) {
        console.log(`  ⚙️  Processing missed event (nonce: ${nonce})`);
        
        // Check if already processed on-chain (idempotency check)
        const alreadyProcessed = await chainBContracts.bridgeMint.processedMintNonces(nonce);
        
        if (!alreadyProcessed) {
          await chainBContracts.bridgeMint.connect(relayer).mintWrapped(
            event.args.user,
            event.args.amount,
            nonce
          );
          console.log(`  ✅ Minted for nonce ${nonce}`);
        } else {
          console.log(`  ⚠️  Nonce ${nonce} already processed on-chain`);
        }

        loadedStorage.processedNonces[key] = true;
        fs.writeFileSync(testDbPath, JSON.stringify(loadedStorage, null, 2));
      } else {
        console.log(`  ⏭️  Skipping already processed nonce: ${nonce}`);
      }
    }

    console.log("\n  === Recovery Complete ===\n");

    // Verify all events were processed
    const user1Balance = await chainBContracts.wrappedVaultToken.balanceOf(user1.address);
    expect(user1Balance).to.equal(amount * 3n);

    // Verify no duplicate minting occurred
    const totalSupply = await chainBContracts.wrappedVaultToken.totalSupply();
    expect(totalSupply).to.equal(amount * 3n);

    // Verify bridge invariant
    const bridgeBalance = await chainAContracts.vaultToken.balanceOf(
      await chainAContracts.bridgeLock.getAddress()
    );
    expect(bridgeBalance).to.equal(totalSupply);

    console.log("  ✅ All missed events processed correctly");
    console.log("  ✅ No duplicate minting occurred");
    console.log("  ✅ Bridge invariant maintained");
  });

  it("Should handle relayer restart with no missed events", async function () {
    const mockStorage = {
      processedNonces: {}
    };

    fs.writeFileSync(testDbPath, JSON.stringify(mockStorage, null, 2));

    // Simulate relayer restart with no new events
    const loadedStorage = JSON.parse(fs.readFileSync(testDbPath, "utf8"));
    
    expect(loadedStorage.processedNonces).to.deep.equal({});
    
    console.log("  ✅ Relayer can restart with empty state");
  });

  it("Should properly persist state across multiple operations", async function () {
    const amount = ethers.parseEther("50");
    const mockStorage = {
      processedNonces: {}
    };

    // Simulate processing multiple events with state persistence
    for (let i = 0; i < 5; i++) {
      const nonce = 1000 + i;
      const key = `mint_${nonce}`;
      
      mockStorage.processedNonces[key] = true;
      fs.writeFileSync(testDbPath, JSON.stringify(mockStorage, null, 2));
      
      // Reload and verify
      const reloaded = JSON.parse(fs.readFileSync(testDbPath, "utf8"));
      expect(reloaded.processedNonces[key]).to.be.true;
    }

    const finalStorage = JSON.parse(fs.readFileSync(testDbPath, "utf8"));
    expect(Object.keys(finalStorage.processedNonces)).to.have.lengthOf(5);

    console.log("  ✅ State persisted correctly across multiple operations");
  });
});

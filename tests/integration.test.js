const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Integration Tests - Full Bridge Flow", function () {
  let chainAContracts = {};
  let chainBContracts = {};
  let owner, relayer, user1;

  before(async function () {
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

    const GovernanceEmergency = await ethers.getContractFactory("GovernanceEmergency");
    chainAContracts.governanceEmergency = await GovernanceEmergency.deploy(relayer.address);
    await chainAContracts.governanceEmergency.waitForDeployment();

    await chainAContracts.governanceEmergency.setBridgeLock(
      await chainAContracts.bridgeLock.getAddress()
    );

    // Allow GovernanceEmergency to pause BridgeLock
    await chainAContracts.bridgeLock.setGovernanceEmergency(
      await chainAContracts.governanceEmergency.getAddress()
    );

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

    const GovernanceVoting = await ethers.getContractFactory("GovernanceVoting");
    chainBContracts.governanceVoting = await GovernanceVoting.deploy(
      await chainBContracts.wrappedVaultToken.getAddress()
    );
    await chainBContracts.governanceVoting.waitForDeployment();
  });

  describe("Lock and Mint Flow", function () {
    it("Should complete full lock-and-mint flow", async function () {
      const amount = ethers.parseEther("100");

      // Setup: Give user1 some tokens and approve bridge
      await chainAContracts.vaultToken.mint(user1.address, amount);
      await chainAContracts.vaultToken
        .connect(user1)
        .approve(await chainAContracts.bridgeLock.getAddress(), amount);

      // Step 1: User locks tokens on Chain A
      const balanceBeforeLock = await chainAContracts.vaultToken.balanceOf(user1.address);
      
      const lockTx = await chainAContracts.bridgeLock.connect(user1).lock(amount);
      const lockReceipt = await lockTx.wait();

      // Verify tokens are locked
      const balanceAfterLock = await chainAContracts.vaultToken.balanceOf(user1.address);
      expect(balanceBeforeLock - balanceAfterLock).to.equal(amount);

      // Verify event was emitted
      const lockedEvent = lockReceipt.logs.find(
        log => log.fragment && log.fragment.name === "Locked"
      );
      expect(lockedEvent).to.not.be.undefined;

      const nonce = lockedEvent.args.nonce;

      // Step 2: Relayer mints on Chain B (simulating relayer detecting event)
      // In real scenario, relayer would wait for confirmations
      const balanceBeforeMint = await chainBContracts.wrappedVaultToken.balanceOf(user1.address);

      await chainBContracts.bridgeMint
        .connect(relayer)
        .mintWrapped(user1.address, amount, nonce);

      const balanceAfterMint = await chainBContracts.wrappedVaultToken.balanceOf(user1.address);
      expect(balanceAfterMint - balanceBeforeMint).to.equal(amount);

      // Verify bridge balance invariant
      const bridgeBalance = await chainAContracts.vaultToken.balanceOf(
        await chainAContracts.bridgeLock.getAddress()
      );
      const wrappedSupply = await chainBContracts.wrappedVaultToken.totalSupply();
      expect(bridgeBalance).to.equal(wrappedSupply);
    });
  });

  describe("Burn and Unlock Flow", function () {
    it("Should complete full burn-and-unlock flow", async function () {
      const amount = ethers.parseEther("100");

      // Setup: Lock tokens first to get wrapped tokens
      await chainAContracts.vaultToken.mint(user1.address, amount);
      await chainAContracts.vaultToken
        .connect(user1)
        .approve(await chainAContracts.bridgeLock.getAddress(), amount);
      await chainAContracts.bridgeLock.connect(user1).lock(amount);
      await chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 1);

      // Step 1: User burns wrapped tokens on Chain B
      const wrappedBalanceBefore = await chainBContracts.wrappedVaultToken.balanceOf(user1.address);

      const burnTx = await chainBContracts.bridgeMint.connect(user1).burn(amount);
      const burnReceipt = await burnTx.wait();

      const wrappedBalanceAfter = await chainBContracts.wrappedVaultToken.balanceOf(user1.address);
      expect(wrappedBalanceBefore - wrappedBalanceAfter).to.equal(amount);

      // Verify event was emitted
      const burnedEvent = burnReceipt.logs.find(
        log => log.fragment && log.fragment.name === "Burned"
      );
      expect(burnedEvent).to.not.be.undefined;

      const nonce = burnedEvent.args.nonce;

      // Step 2: Relayer unlocks on Chain A
      const vaultBalanceBefore = await chainAContracts.vaultToken.balanceOf(user1.address);

      await chainAContracts.bridgeLock
        .connect(relayer)
        .unlock(user1.address, amount, nonce);

      const vaultBalanceAfter = await chainAContracts.vaultToken.balanceOf(user1.address);
      expect(vaultBalanceAfter - vaultBalanceBefore).to.equal(amount);

      // Verify bridge balance invariant
      const bridgeBalance = await chainAContracts.vaultToken.balanceOf(
        await chainAContracts.bridgeLock.getAddress()
      );
      const wrappedSupply = await chainBContracts.wrappedVaultToken.totalSupply();
      expect(bridgeBalance).to.equal(wrappedSupply);
    });
  });

  describe("Cross-Chain Governance", function () {
    it("Should execute emergency pause from governance vote", async function () {
      const amount = ethers.parseEther("200");

      // Lock tokens first to maintain invariant
      await chainAContracts.vaultToken.mint(user1.address, amount);
      await chainAContracts.vaultToken
        .connect(user1)
        .approve(await chainAContracts.bridgeLock.getAddress(), amount);
      await chainAContracts.bridgeLock.connect(user1).lock(amount);

      // Give users voting power
      await chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 100);

      // Create proposal
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["string"], ["pause()"]);
      await chainBContracts.governanceVoting.connect(user1).propose("Emergency pause", data);

      // Vote
      await chainBContracts.governanceVoting.connect(user1).vote(0, true);

      // Mine blocks to pass voting period
      for (let i = 0; i < 11; i++) {
        await ethers.provider.send("evm_mine");
      }

      // Execute proposal
      const executeTx = await chainBContracts.governanceVoting.execute(0);
      const executeReceipt = await executeTx.wait();

      // Verify ProposalPassed event
      const proposalEvent = executeReceipt.logs.find(
        log => log.fragment && log.fragment.name === "ProposalPassed"
      );
      expect(proposalEvent).to.not.be.undefined;

      const proposalId = proposalEvent.args.proposalId;

      // Relayer executes emergency action
      await chainAContracts.governanceEmergency.connect(relayer).pauseBridge(proposalId);

      // Verify bridge is paused
      await chainAContracts.vaultToken.mint(user1.address, amount);
      await chainAContracts.vaultToken
        .connect(user1)
        .approve(await chainAContracts.bridgeLock.getAddress(), amount);

      await expect(
        chainAContracts.bridgeLock.connect(user1).lock(amount)
      ).to.be.revertedWithCustomError(chainAContracts.bridgeLock, "EnforcedPause");

      // Unpause the bridge for subsequent tests
      await chainAContracts.bridgeLock.unpause();
    });
  });

  describe("Replay Protection", function () {
    it("Should prevent mint replay attacks", async function () {
      const amount = ethers.parseEther("50");
      const nonce = 500;

      // Lock tokens first to maintain invariant
      await chainAContracts.vaultToken.mint(user1.address, amount);
      await chainAContracts.vaultToken
        .connect(user1)
        .approve(await chainAContracts.bridgeLock.getAddress(), amount);
      await chainAContracts.bridgeLock.connect(user1).lock(amount);

      // First mint
      await chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, nonce);

      // Attempt replay
      await expect(
        chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, nonce)
      ).to.be.revertedWith("BridgeMint: nonce already processed");
    });

    it("Should prevent unlock replay attacks", async function () {
      const amount = ethers.parseEther("50");
      const nonce = 200;
      const lockNonce = 600; // Unique nonce for the lock event

      // Lock tokens first and mint on B to maintain invariant
      await chainAContracts.vaultToken.mint(user1.address, amount);
      await chainAContracts.vaultToken
        .connect(user1)
        .approve(await chainAContracts.bridgeLock.getAddress(), amount);
      await chainAContracts.bridgeLock.connect(user1).lock(amount);
      
      // Mint on Chain B to maintain invariant
      await chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, lockNonce);
      
      // Burn on Chain B before unlocking
      await chainBContracts.bridgeMint.connect(user1).burn(amount);

      // First unlock
      await chainAContracts.bridgeLock.connect(relayer).unlock(user1.address, amount, nonce);

      // Attempt replay
      await expect(
        chainAContracts.bridgeLock.connect(relayer).unlock(user1.address, amount, nonce)
      ).to.be.revertedWith("BridgeLock: nonce already processed");
    });
  });

  describe("Bridge Invariant", function () {
    it("Should maintain balance invariant across multiple operations", async function () {
      const amount = ethers.parseEther("10");

      // Multiple locks
      for (let i = 0; i < 5; i++) {
        await chainAContracts.vaultToken.mint(user1.address, amount);
        await chainAContracts.vaultToken
          .connect(user1)
          .approve(await chainAContracts.bridgeLock.getAddress(), amount);
        await chainAContracts.bridgeLock.connect(user1).lock(amount);
        await chainBContracts.bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 1000 + i);
      }

      // Check invariant
      let bridgeBalance = await chainAContracts.vaultToken.balanceOf(
        await chainAContracts.bridgeLock.getAddress()
      );
      let wrappedSupply = await chainBContracts.wrappedVaultToken.totalSupply();
      expect(bridgeBalance).to.equal(wrappedSupply);

      // Multiple burns
      for (let i = 0; i < 3; i++) {
        await chainBContracts.bridgeMint.connect(user1).burn(amount);
        await chainAContracts.bridgeLock.connect(relayer).unlock(user1.address, amount, 2000 + i);
      }

      // Check invariant again
      bridgeBalance = await chainAContracts.vaultToken.balanceOf(
        await chainAContracts.bridgeLock.getAddress()
      );
      wrappedSupply = await chainBContracts.wrappedVaultToken.totalSupply();
      expect(bridgeBalance).to.equal(wrappedSupply);
    });
  });
});

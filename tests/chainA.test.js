const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Chain A Contracts - Unit Tests", function () {
  let vaultToken, bridgeLock, governanceEmergency;
  let owner, relayer, user1, user2;

  beforeEach(async function () {
    [owner, relayer, user1, user2] = await ethers.getSigners();

    // Deploy VaultToken
    const VaultToken = await ethers.getContractFactory("VaultToken");
    vaultToken = await VaultToken.deploy();
    await vaultToken.waitForDeployment();

    // Deploy BridgeLock
    const BridgeLock = await ethers.getContractFactory("BridgeLock");
    bridgeLock = await BridgeLock.deploy(await vaultToken.getAddress(), relayer.address);
    await bridgeLock.waitForDeployment();

    // Deploy GovernanceEmergency
    const GovernanceEmergency = await ethers.getContractFactory("GovernanceEmergency");
    governanceEmergency = await GovernanceEmergency.deploy(relayer.address);
    await governanceEmergency.waitForDeployment();

    // Set BridgeLock in GovernanceEmergency
    await governanceEmergency.setBridgeLock(await bridgeLock.getAddress());
    
    // Allow GovernanceEmergency to pause BridgeLock
    await bridgeLock.setGovernanceEmergency(await governanceEmergency.getAddress());
  });

  describe("VaultToken", function () {
    it("Should have correct name and symbol", async function () {
      expect(await vaultToken.name()).to.equal("Vault Token");
      expect(await vaultToken.symbol()).to.equal("VAULT");
    });

    it("Should mint initial supply to deployer", async function () {
      const balance = await vaultToken.balanceOf(owner.address);
      expect(balance).to.be.gt(0);
    });

    it("Should allow minting", async function () {
      const amount = ethers.parseEther("100");
      await vaultToken.mint(user1.address, amount);
      expect(await vaultToken.balanceOf(user1.address)).to.equal(amount);
    });
  });

  describe("BridgeLock", function () {
    beforeEach(async function () {
      const amount = ethers.parseEther("1000");
      await vaultToken.mint(user1.address, amount);
      await vaultToken.connect(user1).approve(await bridgeLock.getAddress(), amount);
    });

    it("Should lock tokens and emit event", async function () {
      const amount = ethers.parseEther("100");
      
      await expect(bridgeLock.connect(user1).lock(amount))
        .to.emit(bridgeLock, "Locked")
        .withArgs(user1.address, amount, 0);

      const lockedBalance = await vaultToken.balanceOf(await bridgeLock.getAddress());
      expect(lockedBalance).to.equal(amount);
    });

    it("Should increment nonce for each lock", async function () {
      const amount = ethers.parseEther("50");
      
      await expect(bridgeLock.connect(user1).lock(amount))
        .to.emit(bridgeLock, "Locked")
        .withArgs(user1.address, amount, 0);

      await expect(bridgeLock.connect(user1).lock(amount))
        .to.emit(bridgeLock, "Locked")
        .withArgs(user1.address, amount, 1);
    });

    it("Should only allow relayer to unlock", async function () {
      await expect(
        bridgeLock.connect(user1).unlock(user1.address, ethers.parseEther("100"), 0)
      ).to.be.revertedWith("BridgeLock: caller is not the relayer");
    });

    it("Should unlock tokens correctly", async function () {
      const amount = ethers.parseEther("100");
      
      // First lock some tokens
      await bridgeLock.connect(user1).lock(amount);
      
      const balanceBefore = await vaultToken.balanceOf(user2.address);
      
      // Unlock to different user
      await expect(bridgeLock.connect(relayer).unlock(user2.address, amount, 0))
        .to.emit(bridgeLock, "Unlocked")
        .withArgs(user2.address, amount, 0);

      const balanceAfter = await vaultToken.balanceOf(user2.address);
      expect(balanceAfter - balanceBefore).to.equal(amount);
    });

    it("Should prevent replay attacks on unlock", async function () {
      const amount = ethers.parseEther("100");
      
      await bridgeLock.connect(user1).lock(amount);
      await bridgeLock.connect(relayer).unlock(user1.address, amount, 0);
      
      // Try to unlock again with same nonce
      await expect(
        bridgeLock.connect(relayer).unlock(user1.address, amount, 0)
      ).to.be.revertedWith("BridgeLock: nonce already processed");
    });

    it("Should pause and unpause", async function () {
      await bridgeLock.pause();
      
      await expect(
        bridgeLock.connect(user1).lock(ethers.parseEther("100"))
      ).to.be.revertedWithCustomError(bridgeLock, "EnforcedPause");

      await bridgeLock.unpause();
      
      await expect(bridgeLock.connect(user1).lock(ethers.parseEther("100")))
        .to.emit(bridgeLock, "Locked");
    });
  });

  describe("GovernanceEmergency", function () {
    it("Should only allow relayer to execute emergency action", async function () {
      await expect(
        governanceEmergency.connect(user1).pauseBridge(1)
      ).to.be.revertedWith("GovernanceEmergency: caller is not the relayer");
    });

    it("Should execute pause bridge", async function () {
      // Lock some tokens first
      const amount = ethers.parseEther("100");
      await vaultToken.mint(user1.address, amount);
      await vaultToken.connect(user1).approve(await bridgeLock.getAddress(), amount);
      
      // Pause bridge through governance
      await governanceEmergency.connect(relayer).pauseBridge(1);
      
      // Verify bridge is paused
      await expect(
        bridgeLock.connect(user1).lock(amount)
      ).to.be.revertedWithCustomError(bridgeLock, "EnforcedPause");
    });

    it("Should prevent replay attacks on governance", async function () {
      await governanceEmergency.connect(relayer).pauseBridge(1);
      
      await expect(
        governanceEmergency.connect(relayer).pauseBridge(1)
      ).to.be.revertedWith("GovernanceEmergency: proposal already processed");
    });
  });
});

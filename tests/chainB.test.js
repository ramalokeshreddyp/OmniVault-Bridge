const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("Chain B Contracts - Unit Tests", function () {
  let wrappedVaultToken, bridgeMint, governanceVoting;
  let owner, relayer, user1, user2;

  beforeEach(async function () {
    [owner, relayer, user1, user2] = await ethers.getSigners();

    // Deploy WrappedVaultToken
    const WrappedVaultToken = await ethers.getContractFactory("WrappedVaultToken");
    wrappedVaultToken = await WrappedVaultToken.deploy();
    await wrappedVaultToken.waitForDeployment();

    // Deploy BridgeMint
    const BridgeMint = await ethers.getContractFactory("BridgeMint");
    bridgeMint = await BridgeMint.deploy(await wrappedVaultToken.getAddress(), relayer.address);
    await bridgeMint.waitForDeployment();

    // Set BridgeMint in WrappedVaultToken
    await wrappedVaultToken.setBridgeMint(await bridgeMint.getAddress());

    // Deploy GovernanceVoting
    const GovernanceVoting = await ethers.getContractFactory("GovernanceVoting");
    governanceVoting = await GovernanceVoting.deploy(await wrappedVaultToken.getAddress());
    await governanceVoting.waitForDeployment();
  });

  describe("WrappedVaultToken", function () {
    it("Should have correct name and symbol", async function () {
      expect(await wrappedVaultToken.name()).to.equal("Wrapped Vault Token");
      expect(await wrappedVaultToken.symbol()).to.equal("wVAULT");
    });

    it("Should only allow BridgeMint to mint", async function () {
      const amount = ethers.parseEther("100");
      
      await expect(
        wrappedVaultToken.mint(user1.address, amount)
      ).to.be.revertedWith("WrappedVaultToken: caller is not bridge mint");
    });

    it("Should allow BridgeMint to mint", async function () {
      const amount = ethers.parseEther("100");
      const bridgeMintAddress = await bridgeMint.getAddress();
      
      await wrappedVaultToken.connect(owner).setBridgeMint(bridgeMintAddress);
      
      // Mint through BridgeMint (only relayer can call mintWrapped)
      await bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 0);
      
      expect(await wrappedVaultToken.balanceOf(user1.address)).to.equal(amount);
    });
  });

  describe("BridgeMint", function () {
    it("Should only allow relayer to mint", async function () {
      await expect(
        bridgeMint.connect(user1).mintWrapped(user1.address, ethers.parseEther("100"), 0)
      ).to.be.revertedWith("BridgeMint: caller is not the relayer");
    });

    it("Should mint wrapped tokens correctly", async function () {
      const amount = ethers.parseEther("100");
      
      await expect(bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 0))
        .to.emit(bridgeMint, "Minted")
        .withArgs(user1.address, amount, 0);

      expect(await wrappedVaultToken.balanceOf(user1.address)).to.equal(amount);
    });

    it("Should prevent replay attacks on mint", async function () {
      const amount = ethers.parseEther("100");
      
      await bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 0);
      
      await expect(
        bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 0)
      ).to.be.revertedWith("BridgeMint: nonce already processed");
    });

    it("Should burn tokens and emit event", async function () {
      const amount = ethers.parseEther("100");
      
      // First mint some tokens
      await bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 0);
      
      // Then burn them
      await expect(bridgeMint.connect(user1).burn(amount))
        .to.emit(bridgeMint, "Burned")
        .withArgs(user1.address, amount, 0);

      expect(await wrappedVaultToken.balanceOf(user1.address)).to.equal(0);
    });

    it("Should increment nonce for each burn", async function () {
      const amount = ethers.parseEther("100");
      
      // Mint tokens
      await bridgeMint.connect(relayer).mintWrapped(user1.address, amount * 2n, 0);
      
      // Burn twice
      await expect(bridgeMint.connect(user1).burn(amount))
        .to.emit(bridgeMint, "Burned")
        .withArgs(user1.address, amount, 0);

      await expect(bridgeMint.connect(user1).burn(amount))
        .to.emit(bridgeMint, "Burned")
        .withArgs(user1.address, amount, 1);
    });
  });

  describe("GovernanceVoting", function () {
    beforeEach(async function () {
      // Mint some wrapped tokens for voting
      const amount = ethers.parseEther("1000");
      await bridgeMint.connect(relayer).mintWrapped(user1.address, amount, 0);
      await bridgeMint.connect(relayer).mintWrapped(user2.address, amount, 1);
    });

    it("Should create a proposal", async function () {
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["string"], ["pause()"]);
      
      await expect(governanceVoting.connect(user1).propose("Pause the bridge", data))
        .to.emit(governanceVoting, "ProposalCreated");
    });

    it("Should allow voting on proposal", async function () {
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["string"], ["pause()"]);
      await governanceVoting.connect(user1).propose("Pause the bridge", data);
      
      const votingPower = await wrappedVaultToken.balanceOf(user1.address);
      
      await expect(governanceVoting.connect(user1).vote(0, true))
        .to.emit(governanceVoting, "VoteCast")
        .withArgs(user1.address, 0, true, votingPower);
    });

    it("Should not allow double voting", async function () {
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["string"], ["pause()"]);
      await governanceVoting.connect(user1).propose("Pause the bridge", data);
      
      await governanceVoting.connect(user1).vote(0, true);
      
      await expect(
        governanceVoting.connect(user1).vote(0, true)
      ).to.be.revertedWith("GovernanceVoting: already voted");
    });

    it("Should execute passed proposal", async function () {
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["string"], ["pause()"]);
      await governanceVoting.connect(user1).propose("Pause the bridge", data);
      
      // Vote
      await governanceVoting.connect(user1).vote(0, true);
      
      // Mine blocks to pass voting period
      for (let i = 0; i < 11; i++) {
        await ethers.provider.send("evm_mine");
      }
      
      // Execute
      await expect(governanceVoting.execute(0))
        .to.emit(governanceVoting, "ProposalPassed");
    });

    it("Should fail proposal if quorum not met", async function () {
      // Set high quorum
      await governanceVoting.setQuorum(ethers.parseEther("10000"));
      
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["string"], ["pause()"]);
      await governanceVoting.connect(user1).propose("Pause the bridge", data);
      
      await governanceVoting.connect(user1).vote(0, true);
      
      // Mine blocks to pass voting period
      for (let i = 0; i < 11; i++) {
        await ethers.provider.send("evm_mine");
      }
      
      await expect(governanceVoting.execute(0))
        .to.emit(governanceVoting, "ProposalFailed");
    });
  });
});

const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("=== Bridge Interaction Script ===\n");

  const [deployer, user1] = await hre.ethers.getSigners();
  console.log("Using accounts:");
  console.log("  Deployer:", deployer.address);
  console.log("  User1:", user1.address);

  // Load deployment addresses
  const deploymentsDir = path.join(__dirname, "..", "deployments");
  const chainAPath = path.join(deploymentsDir, "chainA.json");
  const chainBPath = path.join(deploymentsDir, "chainB.json");

  if (!fs.existsSync(chainAPath) || !fs.existsSync(chainBPath)) {
    console.error("❌ Deployment files not found. Please deploy contracts first.");
    process.exit(1);
  }

  const chainA = JSON.parse(fs.readFileSync(chainAPath, "utf8"));
  const chainB = JSON.parse(fs.readFileSync(chainBPath, "utf8"));

  console.log("\n=== Chain A Contracts ===");
  console.log("VaultToken:", chainA.contracts.VaultToken);
  console.log("BridgeLock:", chainA.contracts.BridgeLock);
  console.log("GovernanceEmergency:", chainA.contracts.GovernanceEmergency);

  console.log("\n=== Chain B Contracts ===");
  console.log("WrappedVaultToken:", chainB.contracts.WrappedVaultToken);
  console.log("BridgeMint:", chainB.contracts.BridgeMint);
  console.log("GovernanceVoting:", chainB.contracts.GovernanceVoting);

  // Get contract instances
  const vaultToken = await hre.ethers.getContractAt("VaultToken", chainA.contracts.VaultToken);
  const bridgeLock = await hre.ethers.getContractAt("BridgeLock", chainA.contracts.BridgeLock);
  const wrappedToken = await hre.ethers.getContractAt("WrappedVaultToken", chainB.contracts.WrappedVaultToken);
  
  // Example: Lock tokens
  console.log("\n=== Example: Locking Tokens ===");
  const amount = hre.ethers.parseEther("100");
  
  // Mint tokens to user1
  console.log("1. Minting 100 VAULT to user1...");
  await vaultToken.mint(user1.address, amount);
  
  // Approve bridge
  console.log("2. Approving BridgeLock...");
  await vaultToken.connect(user1).approve(await bridgeLock.getAddress(), amount);
  
  // Lock tokens
  console.log("3. Locking 100 VAULT...");
  const tx = await bridgeLock.connect(user1).lock(amount);
  const receipt = await tx.wait();
  
  const lockedEvent = receipt.logs.find(log => {
    try {
      return bridgeLock.interface.parseLog(log).name === "Locked";
    } catch {
      return false;
    }
  });
  
  if (lockedEvent) {
    const parsed = bridgeLock.interface.parseLog(lockedEvent);
    console.log("✅ Locked event emitted:");
    console.log("   User:", parsed.args.user);
    console.log("   Amount:", hre.ethers.formatEther(parsed.args.amount), "VAULT");
    console.log("   Nonce:", parsed.args.nonce.toString());
  }

  // Check balances
  console.log("\n=== Checking Balances ===");
  const user1VaultBalance = await vaultToken.balanceOf(user1.address);
  const bridgeVaultBalance = await vaultToken.balanceOf(await bridgeLock.getAddress());
  const user1WrappedBalance = await wrappedToken.balanceOf(user1.address);
  const wrappedSupply = await wrappedToken.totalSupply();

  console.log("User1 VAULT balance:", hre.ethers.formatEther(user1VaultBalance));
  console.log("Bridge VAULT balance:", hre.ethers.formatEther(bridgeVaultBalance));
  console.log("User1 wVAULT balance:", hre.ethers.formatEther(user1WrappedBalance));
  console.log("wVAULT total supply:", hre.ethers.formatEther(wrappedSupply));

  console.log("\n💡 Tip: The relayer should detect the Locked event and mint wrapped tokens on Chain B");
  console.log("💡 Check the relayer logs to see the cross-chain message processing");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

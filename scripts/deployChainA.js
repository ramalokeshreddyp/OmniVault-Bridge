const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("=== Deploying to Chain A (Settlement Chain) ===");
  
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying with account:", deployer.address);
  
  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", hre.ethers.formatEther(balance), "ETH");

  // Deploy VaultToken
  console.log("\n1. Deploying VaultToken...");
  const VaultToken = await hre.ethers.getContractFactory("VaultToken");
  const vaultToken = await VaultToken.deploy();
  await vaultToken.waitForDeployment();
  const vaultTokenAddress = await vaultToken.getAddress();
  console.log("VaultToken deployed to:", vaultTokenAddress);

  // Deploy BridgeLock
  console.log("\n2. Deploying BridgeLock...");
  const BridgeLock = await hre.ethers.getContractFactory("BridgeLock");
  const bridgeLock = await BridgeLock.deploy(vaultTokenAddress, deployer.address);
  await bridgeLock.waitForDeployment();
  const bridgeLockAddress = await bridgeLock.getAddress();
  console.log("BridgeLock deployed to:", bridgeLockAddress);

  // Deploy GovernanceEmergency
  console.log("\n3. Deploying GovernanceEmergency...");
  const GovernanceEmergency = await hre.ethers.getContractFactory("GovernanceEmergency");
  const governanceEmergency = await GovernanceEmergency.deploy(deployer.address);
  await governanceEmergency.waitForDeployment();
  const governanceEmergencyAddress = await governanceEmergency.getAddress();
  console.log("GovernanceEmergency deployed to:", governanceEmergencyAddress);

  // Set BridgeLock in GovernanceEmergency
  console.log("\n4. Configuring GovernanceEmergency...");
  const tx = await governanceEmergency.setBridgeLock(bridgeLockAddress);
  await tx.wait();
  console.log("BridgeLock set in GovernanceEmergency");

  // Save deployment addresses
  const deploymentInfo = {
    chainId: (await hre.ethers.provider.getNetwork()).chainId.toString(),
    deployer: deployer.address,
    contracts: {
      VaultToken: vaultTokenAddress,
      BridgeLock: bridgeLockAddress,
      GovernanceEmergency: governanceEmergencyAddress
    },
    timestamp: new Date().toISOString()
  };

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  if (!fs.existsSync(deploymentsDir)) {
    fs.mkdirSync(deploymentsDir, { recursive: true });
  }

  const deploymentPath = path.join(deploymentsDir, "chainA.json");
  fs.writeFileSync(deploymentPath, JSON.stringify(deploymentInfo, null, 2));
  console.log("\n=== Deployment info saved to:", deploymentPath, "===");

  console.log("\n=== Chain A Deployment Summary ===");
  console.log("VaultToken:", vaultTokenAddress);
  console.log("BridgeLock:", bridgeLockAddress);
  console.log("GovernanceEmergency:", governanceEmergencyAddress);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("=== Deploying to Chain B (Execution Chain) ===");
  
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying with account:", deployer.address);
  
  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", hre.ethers.formatEther(balance), "ETH");

  // Deploy WrappedVaultToken
  console.log("\n1. Deploying WrappedVaultToken...");
  const WrappedVaultToken = await hre.ethers.getContractFactory("WrappedVaultToken");
  const wrappedVaultToken = await WrappedVaultToken.deploy();
  await wrappedVaultToken.waitForDeployment();
  const wrappedVaultTokenAddress = await wrappedVaultToken.getAddress();
  console.log("WrappedVaultToken deployed to:", wrappedVaultTokenAddress);

  // Deploy BridgeMint
  console.log("\n2. Deploying BridgeMint...");
  const BridgeMint = await hre.ethers.getContractFactory("BridgeMint");
  const bridgeMint = await BridgeMint.deploy(wrappedVaultTokenAddress, deployer.address);
  await bridgeMint.waitForDeployment();
  const bridgeMintAddress = await bridgeMint.getAddress();
  console.log("BridgeMint deployed to:", bridgeMintAddress);

  // Set BridgeMint in WrappedVaultToken
  console.log("\n3. Configuring WrappedVaultToken...");
  let tx = await wrappedVaultToken.setBridgeMint(bridgeMintAddress);
  await tx.wait();
  console.log("BridgeMint set in WrappedVaultToken");

  // Deploy GovernanceVoting
  console.log("\n4. Deploying GovernanceVoting...");
  const GovernanceVoting = await hre.ethers.getContractFactory("GovernanceVoting");
  const governanceVoting = await GovernanceVoting.deploy(wrappedVaultTokenAddress);
  await governanceVoting.waitForDeployment();
  const governanceVotingAddress = await governanceVoting.getAddress();
  console.log("GovernanceVoting deployed to:", governanceVotingAddress);

  // Save deployment addresses
  const deploymentInfo = {
    chainId: (await hre.ethers.provider.getNetwork()).chainId.toString(),
    deployer: deployer.address,
    contracts: {
      WrappedVaultToken: wrappedVaultTokenAddress,
      BridgeMint: bridgeMintAddress,
      GovernanceVoting: governanceVotingAddress
    },
    timestamp: new Date().toISOString()
  };

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  if (!fs.existsSync(deploymentsDir)) {
    fs.mkdirSync(deploymentsDir, { recursive: true });
  }

  const deploymentPath = path.join(deploymentsDir, "chainB.json");
  fs.writeFileSync(deploymentPath, JSON.stringify(deploymentInfo, null, 2));
  console.log("\n=== Deployment info saved to:", deploymentPath, "===");

  console.log("\n=== Chain B Deployment Summary ===");
  console.log("WrappedVaultToken:", wrappedVaultTokenAddress);
  console.log("BridgeMint:", bridgeMintAddress);
  console.log("GovernanceVoting:", governanceVotingAddress);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

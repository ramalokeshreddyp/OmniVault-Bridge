const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  console.log("=== Deploying to Both Chains ===\n");

  // Deploy Chain A
  console.log("Step 1: Deploying to Chain A...");
  await hre.run("run", {
    script: "scripts/deployChainA.js",
    network: "chainA"
  });

  console.log("\n========================================\n");

  // Deploy Chain B
  console.log("Step 2: Deploying to Chain B...");
  await hre.run("run", {
    script: "scripts/deployChainB.js",
    network: "chainB"
  });

  console.log("\n=== All Deployments Complete ===");
  
  // Load both deployment files
  const deploymentsDir = path.join(__dirname, "..", "deployments");
  const chainAPath = path.join(deploymentsDir, "chainA.json");
  const chainBPath = path.join(deploymentsDir, "chainB.json");

  if (fs.existsSync(chainAPath) && fs.existsSync(chainBPath)) {
    const chainA = JSON.parse(fs.readFileSync(chainAPath, "utf8"));
    const chainB = JSON.parse(fs.readFileSync(chainBPath, "utf8"));

    console.log("\n=== Chain A Contracts ===");
    Object.entries(chainA.contracts).forEach(([name, address]) => {
      console.log(`${name}: ${address}`);
    });

    console.log("\n=== Chain B Contracts ===");
    Object.entries(chainB.contracts).forEach(([name, address]) => {
      console.log(`${name}: ${address}`);
    });
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

async function main() {
  const pk =
    process.env.DEPLOYER_PRIVATE_KEY ||
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

  const chainA = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "deployments", "chainA.json"), "utf8")
  );
  const chainB = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "deployments", "chainB.json"), "utf8")
  );

  const providerA = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
  const providerB = new ethers.JsonRpcProvider("http://127.0.0.1:9545");
  const walletA = new ethers.Wallet(pk, providerA);

  const vaultAbi = [
    "function mint(address,uint256)",
    "function approve(address,uint256) returns (bool)",
    "function balanceOf(address) view returns (uint256)"
  ];
  const lockAbi = [
    "function lock(uint256)",
    "event Locked(address indexed user,uint256 amount,uint256 nonce)"
  ];
  const wrappedAbi = ["function balanceOf(address) view returns (uint256)"];

  const vault = new ethers.Contract(chainA.contracts.VaultToken, vaultAbi, walletA);
  const bridgeLock = new ethers.Contract(chainA.contracts.BridgeLock, lockAbi, walletA);
  const wrapped = new ethers.Contract(chainB.contracts.WrappedVaultToken, wrappedAbi, providerB);

  const amount = ethers.parseEther("10");

  console.log("Minting to relayer address...");
  await (await vault.mint(walletA.address, amount)).wait();

  console.log("Approving BridgeLock...");
  await (await vault.approve(chainA.contracts.BridgeLock, amount)).wait();

  console.log("Locking tokens...");
  const tx = await bridgeLock.lock(amount);
  const receipt = await tx.wait();

  const iface = new ethers.Interface(lockAbi);
  let nonce = null;
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed && parsed.name === "Locked") {
        nonce = parsed.args.nonce.toString();
        break;
      }
    } catch (error) {
      // Ignore non-matching logs.
    }
  }

  console.log("Locked nonce:", nonce);
  console.log("Waiting for relayer mint...");

  const start = Date.now();
  while (true) {
    const bal = await wrapped.balanceOf(walletA.address);
    if (bal >= amount) {
      console.log("Minted on Chain B. Balance:", ethers.formatEther(bal));
      break;
    }
    if (Date.now() - start > 60000) {
      throw new Error("Timed out waiting for mint");
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title VaultToken
 * @dev Standard ERC20 token that will be locked on Chain A
 */
contract VaultToken is ERC20 {
    constructor() ERC20("Vault Token", "VAULT") {
        // Mint 1 million tokens to deployer for testing
        _mint(msg.sender, 1_000_000 * 10**decimals());
    }

    /**
     * @dev Mint additional tokens (for testing purposes)
     * @param to Address to receive tokens
     * @param amount Amount to mint
     */
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title WrappedVaultToken
 * @dev Wrapped version of VaultToken on Chain B
 * Only mintable and burnable by the BridgeMint contract
 */
contract WrappedVaultToken is ERC20, Ownable {
    address public bridgeMint;

    event BridgeMintUpdated(address indexed oldBridgeMint, address indexed newBridgeMint);

    modifier onlyBridgeMint() {
        require(msg.sender == bridgeMint, "WrappedVaultToken: caller is not bridge mint");
        _;
    }

    constructor() ERC20("Wrapped Vault Token", "wVAULT") Ownable(msg.sender) {}

    /**
     * @dev Set the BridgeMint contract address
     * @param _bridgeMint BridgeMint contract address
     */
    function setBridgeMint(address _bridgeMint) external onlyOwner {
        require(_bridgeMint != address(0), "WrappedVaultToken: invalid bridge mint");
        address oldBridgeMint = bridgeMint;
        bridgeMint = _bridgeMint;
        emit BridgeMintUpdated(oldBridgeMint, _bridgeMint);
    }

    /**
     * @dev Mint wrapped tokens
     * @param to Address to receive tokens
     * @param amount Amount to mint
     */
    function mint(address to, uint256 amount) external onlyBridgeMint {
        _mint(to, amount);
    }

    /**
     * @dev Burn wrapped tokens
     * @param from Address to burn from
     * @param amount Amount to burn
     */
    function burn(address from, uint256 amount) external onlyBridgeMint {
        _burn(from, amount);
    }
}

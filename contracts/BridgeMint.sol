// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "./WrappedVaultToken.sol";

/**
 * @title BridgeMint
 * @dev Contract for minting and burning WrappedVaultToken on Chain B
 * Implements replay protection via nonce tracking
 */
contract BridgeMint is Ownable {
    WrappedVaultToken public immutable wrappedToken;
    address public relayer;
    uint256 public burnNonce;
    
    // Mapping to track processed mint nonces (replay protection)
    mapping(uint256 => bool) public processedMintNonces;

    event Minted(address indexed user, uint256 amount, uint256 nonce);
    event Burned(address indexed user, uint256 amount, uint256 nonce);
    event RelayerUpdated(address indexed oldRelayer, address indexed newRelayer);

    modifier onlyRelayer() {
        require(msg.sender == relayer, "BridgeMint: caller is not the relayer");
        _;
    }

    constructor(address _wrappedToken, address _relayer) Ownable(msg.sender) {
        require(_wrappedToken != address(0), "BridgeMint: invalid wrapped token");
        require(_relayer != address(0), "BridgeMint: invalid relayer");
        
        wrappedToken = WrappedVaultToken(_wrappedToken);
        relayer = _relayer;
    }

    /**
     * @dev Mint wrapped tokens when bridging from Chain A
     * @param user Address to receive minted tokens
     * @param amount Amount to mint
     * @param nonce Unique nonce for replay protection
     */
    function mintWrapped(address user, uint256 amount, uint256 nonce) external onlyRelayer {
        require(user != address(0), "BridgeMint: invalid user address");
        require(amount > 0, "BridgeMint: amount must be greater than zero");
        require(!processedMintNonces[nonce], "BridgeMint: nonce already processed");
        
        processedMintNonces[nonce] = true;
        
        wrappedToken.mint(user, amount);
        
        emit Minted(user, amount, nonce);
    }

    /**
     * @dev Burn wrapped tokens to bridge back to Chain A
     * @param amount Amount of tokens to burn
     */
    function burn(uint256 amount) external {
        require(amount > 0, "BridgeMint: amount must be greater than zero");
        
        uint256 nonce = burnNonce++;
        
        wrappedToken.burn(msg.sender, amount);
        
        emit Burned(msg.sender, amount, nonce);
    }

    /**
     * @dev Update the relayer address
     * @param _relayer New relayer address
     */
    function setRelayer(address _relayer) external onlyOwner {
        require(_relayer != address(0), "BridgeMint: invalid relayer");
        address oldRelayer = relayer;
        relayer = _relayer;
        emit RelayerUpdated(oldRelayer, _relayer);
    }
}

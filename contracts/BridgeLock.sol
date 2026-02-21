// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title BridgeLock
 * @dev Contract for locking and unlocking VaultToken on Chain A
 * Implements replay protection via nonce tracking
 */
contract BridgeLock is Ownable, Pausable {
    using SafeERC20 for IERC20;

    IERC20 public immutable vaultToken;
    address public relayer;
    address public governanceEmergency;
    uint256 public lockNonce;
    
    // Mapping to track processed unlock nonces (replay protection)
    mapping(uint256 => bool) public processedUnlockNonces;

    event Locked(address indexed user, uint256 amount, uint256 nonce);
    event Unlocked(address indexed user, uint256 amount, uint256 nonce);
    event RelayerUpdated(address indexed oldRelayer, address indexed newRelayer);

    modifier onlyRelayer() {
        require(msg.sender == relayer, "BridgeLock: caller is not the relayer");
        _;
    }

    constructor(address _vaultToken, address _relayer) Ownable(msg.sender) {
        require(_vaultToken != address(0), "BridgeLock: invalid vault token");
        require(_relayer != address(0), "BridgeLock: invalid relayer");
        
        vaultToken = IERC20(_vaultToken);
        relayer = _relayer;
    }

    /**
     * @dev Lock tokens to be bridged to Chain B
     * @param amount Amount of tokens to lock
     */
    function lock(uint256 amount) external whenNotPaused {
        require(amount > 0, "BridgeLock: amount must be greater than zero");
        
        uint256 nonce = lockNonce++;
        
        vaultToken.safeTransferFrom(msg.sender, address(this), amount);
        
        emit Locked(msg.sender, amount, nonce);
    }

    /**
     * @dev Unlock tokens when bridging back from Chain B
     * @param user Address to receive unlocked tokens
     * @param amount Amount to unlock
     * @param nonce Unique nonce for replay protection
     */
    function unlock(address user, uint256 amount, uint256 nonce) external onlyRelayer {
        require(user != address(0), "BridgeLock: invalid user address");
        require(amount > 0, "BridgeLock: amount must be greater than zero");
        require(!processedUnlockNonces[nonce], "BridgeLock: nonce already processed");
        
        processedUnlockNonces[nonce] = true;
        
        vaultToken.safeTransfer(user, amount);
        
        emit Unlocked(user, amount, nonce);
    }

    /**
     * @dev Update the relayer address
     * @param _relayer New relayer address
     */
    function setRelayer(address _relayer) external onlyOwner {
        require(_relayer != address(0), "BridgeLock: invalid relayer");
        address oldRelayer = relayer;
        relayer = _relayer;
        emit RelayerUpdated(oldRelayer, _relayer);
    }

    /**
     * @dev Set the Governance Emergency contract address
     * @param _governanceEmergency GovernanceEmergency contract address
     */
    function setGovernanceEmergency(address _governanceEmergency) external onlyOwner {
        require(_governanceEmergency != address(0), "BridgeLock: invalid governance emergency");
        governanceEmergency = _governanceEmergency;
    }

    /**
     * @dev Pause the bridge (emergency function)
     * Can be called by owner or governance emergency contract
     */
    function pause() external {
        require(
            msg.sender == owner() || msg.sender == governanceEmergency,
            "BridgeLock: caller is not authorized to pause"
        );
        _pause();
    }

    /**
     * @dev Unpause the bridge
     */
    function unpause() external onlyOwner {
        _unpause();
    }

    /**
     * @dev Get the locked balance
     */
    function getLockedBalance() external view returns (uint256) {
        return vaultToken.balanceOf(address(this));
    }
}

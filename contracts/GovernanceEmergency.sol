// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title GovernanceEmergency
 * @dev Contract for executing emergency governance actions on Chain A
 * Triggered by cross-chain governance votes from Chain B
 */
contract GovernanceEmergency is Ownable {
    address public relayer;
    address public bridgeLock;
    
    // Mapping to track processed proposal nonces (replay protection)
    mapping(uint256 => bool) public processedProposals;

    event EmergencyActionExecuted(uint256 indexed proposalId, bytes data);
    event RelayerUpdated(address indexed oldRelayer, address indexed newRelayer);
    event BridgeLockUpdated(address indexed oldBridgeLock, address indexed newBridgeLock);

    modifier onlyRelayer() {
        require(msg.sender == relayer, "GovernanceEmergency: caller is not the relayer");
        _;
    }

    constructor(address _relayer) Ownable(msg.sender) {
        require(_relayer != address(0), "GovernanceEmergency: invalid relayer");
        relayer = _relayer;
    }

    /**
     * @dev Set the BridgeLock contract address
     * @param _bridgeLock BridgeLock contract address
     */
    function setBridgeLock(address _bridgeLock) external onlyOwner {
        require(_bridgeLock != address(0), "GovernanceEmergency: invalid bridge lock");
        address oldBridgeLock = bridgeLock;
        bridgeLock = _bridgeLock;
        emit BridgeLockUpdated(oldBridgeLock, _bridgeLock);
    }

    /**
     * @dev Execute emergency action (pause bridge)
     * Called by relayer when governance proposal passes on Chain B
     * @param proposalId Unique proposal ID for replay protection
     * @param data Encoded function call data
     */
    function executeEmergencyAction(uint256 proposalId, bytes calldata data) external onlyRelayer {
        require(bridgeLock != address(0), "GovernanceEmergency: bridge lock not set");
        require(!processedProposals[proposalId], "GovernanceEmergency: proposal already processed");
        
        processedProposals[proposalId] = true;
        
        // Execute the emergency action on the bridge
        (bool success, ) = bridgeLock.call(data);
        require(success, "GovernanceEmergency: emergency action failed");
        
        emit EmergencyActionExecuted(proposalId, data);
    }

    /**
     * @dev Pause the bridge (convenience function)
     * @param proposalId Unique proposal ID
     */
    function pauseBridge(uint256 proposalId) external onlyRelayer {
        require(bridgeLock != address(0), "GovernanceEmergency: bridge lock not set");
        require(!processedProposals[proposalId], "GovernanceEmergency: proposal already processed");
        
        processedProposals[proposalId] = true;
        
        // Call pause on BridgeLock
        (bool success, ) = bridgeLock.call(abi.encodeWithSignature("pause()"));
        require(success, "GovernanceEmergency: pause failed");
        
        emit EmergencyActionExecuted(proposalId, abi.encodeWithSignature("pause()"));
    }

    /**
     * @dev Update the relayer address
     * @param _relayer New relayer address
     */
    function setRelayer(address _relayer) external onlyOwner {
        require(_relayer != address(0), "GovernanceEmergency: invalid relayer");
        address oldRelayer = relayer;
        relayer = _relayer;
        emit RelayerUpdated(oldRelayer, _relayer);
    }
}

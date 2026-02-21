// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "./WrappedVaultToken.sol";

/**
 * @title GovernanceVoting
 * @dev Simple governance contract for WrappedVaultToken holders
 * Allows voting on proposals and emits events for cross-chain execution
 */
contract GovernanceVoting is Ownable {
    WrappedVaultToken public immutable token;
    
    uint256 public proposalCount;
    uint256 public votingPeriod = 10; // blocks
    uint256 public quorum = 100 * 10**18; // 100 tokens minimum
    
    struct Proposal {
        uint256 id;
        string description;
        bytes data; // Encoded function call for emergency action
        uint256 forVotes;
        uint256 againstVotes;
        uint256 startBlock;
        uint256 endBlock;
        bool executed;
        mapping(address => bool) hasVoted;
    }
    
    mapping(uint256 => Proposal) public proposals;

    event ProposalCreated(
        uint256 indexed proposalId,
        string description,
        uint256 startBlock,
        uint256 endBlock
    );
    event VoteCast(
        address indexed voter,
        uint256 indexed proposalId,
        bool support,
        uint256 votes
    );
    event ProposalPassed(uint256 indexed proposalId, bytes data);
    event ProposalFailed(uint256 indexed proposalId);

    constructor(address _token) Ownable(msg.sender) {
        require(_token != address(0), "GovernanceVoting: invalid token");
        token = WrappedVaultToken(_token);
    }

    /**
     * @dev Create a new proposal
     * @param description Description of the proposal
     * @param data Encoded function call to execute if passed
     */
    function propose(string calldata description, bytes calldata data) external returns (uint256) {
        require(token.balanceOf(msg.sender) > 0, "GovernanceVoting: proposer must hold tokens");
        
        uint256 proposalId = proposalCount++;
        Proposal storage newProposal = proposals[proposalId];
        
        newProposal.id = proposalId;
        newProposal.description = description;
        newProposal.data = data;
        newProposal.startBlock = block.number;
        newProposal.endBlock = block.number + votingPeriod;
        newProposal.executed = false;
        
        emit ProposalCreated(proposalId, description, newProposal.startBlock, newProposal.endBlock);
        
        return proposalId;
    }

    /**
     * @dev Vote on a proposal
     * @param proposalId ID of the proposal
     * @param support True to vote for, false to vote against
     */
    function vote(uint256 proposalId, bool support) external {
        require(proposalId < proposalCount, "GovernanceVoting: proposal does not exist");
        Proposal storage proposal = proposals[proposalId];
        
        require(block.number >= proposal.startBlock, "GovernanceVoting: voting not started");
        require(block.number <= proposal.endBlock, "GovernanceVoting: voting ended");
        require(!proposal.hasVoted[msg.sender], "GovernanceVoting: already voted");
        
        uint256 votes = token.balanceOf(msg.sender);
        require(votes > 0, "GovernanceVoting: no voting power");
        
        proposal.hasVoted[msg.sender] = true;
        
        if (support) {
            proposal.forVotes += votes;
        } else {
            proposal.againstVotes += votes;
        }
        
        emit VoteCast(msg.sender, proposalId, support, votes);
    }

    /**
     * @dev Execute a proposal if it passed
     * @param proposalId ID of the proposal
     */
    function execute(uint256 proposalId) external {
        require(proposalId < proposalCount, "GovernanceVoting: proposal does not exist");
        Proposal storage proposal = proposals[proposalId];
        
        require(block.number > proposal.endBlock, "GovernanceVoting: voting not ended");
        require(!proposal.executed, "GovernanceVoting: already executed");
        
        proposal.executed = true;
        
        // Check if proposal passed
        if (proposal.forVotes > proposal.againstVotes && proposal.forVotes >= quorum) {
            emit ProposalPassed(proposalId, proposal.data);
        } else {
            emit ProposalFailed(proposalId);
        }
    }

    /**
     * @dev Get proposal details
     * @param proposalId ID of the proposal
     */
    function getProposal(uint256 proposalId) external view returns (
        uint256 id,
        string memory description,
        bytes memory data,
        uint256 forVotes,
        uint256 againstVotes,
        uint256 startBlock,
        uint256 endBlock,
        bool executed
    ) {
        require(proposalId < proposalCount, "GovernanceVoting: proposal does not exist");
        Proposal storage proposal = proposals[proposalId];
        
        return (
            proposal.id,
            proposal.description,
            proposal.data,
            proposal.forVotes,
            proposal.againstVotes,
            proposal.startBlock,
            proposal.endBlock,
            proposal.executed
        );
    }

    /**
     * @dev Check if an address has voted on a proposal
     * @param proposalId ID of the proposal
     * @param voter Address to check
     */
    function hasVoted(uint256 proposalId, address voter) external view returns (bool) {
        require(proposalId < proposalCount, "GovernanceVoting: proposal does not exist");
        return proposals[proposalId].hasVoted[voter];
    }

    /**
     * @dev Set voting period (in blocks)
     * @param _votingPeriod New voting period
     */
    function setVotingPeriod(uint256 _votingPeriod) external onlyOwner {
        votingPeriod = _votingPeriod;
    }

    /**
     * @dev Set quorum requirement
     * @param _quorum New quorum
     */
    function setQuorum(uint256 _quorum) external onlyOwner {
        quorum = _quorum;
    }
}

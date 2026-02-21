# Omnichain Bridge Architecture and Security Analysis

## 1) Overall Architecture and Rationale

This bridge uses a **two-chain split architecture** with a **centralized Node.js relayer**:

- **Chain A (Settlement / Canonical Asset Layer)**: Holds the original asset (`VaultToken`) and custody logic (`BridgeLock`).
- **Chain B (Execution / Wrapped Asset + Governance Layer)**: Hosts wrapped representation (`WrappedVaultToken`), bridge execution (`BridgeMint`), and voting (`GovernanceVoting`).
- **Relayer (Off-chain coordinator)**: Watches events on both chains, waits confirmations, and executes destination-chain transactions.

### Why this structure was chosen

- Keeps custody and wrapped supply logic separated and easier to reason about.
- Reduces on-chain complexity by moving orchestration/retry logic off-chain.
- Enables cross-chain governance without embedding complex message verification inside contracts.
- Makes local testing and operational debugging straightforward (clear event-driven boundaries).

## Line Diagrams

### System Topology (high level)

User <-> Chain A (`VaultToken`, `BridgeLock`, `GovernanceEmergency`) <-> Relayer <-> Chain B (`WrappedVaultToken`, `BridgeMint`, `GovernanceVoting`)

### Lock to Mint Flow (Chain A -> Chain B)

User
      -> `VaultToken.approve(BridgeLock, amount)`
      -> `BridgeLock.lock(amount)`
      -> emits `Locked(user, amount, nonce)`
      -> Relayer waits confirmations
      -> Relayer calls `BridgeMint.mintWrapped(user, amount, nonce)`
      -> `WrappedVaultToken` minted to user on Chain B

### Burn to Unlock Flow (Chain B -> Chain A)

User
      -> `BridgeMint.burn(amount)`
      -> emits `Burned(user, amount, nonce)`
      -> Relayer waits confirmations
      -> Relayer calls `BridgeLock.unlock(user, amount, nonce)`
      -> `VaultToken` unlocked to user on Chain A

### Governance Emergency Flow (Chain B -> Chain A)

Governance user
      -> `GovernanceVoting.propose(...)`
      -> token holders vote
      -> `GovernanceVoting.execute(proposalId)`
      -> emits `ProposalPassed(proposalId, data)`
      -> Relayer waits confirmations
      -> Relayer calls `GovernanceEmergency.pauseBridge(proposalId)`
      -> `GovernanceEmergency` calls `BridgeLock.pause()`

## 2) Contract Responsibilities and Relayer Coordination

### Chain A Contracts

#### `VaultToken`
- Canonical ERC20 asset on Chain A.
- Source token users lock before receiving wrapped assets on Chain B.

#### `BridgeLock`
- Accepts `lock(amount)` from users (custodies canonical tokens).
- Emits `Locked(user, amount, nonce)` for relay to Chain B.
- Allows relayer-only `unlock(user, amount, nonce)` when users burn wrapped tokens on Chain B.
- Tracks `processedUnlockNonces` to prevent replayed unlocks.
- Supports pause/unpause controls.

#### `GovernanceEmergency`
- Receives relayer-triggered emergency actions from Chain B governance outcomes.
- `pauseBridge(proposalId)` calls pause on `BridgeLock`.
- Tracks `processedProposals` to prevent replay of governance execution.

### Chain B Contracts

#### `WrappedVaultToken`
- ERC20 wrapped representation of locked Chain A assets.
- Only `BridgeMint` can mint or burn.

#### `BridgeMint`
- Relayer-only `mintWrapped(user, amount, nonce)` after Chain A lock events.
- User-callable `burn(amount)` to return to Chain A.
- Emits `Burned(user, amount, nonce)` for relay to Chain A.
- Tracks `processedMintNonces` to prevent replayed mints.

#### `GovernanceVoting`
- Token-weighted proposal and voting system.
- Emits `ProposalPassed(proposalId, data)` when quorum/majority conditions are met and executed.
- Relayer picks up this event and triggers `GovernanceEmergency` on Chain A.

### Relayer Coordination Flow

1. Poll Chain A for `Locked` events and Chain B for `Burned` + `ProposalPassed` events.
2. Queue events in memory with a `confirmedAt = eventBlock + CONFIRMATION_DEPTH` threshold.
3. Once confirmed:
      - `Locked` -> call `BridgeMint.mintWrapped(...)` on Chain B.
      - `Burned` -> call `BridgeLock.unlock(...)` on Chain A.
      - `ProposalPassed` -> call `GovernanceEmergency.pauseBridge(...)` on Chain A.
4. Mark processed keys in persistent storage (`mint_nonce`, `unlock_nonce`, `proposal_id`).

## 3) Trust Model of the Centralized Relayer

This design uses a **trusted single relayer key/process**.

### What must be trusted

- The relayer submits only valid cross-chain actions.
- The relayer does not censor or indefinitely delay legitimate events.
- The relayer key remains uncompromised.
- Relayer infrastructure (host, RPC endpoints, config files) remains intact.

### Primary limitations and single points of failure

- **Liveness SPOF**: if relayer is down, bridging and governance relay stop.
- **Key SPOF**: compromised relayer key can submit unauthorized relayer-only calls.
- **Operational SPOF**: bad deployment config or RPC outage can halt/impact execution.
- **Trust asymmetry**: users cannot independently verify and execute messages trustlessly.

## 4) Risks of a Single Centralized Relayer and Who Trusts It

### Risks

- Event censorship/delay (user withdrawals or emergency actions delayed).
- Missed events under prolonged downtime.
- Incorrect event interpretation due to software bugs.
- Privileged key misuse if key material is leaked.

### Parties who need to trust it

- **Bridge users**: trust timely and correct lock/mint and burn/unlock processing.
- **Governance participants**: trust that passed proposals are relayed and executed correctly.
- **Protocol operators/owner**: trust relayer integrity and operational quality.

## 5) Security Mechanisms Implemented and Why Each Is Necessary

### A) Nonce-based Replay Protection

- `BridgeMint.processedMintNonces`
- `BridgeLock.processedUnlockNonces`
- `GovernanceEmergency.processedProposals`

**Why necessary:** prevents duplicated cross-chain message execution.

### B) Access Control

- `onlyRelayer` on mint/unlock/emergency execution paths.
- `onlyBridgeMint` on wrapped token mint/burn.
- `onlyOwner` on privileged configuration updates.

**Why necessary:** restricts critical state transitions to authorized actors/contracts.

### C) Pausable Control Path

- `BridgeLock.pause()` callable by owner or emergency governance contract.

**Why necessary:** emergency circuit breaker to stop new lock-side inflows during incidents.

### D) Confirmation Delays

- Relayer waits `CONFIRMATION_DEPTH` blocks before processing events.

**Why necessary:** reduces risk of acting on non-finalized blocks or short reorgs.

### E) Idempotency Double-checks

- Before execution, relayer checks on-chain `processed*` mappings.

**Why necessary:** protects against local state corruption and duplicate local processing.

### F) Persistent State

- JSON/SQLite storage of processed IDs and last processed blocks.

**Why necessary:** enables crash recovery and deterministic resume behavior.

## 6) Threats Mitigated by Each Mechanism

- **Replay attacks** -> mitigated by processed nonce/proposal mappings.
- **Unauthorized mint/unlock** -> mitigated by relayer/contract access controls.
- **Wrapped supply inflation by external caller** -> mitigated by `onlyBridgeMint`.
- **Exploit amplification during incident** -> mitigated by pause path.
- **Reorg-driven false relay** -> mitigated by block confirmation depth.
- **Duplicate execution after restart** -> mitigated by on-chain processed checks + persistent storage.

## 7) Failure Handling: RPC Downtime and Out-of-Order Processing

### RPC downtime behavior

- Startup: providers initialize with retry loop (up to configured attempts).
- Runtime: polling loops catch RPC errors, log them, backoff, and continue.
- Result: temporary outages degrade liveness but generally do not corrupt bridge state.

### Out-of-order / duplicate observation handling

- Event processing is keyed by nonce/proposal ID, not by arrival order alone.
- On-chain `processed*` checks enforce idempotency even if local ordering is imperfect.
- Relayer stores last scanned blocks to continue from previous checkpoints.

### Recovery process

1. Relayer restarts and loads persisted processed set + last processed blocks.
2. It resumes polling from checkpoint windows.
3. Missed events are rediscovered by historical queries.
4. Already-processed events are skipped (local + on-chain checks).
5. Unprocessed events execute and are persisted.

This recovery behavior is validated in recovery tests that simulate relayer crash and later catch-up.

## 8) Retry Logic and State Management Under Adverse Conditions

### Implemented retry/state behavior

- Provider connection retry during initialization.
- Continuous polling loops with delay/backoff on errors.
- Durable state writes for processed IDs and chain checkpoints.

### Important current limitation

- Event handling errors are logged, but pending items are removed from in-memory queues after attempted processing. Under some failure modes, this can cause delayed reprocessing until a later rescan/restart.

### Practical implication

- The design is robust against crash/restart scenarios, but not yet a fully durable job-queue model for guaranteed immediate retries of failed executions.

## 9) Three Most Critical Production Improvements

### 1. Decentralize message attestation/execution

- Replace single relayer trust with a validator set and threshold signatures (or light-client based verification).
- Removes key single-point trust and censorship risk.

### 2. Build a durable execution pipeline

- Persist pending jobs with explicit states (`detected -> confirmed -> submitted -> mined -> finalized`).
- Add bounded retries, exponential backoff, dead-letter queue, and replay tooling.
- Improves reliability during RPC instability and transaction failures.

### 3. Production-grade security + observability

- Move relayer keys to HSM/KMS; rotate and scope credentials.
- Add on-chain rate limits / circuit breakers / stricter governance timelocks.
- Add monitoring/alerting for lag, queue depth, failed txs, and invariant drift.
- Perform external audit + invariant/fuzz testing prior to mainnet exposure.

## 10) Summary

The current bridge is a clean, testable event-driven architecture with strong basic protections (replay defense, access control, pause, confirmations, persistence). Its biggest tradeoff is centralized relayer trust and liveness dependence. For production readiness, decentralizing validation, hardening execution durability, and adding operational security/monitoring are the highest-impact upgrades.

# Omnichain Bridge: Architecture, Trust, Security, and Production Readiness

## 1) Overall Architecture and Why This Structure

The bridge is designed as a two-chain system with an off-chain relayer:

- **Chain A (settlement/canonical asset layer):** `VaultToken`, `BridgeLock`, `GovernanceEmergency`
- **Chain B (execution/wrapped asset + governance layer):** `WrappedVaultToken`, `BridgeMint`, `GovernanceVoting`
- **Relayer (Node.js):** watches events on both chains, waits for confirmations, and executes destination-chain transactions.

### Why this structure was chosen

1. **Separation of concerns:** Canonical asset custody remains on Chain A, while wrapped asset liquidity and governance run on Chain B.
2. **Simplicity and auditability:** Smart contracts stay focused on core state transitions; orchestration complexity is off-chain.
3. **Practical reliability:** The relayer can implement retries, persistence, and recovery logic more flexibly than on-chain message verification.
4. **Governance interoperability:** Governance decisions on Chain B can trigger emergency controls on Chain A through a well-defined relay path.

---

## 2) Contract Responsibilities and Relayer Coordination

### Chain A contracts

- **`VaultToken`**
  - Canonical ERC20 token.
  - Asset users lock before minting wrapped representation on Chain B.

- **`BridgeLock`**
  - `lock(amount)`: moves user tokens into custody and emits `Locked(user, amount, nonce)`.
  - `unlock(user, amount, nonce)`: relayer-only release path for return flow from Chain B.
  - Tracks `processedUnlockNonces` for replay protection.
  - Pause/unpause controls for emergencies.

- **`GovernanceEmergency`**
  - Relayer-only execution endpoint for emergency governance actions.
  - `pauseBridge(proposalId)` forwards pause to `BridgeLock`.
  - Tracks `processedProposals` to prevent replayed governance execution.

### Chain B contracts

- **`WrappedVaultToken`**
  - Wrapped ERC20 representation of locked Chain A funds.
  - Mint/burn restricted to `BridgeMint`.

- **`BridgeMint`**
  - `mintWrapped(user, amount, nonce)`: relayer-only mint after Chain A lock.
  - `burn(amount)`: user burns wrapped tokens for withdrawal back to Chain A.
  - Emits `Burned(user, amount, nonce)`.
  - Tracks `processedMintNonces` for replay protection.

- **`GovernanceVoting`**
  - Token-weighted proposal and voting contract.
  - Emits `ProposalPassed(proposalId, data)` when proposal satisfies quorum + majority after voting period.

### Relayer coordination

1. Polls Chain A for `Locked` events and Chain B for `Burned` + `ProposalPassed` events.
2. Stores events in pending queues with `confirmedAt = eventBlock + CONFIRMATION_DEPTH`.
3. After confirmation threshold:
   - `Locked` → call `BridgeMint.mintWrapped(...)`
   - `Burned` → call `BridgeLock.unlock(...)`
   - `ProposalPassed` → call `GovernanceEmergency.pauseBridge(...)`
4. Persists processed IDs (`mint_nonce`, `unlock_nonce`, `proposal_id`) and last scanned blocks.

---

## 3) Centralized Relayer Trust Model, Limitations, and SPOFs

The relayer is a **trusted centralized operator** for cross-chain message execution.

### What must be trusted

- It executes only valid event-derived actions.
- It does not censor or indefinitely delay processing.
- Its private key is secure.
- Its infrastructure/RPC dependencies remain available and correctly configured.

### Primary limitations and single points of failure

1. **Liveness SPOF:** if relayer process is down, bridge progress stops.
2. **Key SPOF:** relayer key compromise can abuse relayer-only pathways.
3. **Infrastructure SPOF:** RPC downtime or misconfiguration can halt or delay execution.
4. **Trust bottleneck:** users cannot independently force trustless completion of cross-chain steps.

---

## 4) Risks of a Single Centralized Relayer and Trust Assumptions

### Key risks

- Event censorship or selective delays.
- Missed processing windows during outages.
- Faulty event interpretation because of software bugs.
- Privileged-call abuse if key material leaks.

### Who needs to trust it

- **Users** bridging assets (correct and timely mint/unlock flow).
- **Governance participants** (reliable execution of passed emergency proposals).
- **Protocol operators/owners** (secure and robust relayer operations).

---

## 5) Security Mechanisms Implemented and Why They Are Necessary

1. **Nonce replay protection**
   - `processedMintNonces`, `processedUnlockNonces`, `processedProposals`.
   - Needed to ensure each cross-chain action executes at most once.

2. **Access controls**
   - `onlyRelayer` on mint/unlock/governance execution.
   - `onlyBridgeMint` on wrapped token mint/burn.
   - `onlyOwner` on sensitive admin configuration.
   - Needed to block unauthorized state transitions.

3. **Pausable bridge controls**
   - `BridgeLock.pause()` callable by owner or `GovernanceEmergency`.
   - Needed as an emergency circuit breaker to reduce blast radius.

4. **Confirmation delays**
   - Relayer waits `CONFIRMATION_DEPTH` blocks before acting.
   - Needed to lower reorg/finality risk.

5. **Idempotency checks against on-chain state**
   - Relayer queries `processed*` mappings before submitting tx.
   - Needed to avoid duplicate effects if local state is stale/corrupted.

6. **Persistent storage (JSON/SQLite)**
   - Saves processed IDs and last processed blocks.
   - Needed for crash recovery and deterministic resume.

---

## 6) Threats Mitigated by Each Mechanism

- **Replay attacks / duplicate message execution** → nonce tracking mappings.
- **Unauthorized mint/unlock/emergency execution** → strict role-based access checks.
- **Unbounded exploit continuation during incident** → pause mechanism.
- **Acting on non-finalized chain state** → confirmation-depth waiting.
- **Duplicate execution after restart or local DB corruption** → on-chain idempotency checks.
- **State loss after crash** → durable storage + checkpointed last blocks.

---

## 7) Failure Handling: RPC Downtime, Out-of-Order Events, Recovery

### RPC downtime

- Startup includes connection retries.
- Runtime polling loops catch errors, log them, wait/backoff, then continue polling.
- Effect: liveness degrades temporarily, but state integrity is generally preserved.

### Out-of-order or duplicate event observation

- Processing keys are nonce/proposal ID based, so ordering is less critical than uniqueness.
- On-chain processed mappings prevent duplicate side effects.
- Last-processed-block checkpoints allow deterministic rescan windows.

### Recovery process

1. Relayer restarts and loads persisted processed IDs + last block checkpoints.
2. It resumes polling from checkpoint blocks.
3. Missed historical events are rediscovered via `queryFilter` ranges.
4. Already-processed IDs are skipped.
5. Unprocessed events are executed and then persisted.

This behavior is validated by recovery tests that simulate relayer crash and restart.

---

## 8) Relayer Retry Logic and State Management in Adverse Conditions

### Implemented now

- Connection retry loop at startup.
- Continuous polling with error handling and delay/backoff.
- Durable state persistence (`processed*` keys + last processed block per chain).
- Graceful shutdown path that stops loops and closes storage (SQLite mode).

### Current limitation

- Event processing failures are logged, but there is no fully durable pending-job state machine.
- Some transient failures may rely on future rescans/restarts rather than immediate guaranteed re-execution.

### Practical impact

- Strong crash-recovery characteristics.
- Less robust than production-grade queue-based execution under prolonged intermittent failures.

---

## 9) Three Most Critical Production Improvements

1. **Decentralize relaying/verification**
   - Move from single relayer to validator set + threshold signatures, or light-client-based verification.
   - Removes major trust and censorship bottlenecks.

2. **Durable execution pipeline and stronger retry semantics**
   - Persist pending jobs with explicit lifecycle states.
   - Add bounded retries, exponential backoff, dead-letter handling, and replay tooling.
   - Ensures at-least-once processing with operational visibility.

3. **Security hardening + observability + efficiency**
   - Use HSM/KMS for relayer keys, alerting for suspicious behavior, and strict runbooks.
   - Add production monitoring (RPC health, event lag, tx failure rate, invariant drift, queue depth).
   - Optimize gas and calldata usage in contracts/relay payloads while preserving safety checks.

---

## 10) Final Assessment

The current design is a solid, test-driven bridge prototype with strong foundational controls (replay defense, access control, pause path, confirmations, and recovery persistence). Its main tradeoff is centralized trust in relayer liveness and key security. Production deployment should prioritize relayer decentralization, durable execution guarantees, and full operational security/monitoring before handling real value.

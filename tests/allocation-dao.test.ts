import { describe, it, expect, beforeEach } from "vitest";

interface Proposal {
  proposer: string;
  description: string;
  yesVotes: bigint;
  noVotes: bigint;
  startBlock: bigint;
  endBlock: bigint;
  executed: boolean;
  policyId: bigint;
}

interface Vote {
  vote: boolean;
}

interface Policy {
  description: string;
  active: boolean;
}

interface MockContract {
  admin: string;
  paused: boolean;
  totalVotesCast: bigint;
  policyCounter: bigint;
  proposals: Map<string, Proposal>;
  votes: Map<string, Vote>;
  activePolicies: Map<string, Policy>;
  MIN_STAKE_TO_PROPOSE: bigint;
  VOTING_PERIOD: bigint;
  QUORUM_PERCENT: bigint;
  WATER_TOKEN_CONTRACT: string;
  totalStaked: bigint;
  stakedBalances: Map<string, bigint>;
  isAdmin(caller: string): boolean;
  setPaused(caller: string, pause: boolean): { value: boolean } | { error: number };
  createProposal(caller: string, description: string, duration: bigint, blockHeight: bigint): { value: bigint } | { error: number };
  vote(caller: string, proposalId: bigint, voteFor: boolean, blockHeight: bigint): { value: boolean } | { error: number };
  executeProposal(proposalId: bigint, blockHeight: bigint): { value: boolean } | { error: number };
  cancelProposal(caller: string, proposalId: bigint): { value: boolean } | { error: number };
  deactivatePolicy(caller: string, policyId: bigint): { value: boolean } | { error: number };
}

const mockContract: MockContract = {
  admin: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM",
  paused: false,
  totalVotesCast: 0n,
  policyCounter: 0n,
  proposals: new Map(),
  votes: new Map(),
  activePolicies: new Map(),
  MIN_STAKE_TO_PROPOSE: 1000n,
  VOTING_PERIOD: 1440n,
  QUORUM_PERCENT: 50n,
  WATER_TOKEN_CONTRACT: "SP1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM.water-token",
  totalStaked: 10000n,
  stakedBalances: new Map(),
  isAdmin(caller: string) {
    return caller === this.admin;
  },
  setPaused(caller: string, pause: boolean) {
    if (!this.isAdmin(caller)) return { error: 200 };
    this.paused = pause;
    return { value: pause };
  },
  createProposal(caller: string, description: string, duration: bigint, blockHeight: bigint) {
    if (this.paused) return { error: 206 };
    const staked = this.stakedBalances.get(caller) || 0n;
    if (staked < this.MIN_STAKE_TO_PROPOSE) return { error: 201 };
    if (description.length === 0 || description.length > 1000) return { error: 210 };
    if (duration <= 0n || duration > this.VOTING_PERIOD) return { error: 208 };
    const proposalId = this.policyCounter + 1n;
    if (this.proposals.has(proposalId.toString())) return { error: 202 };
    this.proposals.set(proposalId.toString(), {
      proposer: caller,
      description,
      yesVotes: 0n,
      noVotes: 0n,
      startBlock: blockHeight,
      endBlock: blockHeight + duration,
      executed: false,
      policyId: proposalId,
    });
    this.policyCounter = proposalId;
    return { value: proposalId };
  },
  vote(caller: string, proposalId: bigint, voteFor: boolean, blockHeight: bigint) {
    if (this.paused) return { error: 206 };
    const staked = this.stakedBalances.get(caller) || 0n;
    if (staked < 1n) return { error: 201 };
    const proposal = this.proposals.get(proposalId.toString());
    if (!proposal) return { error: 203 };
    if (blockHeight >= proposal.endBlock) return { error: 204 };
    if (this.votes.has(`${proposalId}-${caller}`)) return { error: 209 };
    this.votes.set(`${proposalId}-${caller}`, { vote: voteFor });
    if (voteFor) {
      proposal.yesVotes += staked;
    } else {
      proposal.noVotes += staked;
    }
    this.proposals.set(proposalId.toString(), proposal);
    this.totalVotesCast += staked;
    return { value: true };
  },
  executeProposal(proposalId: bigint, blockHeight: bigint) {
    if (this.paused) return { error: 206 };
    const proposal = this.proposals.get(proposalId.toString());
    if (!proposal) return { error: 203 };
    if (blockHeight < proposal.endBlock) return { error: 204 };
    if (proposal.executed) return { error: 203 };
    const totalVotes = proposal.yesVotes + proposal.noVotes;
    const quorumThreshold = (this.totalStaked * this.QUORUM_PERCENT) / 100n;
    if (totalVotes < quorumThreshold) return { error: 205 };
    if (proposal.yesVotes <= proposal.noVotes) return { error: 205 };
    proposal.executed = true;
    this.proposals.set(proposalId.toString(), proposal);
    this.activePolicies.set(proposalId.toString(), { description: proposal.description, active: true });
    return { value: true };
  },
  cancelProposal(caller: string, proposalId: bigint) {
    if (!this.isAdmin(caller)) return { error: 200 };
    const proposal = this.proposals.get(proposalId.toString());
    if (!proposal || proposal.executed) return { error: 203 };
    this.proposals.delete(proposalId.toString());
    return { value: true };
  },
  deactivatePolicy(caller: string, policyId: bigint) {
    if (!this.isAdmin(caller)) return { error: 200 };
    const policy = this.activePolicies.get(policyId.toString());
    if (!policy) return { error: 203 };
    this.activePolicies.set(policyId.toString(), { ...policy, active: false });
    return { value: true };
  },
};

describe("AllocationDAO Contract", () => {
  beforeEach(() => {
    mockContract.admin = "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM";
    mockContract.paused = false;
    mockContract.totalVotesCast = 0n;
    mockContract.policyCounter = 0n;
    mockContract.proposals = new Map();
    mockContract.votes = new Map();
    mockContract.activePolicies = new Map();
    mockContract.stakedBalances = new Map();
  });

  it("should allow admin to pause/unpause contract", () => {
    const result = mockContract.setPaused(mockContract.admin, true);
    expect(result).toEqual({ value: true });
    expect(mockContract.paused).toBe(true);
    const result2 = mockContract.setPaused(mockContract.admin, false);
    expect(result2).toEqual({ value: false });
    expect(mockContract.paused).toBe(false);
  });

  it("should prevent non-admin from pausing contract", () => {
    const result = mockContract.setPaused("ST2CY5...", true);
    expect(result).toEqual({ error: 200 });
  });

  it("should allow stakeholder to create proposal", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    const result = mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    expect(result).toEqual({ value: 1n });
    const proposal = mockContract.proposals.get("1");
    expect(proposal).toEqual({
      proposer: "ST2CY5...",
      description: "Prioritize agricultural use",
      yesVotes: 0n,
      noVotes: 0n,
      startBlock: 1000n,
      endBlock: 1720n,
      executed: false,
      policyId: 1n,
    });
  });

  it("should prevent proposal creation with insufficient stake", () => {
    mockContract.stakedBalances.set("ST2CY5...", 500n);
    const result = mockContract.createProposal("ST2CY5...", "Invalid proposal", 720n, 1000n);
    expect(result).toEqual({ error: 201 });
  });

  it("should prevent proposal with invalid duration", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    const result = mockContract.createProposal("ST2CY5...", "Invalid duration", 2000n, 1000n);
    expect(result).toEqual({ error: 208 });
  });

  it("should allow voting on active proposal", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    const result = mockContract.vote("ST2CY5...", 1n, true, 1001n);
    expect(result).toEqual({ value: true });
    const proposal = mockContract.proposals.get("1");
    expect(proposal?.yesVotes).toBe(2000n);
    expect(mockContract.votes.get("1-ST2CY5...")).toEqual({ vote: true });
  });

  it("should prevent voting on closed proposal", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    const result = mockContract.vote("ST2CY5...", 1n, true, 2000n);
    expect(result).toEqual({ error: 204 });
  });

  it("should prevent double voting", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    mockContract.vote("ST2CY5...", 1n, true, 1001n);
    const result = mockContract.vote("ST2CY5...", 1n, false, 1001n);
    expect(result).toEqual({ error: 209 });
  });

  it("should execute proposal meeting quorum and majority", () => {
    mockContract.stakedBalances.set("ST2CY5...", 6000n);
    mockContract.stakedBalances.set("ST3NB...", 4000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    mockContract.vote("ST2CY5...", 1n, true, 1001n);
    mockContract.vote("ST3NB...", 1n, true, 1001n);
    const result = mockContract.executeProposal(1n, 1721n);
    expect(result).toEqual({ value: true });
    const proposal = mockContract.proposals.get("1");
    expect(proposal?.executed).toBe(true);
    const policy = mockContract.activePolicies.get("1");
    expect(policy).toEqual({ description: "Prioritize agricultural use", active: true });
  });

  it("should prevent execution if quorum not met", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    mockContract.vote("ST2CY5...", 1n, true, 1001n);
    const result = mockContract.executeProposal(1n, 1721n);
    expect(result).toEqual({ error: 205 });
  });

  it("should allow admin to cancel proposal", () => {
    mockContract.stakedBalances.set("ST2CY5...", 2000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    const result = mockContract.cancelProposal(mockContract.admin, 1n);
    expect(result).toEqual({ value: true });
    expect(mockContract.proposals.has("1")).toBe(false);
  });

  it("should allow admin to deactivate policy", () => {
    mockContract.stakedBalances.set("ST2CY5...", 6000n);
    mockContract.stakedBalances.set("ST3NB...", 4000n);
    mockContract.createProposal("ST2CY5...", "Prioritize agricultural use", 720n, 1000n);
    mockContract.vote("ST2CY5...", 1n, true, 1001n);
    mockContract.vote("ST3NB...", 1n, true, 1001n);
    mockContract.executeProposal(1n, 1721n);
    const result = mockContract.deactivatePolicy(mockContract.admin, 1n);
    expect(result).toEqual({ value: true });
    const policy = mockContract.activePolicies.get("1");
    expect(policy?.active).toBe(false);
  });
});
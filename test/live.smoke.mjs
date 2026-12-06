// Live end-to-end smoke test verifying real Base Mainnet RPC + Coinbase Tokenized Stocks API + DexScreener Base pools.
import assert from 'node:assert/strict';
import { BaseDataService, inspectWalletB20Positions } from '../src/base-data.mjs';
import { buildMarketSnapshot } from '../src/basis-engine.mjs';
import { planAgentRebalance } from '../src/agent-engine.mjs';
import { CONFIG } from '../src/config.mjs';

const service = new BaseDataService();
const bundle = await service.fetchLiveBundle({ force: true });
const snap = buildMarketSnapshot(bundle);

assert.ok(snap.blockNumber > 1_000_000, `Expected live Base blockNumber, got ${snap.blockNumber}`);
assert.ok(snap.summary.totalPositiveSupplyStocks >= 100, `Expected >=100 active Base stocks, got ${snap.summary.totalPositiveSupplyStocks}`);
assert.ok(snap.summary.chainlinkNavFeedsCount >= 10, `Expected >=10 Chainlink NAV feeds, got ${snap.summary.chainlinkNavFeedsCount}`);
assert.ok(snap.summary.activeDexPoolsCount >= 5, `Expected >=5 active DEX pools, got ${snap.summary.activeDexPoolsCount}`);

const plan = planAgentRebalance(snap, { strategyId: 'weekend-basis-arb', treasuryUsd: 10_000 });
assert.equal(plan.ok, true);
assert.ok(plan.allocations.length >= 1, 'Expected at least 1 allocation in live weekend-basis-arb plan');
assert.ok(plan.unsignedTxs.every((tx) => tx.erc8021.verified && tx.erc8021.builderCode === CONFIG.builderCode));

// Verify live on-chain balanceOfUI() call against Aerodrome NVDAc pool
const walletReport = await inspectWalletB20Positions(
  CONFIG.sampleWallets[0].address,
  snap.navFeedAssets,
  CONFIG.rpcUrl
);
assert.ok(walletReport.blockNumber > 1_000_000);

console.log('LIVE SMOKE TEST PASS:', JSON.stringify({
  blockNumber: snap.blockNumber,
  activeStocks: snap.summary.totalPositiveSupplyStocks,
  navFeeds: snap.summary.chainlinkNavFeedsCount,
  multipliersNonUnit: snap.summary.nonUnitMultiplierCount,
  topBasis: `${snap.summary.topBasisSymbol} ${snap.summary.topBasisBps} bps`,
  totalDexVolume24hUsd: snap.summary.totalDexVolume24hUsd,
  planAllocations: plan.allocations.map((a) => `${a.symbol}:${a.targetWeightPct}%`),
  planBlocked: plan.blocked.map((b) => b.symbol),
  erc8021VerifiedTxs: plan.unsignedTxs.length,
  samplePoolPositions: walletReport.nonZeroPositions,
}, null, 2));

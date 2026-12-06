#!/usr/bin/env node
import { AGENT_STRATEGIES, planAgentRebalance } from './agent-engine.mjs';
import { BaseDataService, inspectWalletB20Positions } from './base-data.mjs';
import { buildMarketSnapshot } from './basis-engine.mjs';
import { CONFIG } from './config.mjs';
import { appendErc8021Suffix, decodeErc8021Suffix, encodeErc8021Suffix } from './crypto-abi.mjs';

function parseFlags(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { cmd: pos[0] || 'help', args: pos.slice(1), flags };
}

async function main() {
  const { cmd, args, flags } = parseFlags(process.argv.slice(2));
  const dataService = new BaseDataService();

  if (cmd === 'scan') {
    const bundle = await dataService.fetchLiveBundle({ force: true });
    const snap = buildMarketSnapshot(bundle, { referenceTradeUsd: Number(flags.usd || 1000) });
    if (flags.json) {
      console.log(JSON.stringify({ summary: snap.summary, blockNumber: snap.blockNumber, navFeedAssets: snap.navFeedAssets }, null, 2));
      return;
    }
    console.log(`\nBaseStock Pilot — Live Base Mainnet Snapshot (Block #${snap.blockNumber}, Builder Code: ${CONFIG.builderCode})`);
    console.log(
      `Active Stocks: ${snap.summary.totalPositiveSupplyStocks} | Chainlink NAV Feeds: ${snap.summary.chainlinkNavFeedsCount} | Multipliers != 1: ${snap.summary.nonUnitMultiplierCount} | 24h DEX Vol: $${snap.summary.totalDexVolume24hUsd.toLocaleString()}\n`
    );
    console.table(
      snap.navFeedAssets.map((r) => ({
        Symbol: r.symbol,
        'NAV ($)': r.navPriceUsd != null ? r.navPriceUsd.toFixed(2) : '-',
        'DEX ($)': r.dexPriceUsd != null ? r.dexPriceUsd.toFixed(2) : '-',
        'Basis (bps)': r.basisBps != null ? `${r.basisBps >= 0 ? '+' : ''}${r.basisBps}` : '-',
        'Mult (B20)': r.multiplier,
        'DEX Liq ($)': Math.round(r.liquidityUsd).toLocaleString(),
        '24h Vol ($)': Math.round(r.volume24hUsd).toLocaleString(),
        Signal: r.signal,
      }))
    );
    return;
  }

  if (cmd === 'plan') {
    const strategyId = flags.strategy || 'weekend-basis-arb';
    const treasuryUsd = Number(flags.usd || 10000);
    const bundle = await dataService.fetchLiveBundle({ force: true });
    const snap = buildMarketSnapshot(bundle, { referenceTradeUsd: treasuryUsd / 4 });
    const plan = planAgentRebalance(snap, {
      strategyId,
      treasuryUsd,
      maxBuyBasisBps: flags['max-basis'] ? Number(flags['max-basis']) : undefined,
      minLiquidityUsd: flags['min-liq'] ? Number(flags['min-liq']) : undefined,
      builderCode: flags.code || CONFIG.builderCode,
    });
    if (flags.json) {
      console.log(JSON.stringify(plan, null, 2));
      return;
    }
    console.log(`\nAgent Plan ${plan.planId} | Strategy: ${plan.strategy.name} | Audit SHA-256: ${plan.auditSha256.slice(0, 16)}...`);
    for (const line of plan.trace) console.log(' ', line);
    console.table(
      plan.allocations.map((a) => ({
        Symbol: a.symbol,
        'Weight %': a.targetWeightPct,
        'Target ($)': a.targetUsd,
        'DEX ($)': a.dexPriceUsd,
        'Basis (bps)': a.basisBps ?? '-',
        'Raw B20': a.estRawTokens,
        'UI Shares': a.estShareEquivalentsUI,
        Venue: a.dexId,
      }))
    );
    if (plan.blocked.length) {
      console.log('Safety-Gated / Excluded:');
      for (const b of plan.blocked) console.log(`  - ${b.symbol}: ${b.reason}`);
    }
    return;
  }

  if (cmd === 'wallet') {
    const address = args[0] || CONFIG.sampleWallets[0].address;
    const bundle = await dataService.fetchLiveBundle({ force: true });
    const snap = buildMarketSnapshot(bundle);
    const prioritized = [...snap.navFeedAssets, ...snap.multiplierAssets, ...snap.liquidDexAssets];
    const dedup = [];
    const seen = new Set();
    for (const x of prioritized) {
      const k = x.contractAddress.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        dedup.push(x);
      }
    }
    const report = await inspectWalletB20Positions(address, dedup);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (cmd === 'erc8021') {
    const val = args[0] || CONFIG.builderCode;
    if (val.startsWith('0x')) {
      console.log(JSON.stringify(decodeErc8021Suffix(val), null, 2));
    } else {
      const suffix = encodeErc8021Suffix([val]);
      const sample = appendErc8021Suffix('0x095ea7b3', [val]);
      console.log(JSON.stringify({ code: val, suffixHex: suffix, sampleCalldata: sample, decoded: decodeErc8021Suffix(sample) }, null, 2));
    }
    return;
  }

  console.log(`BaseStock Pilot CLI v${CONFIG.version} (Base Mainnet Chain ID ${CONFIG.chainId}, Builder Code: ${CONFIG.builderCode})

Usage:
  node src/cli.mjs scan [--usd 1000] [--json]
  node src/cli.mjs plan [--strategy <${Object.keys(AGENT_STRATEGIES).join('|')}>] [--usd 10000] [--max-basis 120] [--json]
  node src/cli.mjs wallet <0xBaseAddress>
  node src/cli.mjs erc8021 <builderCode | 0xCalldataWithSuffix>
`);
}

main().catch((err) => {
  console.error('ERROR:', err?.message || err);
  process.exit(1);
});

import crypto from 'node:crypto';
import { CONFIG } from './config.mjs';
import {
  appendErc8021Suffix,
  decodeErc8021Suffix,
  encodeApprove,
  encodeExactInputSingle,
  isValidAddress,
  toBaseUnits,
} from './crypto-abi.mjs';

export const AGENT_STRATEGIES = Object.freeze({
  'weekend-basis-arb': {
    id: 'weekend-basis-arb',
    name: '24/7 Weekend Basis Mean-Reversion',
    track: 'Agentic Stock Finance',
    description:
      'Tilts treasury USDC into deep-liquidity Base tokenized stocks trading at a discount or tight parity to Base Mainnet Chainlink NAV while automatically gating out overextended weekend premiums.',
    defaultMaxBuyBasisBps: 120,
    defaultMinLiquidityUsd: 25_000,
    defaultMaxSlippageBps: 100,
  },
  'frontier-preipo-ai': {
    id: 'frontier-preipo-ai',
    name: 'Pre-IPO & AI Frontier Treasury',
    track: 'Agentic Stock Finance',
    description:
      'Autonomous research-weighted allocation across tokenized Anthropic (ANTc), SpaceX (SPCXc), Circle (CRCLc), NVIDIA (NVDAc), Alphabet (GOOGLc), and Microsoft (MSFTc) with basis-aware entry sizing.',
    weights: {
      NVDAc: 0.25,
      SPCXc: 0.20,
      ANTc: 0.20,
      GOOGLc: 0.15,
      MSFTc: 0.10,
      CRCLc: 0.10,
    },
    defaultMaxBuyBasisBps: 300,
    defaultMinLiquidityUsd: 8_000,
    defaultMaxSlippageBps: 150,
  },
  'dividend-b20-compounder': {
    id: 'dividend-b20-compounder',
    name: 'ERC-8056 Dividend & Split Compounder',
    track: 'Programmable Stock Markets',
    description:
      'Targets Base B20 equities with verified on-chain uiMultiplier() > 1 (reinvested dividends and corporate actions) and tracks exact redeemable share-equivalent growth via balanceOfUI().',
    defaultMaxBuyBasisBps: 150,
    defaultMinLiquidityUsd: 100_000,
    defaultMaxSlippageBps: 100,
  },
  'custom-basket': {
    id: 'custom-basket',
    name: 'Custom Programmable Stock Basket',
    track: 'Programmable Stock Markets',
    description:
      'Build your own equal-weight or custom-weight Base tokenized-stock index with automated Chainlink NAV safety guards and ERC-8021 attributed execution calldata.',
    defaultMaxBuyBasisBps: 250,
    defaultMinLiquidityUsd: 10_000,
    defaultMaxSlippageBps: 150,
  },
});

function selectCandidates(snapshot, strategyId, customWeights, guards) {
  const bySymbol = new Map(snapshot.universe.map((r) => [r.symbol.toUpperCase(), r]));
  const trace = [];
  const blocked = [];
  let rawTargets = [];

  if (strategyId === 'custom-basket' && customWeights && Object.keys(customWeights).length > 0) {
    for (const [sym, w] of Object.entries(customWeights)) {
      const weight = Number(w);
      if (!Number.isFinite(weight) || weight <= 0) continue;
      const asset = bySymbol.get(sym.toUpperCase());
      if (!asset) {
        blocked.push({ symbol: sym, reason: 'Symbol not found in live Base tokenized stocks universe' });
        continue;
      }
      rawTargets.push({ asset, rawWeight: weight });
    }
    trace.push(`Loaded ${rawTargets.length} custom basket targets from user/agent specification.`);
  } else if (strategyId === 'frontier-preipo-ai') {
    const preset = AGENT_STRATEGIES['frontier-preipo-ai'].weights;
    for (const [sym, w] of Object.entries(preset)) {
      const asset = bySymbol.get(sym.toUpperCase());
      if (asset) rawTargets.push({ asset, rawWeight: w });
    }
    trace.push(`Selected Pre-IPO & AI Frontier preset (${rawTargets.map((x) => x.asset.symbol).join(', ')}).`);
  } else if (strategyId === 'dividend-b20-compounder') {
    const eligible = snapshot.multiplierAssets.filter((a) => a.dexPriceUsd && a.liquidityUsd >= guards.minLiquidityUsd);
    for (const asset of eligible.slice(0, 6)) {
      // Weight by liquidity log-scale so mega-liquid dividend compounders anchor the basket
      rawTargets.push({ asset, rawWeight: Math.log10(Math.max(asset.liquidityUsd, 10)) });
    }
    trace.push(`Scanned ${snapshot.multiplierAssets.length} live ERC-8056 multiplier>1 equities; ${rawTargets.length} pass liquidity floor.`);
  } else {
    // Default: weekend-basis-arb
    const candidates = snapshot.navFeedAssets.filter((a) => a.dexPriceUsd !== null && a.basisBps !== null);
    for (const asset of candidates) {
      if (asset.basisBps <= guards.maxBuyBasisBps) {
        // Favor discounts (negative basisBps) and deep liquidity
        const discountBoost = Math.max(0.25, 1 + (-asset.basisBps / 150));
        const liqFactor = Math.log10(Math.max(asset.liquidityUsd, 1000));
        rawTargets.push({ asset, rawWeight: discountBoost * liqFactor });
      } else {
        blocked.push({
          symbol: asset.symbol,
          basisBps: asset.basisBps,
          reason: `Basis premium +${asset.basisBps} bps exceeds maxBuyBasisBps (+${guards.maxBuyBasisBps} bps) safety gate`,
        });
      }
    }
    trace.push(
      `Evaluated ${candidates.length} Chainlink-NAV-backed Base stocks; ${rawTargets.length} inside basis gate, ${blocked.length} gated out as overextended premiums.`
    );
  }

  // Apply hard safety circuit breakers to every candidate
  const passed = [];
  for (const item of rawTargets) {
    const a = item.asset;
    if (a.pausedFeatures.length > 0) {
      blocked.push({ symbol: a.symbol, reason: `Circuit breaker: paused_features=${a.pausedFeatures.join(',')}` });
      continue;
    }
    if (!a.dexPriceUsd || a.dexPriceUsd <= 0) {
      blocked.push({ symbol: a.symbol, reason: 'No active Base DEX price discovered on Aerodrome/Uniswap' });
      continue;
    }
    if (a.liquidityUsd < guards.minLiquidityUsd) {
      blocked.push({
        symbol: a.symbol,
        liquidityUsd: a.liquidityUsd,
        reason: `Pool liquidity $${a.liquidityUsd.toLocaleString()} below minLiquidityUsd ($${guards.minLiquidityUsd.toLocaleString()})`,
      });
      continue;
    }
    if (a.basisBps !== null && a.basisBps > guards.maxBuyBasisBps) {
      blocked.push({
        symbol: a.symbol,
        basisBps: a.basisBps,
        reason: `Basis premium +${a.basisBps} bps exceeds guard (+${guards.maxBuyBasisBps} bps)`,
      });
      continue;
    }
    passed.push(item);
  }

  const weightSum = passed.reduce((s, x) => s + x.rawWeight, 0);
  const normalized = passed.map((x) => ({
    asset: x.asset,
    targetWeight: weightSum > 0 ? x.rawWeight / weightSum : 0,
  }));

  return { normalized, blocked, trace };
}

/**
 * Deterministic 5-stage Autonomous Research-to-Portfolio Rebalancing Agent.
 */
export function planAgentRebalance(snapshot, request = {}) {
  const strategyId = AGENT_STRATEGIES[request.strategyId] ? request.strategyId : 'weekend-basis-arb';
  const strategy = AGENT_STRATEGIES[strategyId];
  const treasuryUsd = Math.max(50, Math.min(10_000_000, Number(request.treasuryUsd || 10_000)));
  const recipient = isValidAddress(request.recipient)
    ? request.recipient.trim()
    : '0x6DB3Af20878E02A3cb65486B55e600fE79F551E2';
  const builderCode = String(request.builderCode || CONFIG.builderCode).trim();

  const guards = {
    maxBuyBasisBps: Number(request.maxBuyBasisBps ?? strategy.defaultMaxBuyBasisBps),
    minLiquidityUsd: Number(request.minLiquidityUsd ?? strategy.defaultMinLiquidityUsd),
    maxSlippageBps: Number(request.maxSlippageBps ?? strategy.defaultMaxSlippageBps),
    nonUsComplianceAck: request.nonUsComplianceAck !== false,
  };

  const trace = [
    `[STAGE 1: RESEARCH] Ingested ${snapshot.summary.totalPositiveSupplyStocks} live Base tokenized stocks, ${snapshot.summary.chainlinkNavFeedsCount} Base Mainnet Chainlink NAV feeds (block #${snapshot.blockNumber ?? 'N/A'}), and $${snapshot.summary.totalDexVolume24hUsd.toLocaleString()} in 24h DEX volume.`,
  ];

  const { normalized, blocked, trace: selectTrace } = selectCandidates(
    snapshot,
    strategyId,
    request.customWeights,
    guards
  );
  trace.push(`[STAGE 2: RISK_GATE] ${selectTrace.join(' ')}`);

  if (!guards.nonUsComplianceAck) {
    return {
      ok: false,
      error: 'Compliance gate blocked: Coinbase Tokenized Stocks are restricted to eligible non-U.S. jurisdictions.',
      strategy,
      guards,
      trace,
    };
  }

  const currentHoldingsUsd = request.currentHoldingsUsd || {};
  const allocations = [];
  const unsignedTxs = [];
  let weightedBasisBps = 0;
  let totalPlannedBuyUsd = 0;

  for (const { asset, targetWeight } of normalized) {
    const targetUsd = Number((treasuryUsd * targetWeight).toFixed(2));
    const existingUsd = Number(currentHoldingsUsd[asset.symbol] || 0);
    const deltaUsd = Number((targetUsd - existingUsd).toFixed(2));
    const estRawTokens = Number((targetUsd / asset.dexPriceUsd).toFixed(6));
    const estShareEquivalentsUI = Number((estRawTokens * asset.multiplier).toFixed(6));
    const slippageFactor = 1 - guards.maxSlippageBps / 10_000;
    const minOutRawTokens = estRawTokens * slippageFactor;
    const router = asset.dexId === 'aero' ? CONFIG.contracts.aerodromeRouter : CONFIG.contracts.uniswapV3Router;

    if (asset.basisBps !== null) {
      weightedBasisBps += asset.basisBps * targetWeight;
    }

    let swapTx = null;
    if (deltaUsd > 10) {
      totalPlannedBuyUsd += deltaUsd;
      const usdcAmountIn = toBaseUnits(deltaUsd, 6);
      const minOutBase = toBaseUnits(Math.max(0, (deltaUsd / asset.dexPriceUsd) * slippageFactor), asset.decimals);
      const rawCalldata = encodeExactInputSingle({
        tokenIn: CONFIG.contracts.usdc,
        tokenOut: asset.contractAddress,
        fee: asset.dexId === 'aero' ? 500 : 3000,
        recipient,
        amountIn: usdcAmountIn,
        amountOutMinimum: minOutBase,
      });
      const attributedCalldata = appendErc8021Suffix(rawCalldata, [builderCode]);
      const verifiedSuffix = decodeErc8021Suffix(attributedCalldata);

      swapTx = {
        step: `BUY_${asset.symbol}`,
        chainId: CONFIG.chainId,
        venue: asset.dexId === 'aero' ? 'Aerodrome (Base)' : 'Uniswap V3/V4 (Base)',
        to: router,
        value: '0x0',
        tokenIn: CONFIG.contracts.usdc,
        tokenOut: asset.contractAddress,
        amountInUsdc: deltaUsd,
        minOutRawTokens: Number(((deltaUsd / asset.dexPriceUsd) * slippageFactor).toFixed(6)),
        data: attributedCalldata,
        erc8021: {
          builderCode,
          verified: verifiedSuffix.valid && verifiedSuffix.codes.includes(builderCode),
          suffixHex: verifiedSuffix.suffixHex,
          suffixBytes: verifiedSuffix.suffixBytes,
        },
      };
      unsignedTxs.push(swapTx);
    }

    allocations.push({
      symbol: asset.symbol,
      name: asset.name,
      contractAddress: asset.contractAddress,
      targetWeightPct: Number((targetWeight * 100).toFixed(2)),
      targetUsd,
      deltaUsd,
      dexId: asset.dexId,
      dexPriceUsd: asset.dexPriceUsd,
      navPriceUsd: asset.navPriceUsd,
      basisBps: asset.basisBps,
      uiMultiplier: asset.multiplier,
      estRawTokens,
      estShareEquivalentsUI,
      liquidityUsd: asset.liquidityUsd,
      prospectusUrl: asset.prospectusUrl,
      hasAttributedCalldata: Boolean(swapTx),
    });
  }

  // Prepend single USDC approval tx with ERC-8021 suffix if any buy planned
  if (totalPlannedBuyUsd > 0 && unsignedTxs.length > 0) {
    const primaryRouter = unsignedTxs[0].to;
    const approveRaw = encodeApprove(primaryRouter, toBaseUnits(totalPlannedBuyUsd, 6));
    const approveAttributed = appendErc8021Suffix(approveRaw, [builderCode]);
    const verifiedApprove = decodeErc8021Suffix(approveAttributed);
    unsignedTxs.unshift({
      step: 'APPROVE_USDC',
      chainId: CONFIG.chainId,
      venue: 'Base USDC ERC-20',
      to: CONFIG.contracts.usdc,
      value: '0x0',
      amountInUsdc: Number(totalPlannedBuyUsd.toFixed(2)),
      data: approveAttributed,
      erc8021: {
        builderCode,
        verified: verifiedApprove.valid && verifiedApprove.codes.includes(builderCode),
        suffixHex: verifiedApprove.suffixHex,
        suffixBytes: verifiedApprove.suffixBytes,
      },
    });
  }

  trace.push(
    `[STAGE 3: ALLOCATE] Constructed ${allocations.length}-asset portfolio ($${treasuryUsd.toLocaleString()} notional, weighted basis ${weightedBasisBps >= 0 ? '+' : ''}${weightedBasisBps.toFixed(1)} bps).`
  );
  trace.push(
    `[STAGE 4: ERC-8021 CALLDATA] Encoded ${unsignedTxs.length} unsigned Base Mainnet (chainId 8453) transactions with ERC-8021 Builder Code "${builderCode}" appended and round-trip verified.`
  );

  const planPayload = {
    ok: true,
    planId: `bsp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    chainId: CONFIG.chainId,
    blockNumber: snapshot.blockNumber,
    strategy,
    recipient,
    builderCode,
    treasuryUsd,
    guards,
    metrics: {
      selectedCount: allocations.length,
      blockedCount: blocked.length,
      weightedBasisBps: Number(weightedBasisBps.toFixed(2)),
      totalPlannedBuyUsd: Number(totalPlannedBuyUsd.toFixed(2)),
      unsignedTxCount: unsignedTxs.length,
    },
    allocations,
    blocked,
    unsignedTxs,
    trace,
    complianceNote:
      'Informational research and unsigned calldata planner only. Non-custodial, zero private keys, no securities execution or U.S.-person trading.',
  };

  planPayload.auditSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      blockNumber: planPayload.blockNumber,
      strategyId,
      treasuryUsd,
      builderCode,
      allocations: planPayload.allocations.map((a) => [a.symbol, a.targetUsd, a.dexPriceUsd, a.uiMultiplier]),
    }))
    .digest('hex');

  return planPayload;
}

export class PaperTreasuryLedger {
  constructor() {
    this.executions = [];
  }

  executePlan(plan) {
    if (!plan || !plan.ok) throw new Error('Cannot execute an invalid or blocked plan');
    const entry = {
      executionId: `exec_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      executedAt: new Date().toISOString(),
      mode: 'PAPER_SIMULATION_LIVE_PRICES',
      planId: plan.planId,
      auditSha256: plan.auditSha256,
      chainId: plan.chainId,
      blockNumber: plan.blockNumber,
      strategyId: plan.strategy.id,
      strategyName: plan.strategy.name,
      builderCode: plan.builderCode,
      treasuryUsd: plan.treasuryUsd,
      weightedBasisBps: plan.metrics.weightedBasisBps,
      positionsCount: plan.allocations.length,
      blockedCount: plan.blocked.length,
      allocations: plan.allocations.map((a) => ({
        symbol: a.symbol,
        targetUsd: a.targetUsd,
        entryDexPriceUsd: a.dexPriceUsd,
        entryNavPriceUsd: a.navPriceUsd,
        entryBasisBps: a.basisBps,
        rawTokens: a.estRawTokens,
        shareEquivalentsUI: a.estShareEquivalentsUI,
        uiMultiplier: a.uiMultiplier,
      })),
    };
    this.executions.unshift(entry);
    if (this.executions.length > 50) this.executions.pop();
    return entry;
  }

  list() {
    return this.executions;
  }
}

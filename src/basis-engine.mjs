// Quantitative 24/7 Tokenized-Equity Basis, ERC-8056 Multiplier Drift & Safety Guard Engine.

export function computeBasisBps(dexPriceUsd, navPriceUsd) {
  if (!Number.isFinite(dexPriceUsd) || !Number.isFinite(navPriceUsd) || dexPriceUsd <= 0 || navPriceUsd <= 0) {
    return null;
  }
  return Number((((dexPriceUsd - navPriceUsd) / navPriceUsd) * 10_000).toFixed(2));
}

export function estimatePriceImpactBps(tradeUsd, liquidityUsd) {
  if (!Number.isFinite(tradeUsd) || tradeUsd <= 0) return 0;
  if (!Number.isFinite(liquidityUsd) || liquidityUsd <= 0) return 10_000;
  // Constant-product / concentrated-liquidity conservative upper bound:
  // ~50% of pool liquidity on quote side -> impact ≈ (tradeUsd / (0.5 * liquidityUsd)) * 10000 * 0.5
  const impact = (tradeUsd / Math.max(liquidityUsd, 1)) * 10_000;
  return Number(Math.min(impact, 10_000).toFixed(2));
}

export function classifyBasisSignal(basisBps, netEdgeBps, navAgeHours, { hasNav = false, hasDex = false } = {}) {
  if (basisBps === null) {
    if (hasNav && !hasDex) return { signal: 'NO_DEX_POOL', action: 'MONITOR_LAUNCH' };
    return { signal: 'NO_NAV_FEED', action: 'RESEARCH_ONLY' };
  }
  const isStale = navAgeHours !== null && navAgeHours > 4;
  if (basisBps <= -50 && netEdgeBps > 15) {
    return { signal: isStale ? 'WEEKEND_DISCOUNT_BUY' : 'LIVE_DISCOUNT_BUY', action: 'ACCUMULATE' };
  }
  if (basisBps >= 150 && netEdgeBps > 20) {
    return { signal: isStale ? 'WEEKEND_PREMIUM_TRIM' : 'LIVE_PREMIUM_TRIM', action: 'TRIM_OR_HEDGE' };
  }
  if (Math.abs(basisBps) <= 50) {
    return { signal: 'NEAR_NAV_PARITY', action: 'CORE_HOLD' };
  }
  return {
    signal: basisBps > 0 ? 'MODERATE_PREMIUM' : 'MILD_DISCOUNT',
    action: basisBps > 100 ? 'WAIT_PULLBACK' : 'HOLD',
  };
}

/**
 * Merge Coinbase Tokenized Stocks API records, live Base Mainnet Chainlink/B20 RPC reads,
 * live DexScreener Base pools, and ADGM prospectuses into a single normalized analytics universe.
 */
export function buildMarketSnapshot(bundle, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const referenceTradeUsd = Number(options.referenceTradeUsd || 1000);
  const { tokens = [], navFeeds = [], onchainByAddr = new Map(), dexByAddr = new Map(), prospectuses = new Map() } = bundle;

  const seenAddrs = new Set();
  const records = [];

  const mergeRecord = (apiTok, onchain, addrLower) => {
    const symbol = apiTok?.symbol || onchain?.onchainSymbol || 'UNKNOWN';
    const name = apiTok?.name || onchain?.onchainName || 'Unknown Tokenized Stock';
    const contractAddress = apiTok?.contract_address || onchain?.contractAddress;
    const decimals = Number(apiTok?.decimals ?? 8);
    const dex = dexByAddr.get(addrLower) || null;
    const prosp = prospectuses.get(String(symbol).toUpperCase()) || null;
    const primaryDoc = prosp?.documents?.[0] || null;

    const apiNav = apiTok?.nav_price != null ? Number(apiTok.nav_price) : null;
    const onchainNav = onchain?.chainlinkNavPrice != null ? Number(onchain.chainlinkNavPrice) : null;
    const navPriceUsd = onchainNav ?? apiNav;
    const navUpdatedAt = onchain?.chainlinkUpdatedAt || apiTok?.nav_price_updated_at || null;
    const navAgeHours = navUpdatedAt
      ? Number(Math.max(0, (nowMs - new Date(navUpdatedAt).getTime()) / 3_600_000).toFixed(2))
      : null;

    const apiMult = apiTok?.multiplier != null ? Number(apiTok.multiplier) : 1;
    const uiMultiplier = onchain?.uiMultiplierOnchain ?? apiMult;
    const totalSupplyRaw = onchain?.totalSupplyRawOnchain ?? (apiTok?.total_supply != null ? Number(apiTok.total_supply) : 0);
    const totalSupplyUI = onchain?.totalSupplyUIOnchain ?? totalSupplyRaw * uiMultiplier;
    const extraRedeemableShares = Number((totalSupplyUI - totalSupplyRaw).toFixed(6));

    const dexPriceUsd = dex?.dexPriceUsd ?? null;
    const basisBps = computeBasisBps(dexPriceUsd, navPriceUsd);
    const liquidityUsd = dex?.liquidityUsd ?? 0;
    const volume24hUsd = dex?.volume24hUsd ?? 0;
    const estPriceImpactBps = dex ? estimatePriceImpactBps(referenceTradeUsd, liquidityUsd) : null;
    // Assume 30 bps typical swap fee + estimated price impact
    const netEdgeBps = basisBps !== null && estPriceImpactBps !== null
      ? Number((Math.abs(basisBps) - 30 - estPriceImpactBps).toFixed(2))
      : null;

    const pausedFeatures = Array.isArray(apiTok?.paused_features) ? apiTok.paused_features : [];
    const { signal, action } = classifyBasisSignal(basisBps, netEdgeBps ?? -999, navAgeHours, {
      hasNav: navPriceUsd !== null,
      hasDex: dexPriceUsd !== null,
    });

    const safetyFlags = [];
    if (pausedFeatures.length > 0) safetyFlags.push(`PAUSED:${pausedFeatures.join(',')}`);
    if (navAgeHours !== null && navAgeHours > 4) safetyFlags.push('NAV_ORACLE_WEEKEND_OR_AFTER_HOURS');
    if (dex && liquidityUsd < 25_000) safetyFlags.push('THIN_DEX_LIQUIDITY');
    if (Math.abs(uiMultiplier - 1) > 1e-9) safetyFlags.push(`B20_MULTIPLIER_${uiMultiplier.toFixed(4)}X`);

    const markPriceUsd = dexPriceUsd ?? navPriceUsd ?? null;
    const onchainMarketCapUsd = markPriceUsd ? Number((totalSupplyRaw * markPriceUsd).toFixed(2)) : null;

    return {
      symbol,
      name,
      contractAddress,
      decimals,
      isin: apiTok?.isin || prosp?.isin || null,
      adgmIsin: apiTok?.adgm_isin || null,
      iconUrl: apiTok?.icon_url || null,
      firstMintDate: apiTok?.first_mint_date || null,
      hasNavFeed: Boolean(onchain?.navFeedAddress || navPriceUsd !== null),
      navFeedAddress: onchain?.navFeedAddress || null,
      navPriceUsd,
      navSource: onchainNav !== null ? 'base-chainlink-rpc' : apiNav !== null ? 'coinbase-api' : null,
      navUpdatedAt,
      navAgeHours,
      marketRegime: navAgeHours !== null ? (navAgeHours > 4 ? 'WEEKEND_OR_AFTER_HOURS' : 'LIVE_EQUITY_SESSION') : 'NO_NAV',
      dexPriceUsd,
      dexId: dex?.dexId || null,
      pairAddress: dex?.pairAddress || null,
      dexUrl: dex?.dexUrl || null,
      liquidityUsd: Number(liquidityUsd.toFixed(2)),
      volume24hUsd: Number(volume24hUsd.toFixed(2)),
      priceChange24hPct: dex?.priceChange24hPct ?? null,
      basisBps,
      estPriceImpactBps,
      netEdgeBps,
      signal,
      recommendedAction: action,
      multiplier: Number(uiMultiplier.toFixed(8)),
      multiplierSource: onchain?.uiMultiplierOnchain != null ? 'base-b20-rpc' : 'coinbase-api',
      multiplierDriftPct: Number(((uiMultiplier - 1) * 100).toFixed(4)),
      totalSupplyRaw: Number(totalSupplyRaw.toFixed(6)),
      totalSupplyUI: Number(totalSupplyUI.toFixed(6)),
      extraRedeemableShares,
      onchainMarketCapUsd,
      pausedFeatures,
      safetyFlags,
      isSafeToRoute: pausedFeatures.length === 0 && liquidityUsd >= 10_000 && Boolean(dexPriceUsd),
      prospectusUrl: primaryDoc?.url || null,
      prospectusApprovedAt: primaryDoc?.approval_date || null,
      basescanUrl: `https://basescan.org/token/${contractAddress}`,
    };
  };

  for (const t of tokens) {
    const addrLower = t.contract_address.toLowerCase();
    seenAddrs.add(addrLower);
    records.push(mergeRecord(t, onchainByAddr.get(addrLower) || null, addrLower));
  }
  // Include zero-supply NAV-feed tokens (e.g. COINc) so all 14 Chainlink feeds remain visible!
  for (const nf of navFeeds) {
    const addrLower = nf.contract_address.toLowerCase();
    if (!seenAddrs.has(addrLower)) {
      seenAddrs.add(addrLower);
      records.push(mergeRecord(null, onchainByAddr.get(addrLower) || null, addrLower));
    }
  }

  const navFeedAssets = records
    .filter((r) => r.hasNavFeed)
    .sort((a, b) => Math.abs(b.basisBps ?? -1) - Math.abs(a.basisBps ?? -1));

  const multiplierAssets = records
    .filter((r) => Math.abs(r.multiplier - 1) > 1e-9)
    .sort((a, b) => Math.abs(b.multiplier - 1) - Math.abs(a.multiplier - 1));

  const liquidDexAssets = records
    .filter((r) => r.dexPriceUsd !== null && r.liquidityUsd > 0)
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);

  const totalDexVolume24hUsd = Number(
    liquidDexAssets.reduce((sum, r) => sum + r.volume24hUsd, 0).toFixed(2)
  );
  const totalDexLiquidityUsd = Number(
    liquidDexAssets.reduce((sum, r) => sum + r.liquidityUsd, 0).toFixed(2)
  );
  const pausedCount = records.filter((r) => r.pausedFeatures.length > 0).length;
  const maxAbsBasisAsset = navFeedAssets.find((r) => r.basisBps !== null) || null;

  return {
    fetchedAt: bundle.fetchedAt || new Date().toISOString(),
    fromCache: Boolean(bundle.fromCache),
    chainId: bundle.chainId || 8453,
    blockNumber: bundle.blockNumber ?? null,
    protocolContracts: bundle.chains?.[0] || null,
    summary: {
      totalPositiveSupplyStocks: tokens.length,
      totalTrackedUniverse: records.length,
      chainlinkNavFeedsCount: navFeeds.length,
      activeDexPoolsCount: liquidDexAssets.length,
      nonUnitMultiplierCount: multiplierAssets.length,
      pausedTokenCount: pausedCount,
      totalDexVolume24hUsd,
      totalDexLiquidityUsd,
      topBasisSymbol: maxAbsBasisAsset?.symbol || null,
      topBasisBps: maxAbsBasisAsset?.basisBps ?? null,
    },
    navFeedAssets,
    multiplierAssets,
    liquidDexAssets,
    universe: records,
  };
}

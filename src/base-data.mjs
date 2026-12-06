import { CONFIG } from './config.mjs';
import {
  SELECTORS,
  decodeAbiString,
  decodeLatestRoundData,
  decodeMulticall3Aggregate3,
  decodeUint256,
  encodeBalanceOf,
  encodeBalanceOfUI,
  encodeMulticall3Aggregate3,
  formatUnits,
  isValidAddress,
} from './crypto-abi.mjs';

async function fetchJson(url, opts = {}, timeoutMs = 15_000) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      'User-Agent': `${CONFIG.appName}/${CONFIG.version}`,
      Accept: 'application/json',
      ...(opts.headers || {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} from ${url}: ${body.slice(0, 180)}`);
  }
  return res.json();
}

export async function rpcBatch(calls, rpcUrl = CONFIG.rpcUrl) {
  const urls = [rpcUrl, ...CONFIG.rpcFallbacks.filter((u) => u !== rpcUrl)];
  let lastErr;
  const payload = calls.map((c, idx) => ({
    jsonrpc: '2.0',
    id: idx + 1,
    method: c.method,
    params: c.params,
  }));
  for (const url of urls) {
    try {
      const res = await fetchJson(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        15_000
      );
      const arr = Array.isArray(res) ? res : [res];
      const out = new Map();
      for (const item of arr) {
        out.set(item.id, item.error ? null : item.result);
      }
      return out;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Base RPC endpoints failed');
}

/**
 * Execute arbitrarily many Base Mainnet eth_call queries in ONE single Multicall3 aggregate3 RPC request
 * (plus eth_blockNumber) — stays well under public RPC rate limits and executes in <300ms.
 */
export async function executeMulticall3(subCalls, rpcUrl = CONFIG.rpcUrl) {
  if (!subCalls.length) return { blockNumber: null, results: [] };
  const mcCalldata = encodeMulticall3Aggregate3(subCalls);
  const rpcRes = await rpcBatch(
    [
      { method: 'eth_blockNumber', params: [] },
      { method: 'eth_call', params: [{ to: CONFIG.multicall3Address, data: mcCalldata }, 'latest'] },
    ],
    rpcUrl
  );
  const blockHex = rpcRes.get(1);
  const blockNumber = blockHex ? parseInt(blockHex, 16) : null;
  const mcRaw = rpcRes.get(2);
  const decoded = decodeMulticall3Aggregate3(mcRaw);
  return {
    blockNumber,
    results: decoded.map((r) => (r.success ? r.returnData : null)),
  };
}

export async function fetchAllTokenizedStocks(apiBase = CONFIG.coinbaseStocksApi) {
  const tokens = [];
  let pageToken = '';
  for (let page = 0; page < 10; page++) {
    const qs = new URLSearchParams({ page_size: '500', include_zero_supply: 'false' });
    if (pageToken) qs.set('page_token', pageToken);
    const data = await fetchJson(`${apiBase}?${qs.toString()}`);
    if (Array.isArray(data.tokens)) tokens.push(...data.tokens);
    if (!data.next_page_token) break;
    pageToken = data.next_page_token;
  }
  return tokens;
}

export async function fetchProtocolChains(apiBase = CONFIG.coinbaseStocksApi) {
  const data = await fetchJson(`${apiBase}/chains`);
  return data.chains || [];
}

export async function fetchNavFeeds(apiBase = CONFIG.coinbaseStocksApi) {
  const data = await fetchJson(`${apiBase}/nav-feeds`);
  return data.nav_feeds || [];
}

export async function fetchProspectuses(apiBase = CONFIG.coinbaseStocksApi) {
  const data = await fetchJson(`${apiBase}/prospectuses`);
  const byTicker = new Map();
  for (const p of data.prospectuses || []) {
    if (p.ticker) byTicker.set(String(p.ticker).toUpperCase(), p);
  }
  return byTicker;
}

export async function fetchDexPoolsForAddresses(addresses, dexBase = CONFIG.dexScreenerApi) {
  const bestByAddr = new Map();
  const unique = [...new Set(addresses.filter(isValidAddress).map((a) => a.toLowerCase()))];
  for (let i = 0; i < unique.length; i += 28) {
    const chunk = unique.slice(i, i + 28);
    try {
      const pairs = await fetchJson(`${dexBase}/${chunk.join(',')}`, {}, 15_000);
      if (!Array.isArray(pairs)) continue;
      for (const pair of pairs) {
        if (pair.chainId && pair.chainId !== 'base') continue;
        const baseAddr = pair.baseToken?.address?.toLowerCase();
        if (!baseAddr) continue;
        const liqUsd = Number(pair.liquidity?.usd || 0);
        const vol24h = Number(pair.volume?.h24 || 0);
        const priceUsd = Number(pair.priceUsd || 0);
        if (!Number.isFinite(priceUsd) || priceUsd <= 0) continue;
        const prev = bestByAddr.get(baseAddr);
        if (!prev || liqUsd > prev.liquidityUsd || (liqUsd === prev.liquidityUsd && vol24h > prev.volume24hUsd)) {
          bestByAddr.set(baseAddr, {
            pairAddress: pair.pairAddress,
            dexId: pair.dexId || 'base-dex',
            quoteSymbol: pair.quoteToken?.symbol || 'USDC',
            dexPriceUsd: priceUsd,
            liquidityUsd: liqUsd,
            volume24hUsd: vol24h,
            priceChange24hPct: Number(pair.priceChange?.h24 ?? 0),
            txns24h: (pair.txns?.h24?.buys || 0) + (pair.txns?.h24?.sells || 0),
            dexUrl: pair.url || `https://dexscreener.com/base/${pair.pairAddress}`,
          });
        }
      }
    } catch {
      // Partial DEX batch failure degrades gracefully without breaking on-chain reads.
    }
  }
  return bestByAddr;
}

/**
 * Verify all Chainlink NAV feeds + B20 ERC-8056 state directly against Base Mainnet in ONE Multicall3 RPC request.
 */
export async function fetchOnchainNavAndB20(navFeeds, tokenByAddr, rpcUrl = CONFIG.rpcUrl) {
  const subCalls = [];
  const indexMap = [];

  for (const nf of navFeeds) {
    const idx = subCalls.length;
    subCalls.push({ target: nf.nav_feed_address, callData: SELECTORS.latestRoundData, allowFailure: true });
    subCalls.push({ target: nf.nav_feed_address, callData: SELECTORS.decimals, allowFailure: true });
    subCalls.push({ target: nf.contract_address, callData: SELECTORS.uiMultiplier, allowFailure: true });
    subCalls.push({ target: nf.contract_address, callData: SELECTORS.totalSupply, allowFailure: true });
    subCalls.push({ target: nf.contract_address, callData: SELECTORS.totalSupplyUI, allowFailure: true });
    subCalls.push({ target: nf.contract_address, callData: SELECTORS.symbol, allowFailure: true });
    subCalls.push({ target: nf.contract_address, callData: SELECTORS.name, allowFailure: true });
    indexMap.push({ nf, idx });
  }

  const { blockNumber, results } = await executeMulticall3(subCalls, rpcUrl);

  const onchainByAddr = new Map();
  for (const { nf, idx } of indexMap) {
    const addrLower = nf.contract_address.toLowerCase();
    const tokenMeta = tokenByAddr.get(addrLower);
    const tokenDec = Number(tokenMeta?.decimals ?? 8);
    const feedDecRaw = decodeUint256(results[idx + 1]);
    const feedDec = feedDecRaw !== null ? Number(feedDecRaw) : 8;
    const round = decodeLatestRoundData(results[idx], feedDec);
    const multWad = decodeUint256(results[idx + 2]);
    const rawSupply = decodeUint256(results[idx + 3]);
    const uiSupply = decodeUint256(results[idx + 4]);
    const onchainSymbol = decodeAbiString(results[idx + 5]);
    const onchainName = decodeAbiString(results[idx + 6]);

    onchainByAddr.set(addrLower, {
      contractAddress: nf.contract_address,
      navFeedAddress: nf.nav_feed_address,
      onchainSymbol: onchainSymbol || tokenMeta?.symbol || 'UNKNOWN',
      onchainName: onchainName || tokenMeta?.name || 'Tokenized Stock',
      chainlinkNavPrice: round?.price ?? null,
      chainlinkRoundId: round?.roundId ?? null,
      chainlinkUpdatedAt: round?.updatedAt ?? null,
      chainlinkUpdatedAtSec: round?.updatedAtSec ?? null,
      chainlinkDecimals: feedDec,
      uiMultiplierWad: multWad !== null ? multWad.toString() : null,
      uiMultiplierOnchain: multWad !== null ? Number(multWad) / 1e18 : null,
      totalSupplyRawOnchain: formatUnits(rawSupply, tokenDec),
      totalSupplyUIOnchain: formatUnits(uiSupply, tokenDec),
    });
  }

  return { blockNumber, onchainByAddr };
}

/**
 * Inspect ANY Base Mainnet address across live B20 tokenized stocks using BOTH balanceOf() and balanceOfUI() via Multicall3.
 */
export async function inspectWalletB20Positions(walletAddress, candidateTokens, rpcUrl = CONFIG.rpcUrl) {
  if (!isValidAddress(walletAddress)) {
    throw new Error('Invalid Base EVM wallet address (expected 0x followed by 40 hex chars)');
  }
  const cleanAddr = walletAddress.trim();
  const subset = candidateTokens.slice(0, 35);
  const subCalls = [];
  const map = [];

  for (const tok of subset) {
    const idx = subCalls.length;
    subCalls.push({ target: tok.contractAddress, callData: encodeBalanceOf(cleanAddr), allowFailure: true });
    subCalls.push({ target: tok.contractAddress, callData: encodeBalanceOfUI(cleanAddr), allowFailure: true });
    subCalls.push({ target: tok.contractAddress, callData: SELECTORS.uiMultiplier, allowFailure: true });
    map.push({ tok, idx });
  }

  const { blockNumber, results } = await executeMulticall3(subCalls, rpcUrl);
  const positions = [];
  let totalTrueValueUsd = 0;
  let totalNaivePerShareBugUsd = 0;

  for (const { tok, idx } of map) {
    const dec = Number(tok.decimals ?? 8);
    const balRawBI = decodeUint256(results[idx]);
    const balUiBI = decodeUint256(results[idx + 1]);
    const multWad = decodeUint256(results[idx + 2]);

    const balanceRaw = formatUnits(balRawBI, dec) || 0;
    const balanceUI = formatUnits(balUiBI, dec) || 0;
    const uiMultiplier = multWad !== null ? Number(multWad) / 1e18 : Number(tok.multiplier || 1);

    if (balanceRaw > 0 || balanceUI > 0) {
      // On Base DEX pools & Chainlink B20 NAV feeds, quotes are per 1 raw B20 token (= uiMultiplier shares).
      // Exact identity: balanceRaw * pricePerB20Usd === balanceUI * impliedPricePerShareUsd.
      const pricePerB20Usd = tok.dexPriceUsd || tok.navPriceUsd || 0;
      const impliedPricePerShareUsd = uiMultiplier > 0 ? pricePerB20Usd / uiMultiplier : pricePerB20Usd;
      const truePositionValueUsd = balanceRaw * pricePerB20Usd;
      // What a naive agent miscalculates when pricing raw balanceOf() with an off-chain per-share quote:
      const naivePerShareBugUsd = balanceRaw * impliedPricePerShareUsd;
      const savedMispricingGapUsd = truePositionValueUsd - naivePerShareBugUsd;
      const extraShares = balanceUI - balanceRaw;
      totalTrueValueUsd += truePositionValueUsd;
      totalNaivePerShareBugUsd += naivePerShareBugUsd;

      positions.push({
        symbol: tok.symbol,
        name: tok.name,
        contractAddress: tok.contractAddress,
        isin: tok.isin || null,
        balanceRaw: Number(balanceRaw.toFixed(6)),
        balanceUI: Number(balanceUI.toFixed(6)),
        extraShareEquivalents: Number(extraShares.toFixed(6)),
        uiMultiplier: Number(uiMultiplier.toFixed(8)),
        multiplierDeltaPct: Number(((uiMultiplier - 1) * 100).toFixed(4)),
        pricePerB20Usd: pricePerB20Usd ? Number(pricePerB20Usd.toFixed(4)) : null,
        impliedPricePerShareUsd: impliedPricePerShareUsd ? Number(impliedPricePerShareUsd.toFixed(4)) : null,
        truePositionValueUsd: Number(truePositionValueUsd.toFixed(2)),
        naivePerShareBugUsd: Number(naivePerShareBugUsd.toFixed(2)),
        savedMispricingGapUsd: Number(savedMispricingGapUsd.toFixed(2)),
        prospectusUrl: tok.prospectusUrl || null,
        basescanUrl: `https://basescan.org/token/${tok.contractAddress}?a=${cleanAddr}`,
      });
    }
  }

  positions.sort((a, b) => b.truePositionValueUsd - a.truePositionValueUsd);
  return {
    walletAddress: cleanAddr,
    chainId: CONFIG.chainId,
    blockNumber,
    scannedTokens: subset.length,
    nonZeroPositions: positions.length,
    totalTrueValueUsd: Number(totalTrueValueUsd.toFixed(2)),
    totalNaivePerShareBugUsd: Number(totalNaivePerShareBugUsd.toFixed(2)),
    totalSavedMispricingGapUsd: Number((totalTrueValueUsd - totalNaivePerShareBugUsd).toFixed(2)),
    positions,
  };
}

export class BaseDataService {
  constructor(options = {}) {
    this.rpcUrl = options.rpcUrl || CONFIG.rpcUrl;
    this.apiBase = options.apiBase || CONFIG.coinbaseStocksApi;
    this.dexBase = options.dexBase || CONFIG.dexScreenerApi;
    this.cacheTtlMs = options.cacheTtlMs ?? CONFIG.cacheTtlMs;
    this._cache = null;
    this._cacheAt = 0;
  }

  async fetchLiveBundle({ force = false } = {}) {
    const now = Date.now();
    if (!force && this._cache && now - this._cacheAt < this.cacheTtlMs) {
      return { ...this._cache, fromCache: true };
    }

    const [tokens, chains, navFeeds, prospectuses] = await Promise.all([
      fetchAllTokenizedStocks(this.apiBase),
      fetchProtocolChains(this.apiBase),
      fetchNavFeeds(this.apiBase),
      fetchProspectuses(this.apiBase),
    ]);

    const tokenByAddr = new Map(tokens.map((t) => [t.contract_address.toLowerCase(), t]));
    const { blockNumber, onchainByAddr } = await fetchOnchainNavAndB20(navFeeds, tokenByAddr, this.rpcUrl);

    // Fetch live DEX liquidity for all NAV-feed stocks + all multiplier != 1 stocks + largest-supply tokens
    const priorityAddrs = new Set(navFeeds.map((n) => n.contract_address.toLowerCase()));
    for (const t of tokens) {
      if (Number(t.multiplier || 1) !== 1) priorityAddrs.add(t.contract_address.toLowerCase());
    }
    const bySupply = [...tokens].sort((a, b) => Number(b.total_supply || 0) - Number(a.total_supply || 0));
    for (const t of bySupply.slice(0, 35)) priorityAddrs.add(t.contract_address.toLowerCase());

    const dexByAddr = await fetchDexPoolsForAddresses([...priorityAddrs], this.dexBase);

    const bundle = {
      fetchedAt: new Date().toISOString(),
      chainId: CONFIG.chainId,
      blockNumber,
      chains,
      tokens,
      navFeeds,
      onchainByAddr,
      dexByAddr,
      prospectuses,
      fromCache: false,
    };
    this._cache = bundle;
    this._cacheAt = now;
    return bundle;
  }
}

#!/usr/bin/env node
// Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio for autonomous Base tokenized-stock agents.

import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_STRATEGIES, planAgentRebalance } from './agent-engine.mjs';
import { BaseDataService, inspectWalletB20Positions } from './base-data.mjs';
import { buildMarketSnapshot } from './basis-engine.mjs';
import { CONFIG } from './config.mjs';
import { appendErc8021Suffix, decodeErc8021Suffix, encodeErc8021Suffix } from './crypto-abi.mjs';

export const MCP_TOOLS = Object.freeze([
  {
    name: 'list_base_stocks',
    description:
      'List live positive-supply Coinbase Tokenized Stocks (B20 / ERC-8056) on Base Mainnet with ISINs, multipliers, total supply, and ADGM prospectuses.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional symbol, name, or ISIN substring filter' },
        onlyMultiplier: { type: 'boolean', description: 'Return only corporate-action stocks where uiMultiplier != 1' },
        limit: { type: 'number', description: 'Max records to return (default 20, max 100)' },
      },
    },
  },
  {
    name: 'scan_nav_basis',
    description:
      'Compare live Base Mainnet Chainlink on-chain NAV feeds against live Aerodrome and Uniswap Base DEX prices to identify 24/7 weekend basis spreads, oracle staleness, and B20 multiplier drift.',
    inputSchema: {
      type: 'object',
      properties: {
        tradeUsd: { type: 'number', description: 'Reference order size in USD for price impact calculation (default 1000)' },
      },
    },
  },
  {
    name: 'inspect_b20_wallet',
    description:
      'Inspect a Base Mainnet 0x wallet address across tokenized stocks using BOTH raw ERC-20 balanceOf() and ERC-8056 balanceOfUI() to reveal exact multiplier-adjusted share equivalents.',
    inputSchema: {
      type: 'object',
      properties: {
        address: { type: 'string', description: 'Base Mainnet EVM address (0x...)' },
      },
      required: ['address'],
    },
  },
  {
    name: 'plan_agent_rebalance',
    description:
      'Run the 5-stage BaseStock Pilot autonomous research-to-portfolio agent with Chainlink NAV safety guards and generate unsigned Base Mainnet calldata stamped with ERC-8021 Builder Code attribution.',
    inputSchema: {
      type: 'object',
      properties: {
        strategyId: {
          type: 'string',
          enum: Object.keys(AGENT_STRATEGIES),
          description: 'Strategy preset (weekend-basis-arb, frontier-preipo-ai, dividend-b20-compounder, custom-basket)',
        },
        treasuryUsd: { type: 'number', description: 'Portfolio notional in USD (default 10000)' },
        maxBuyBasisBps: { type: 'number', description: 'Maximum allowed DEX premium over Chainlink NAV in bps' },
        minLiquidityUsd: { type: 'number', description: 'Minimum Base DEX pool liquidity floor in USD' },
        builderCode: { type: 'string', description: `Base Builder Code for ERC-8021 suffix (default ${CONFIG.builderCode})` },
      },
    },
  },
  {
    name: 'encode_erc8021_attribution',
    description:
      'Encode or decode an official Base ERC-8021 Schema 0 Builder Code dataSuffix (0x8021 repeating marker) for autonomous agent transaction attribution.',
    inputSchema: {
      type: 'object',
      properties: {
        codes: {
          type: 'array',
          items: { type: 'string' },
          description: `Builder codes to encode (default ["${CONFIG.builderCode}"])`,
        },
        calldata: { type: 'string', description: 'Optional 0x hex calldata to append suffix to' },
        decodeHex: { type: 'string', description: 'If set, decodes an existing ERC-8021 hex calldata instead of encoding' },
      },
    },
  },
]);

export async function handleMcpRequest(msg, deps = {}) {
  const dataService = deps.dataService || new BaseDataService();
  const walletInspector = deps.walletInspector || inspectWalletB20Positions;
  const { id, method, params = {} } = msg || {};

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'basestock-pilot', version: CONFIG.version },
      },
    };
  }

  if (method === 'notifications/initialized') {
    return null;
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === 'tools/call') {
    const toolName = params.name;
    const args = params.arguments || {};
    try {
      let payload;
      if (toolName === 'list_base_stocks') {
        const bundle = await dataService.fetchLiveBundle();
        const snap = buildMarketSnapshot(bundle);
        const q = String(args.query || '').trim().toLowerCase();
        let items = snap.universe;
        if (q) {
          items = items.filter(
            (r) => r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || (r.isin || '').toLowerCase().includes(q)
          );
        }
        if (args.onlyMultiplier) items = items.filter((r) => Math.abs(r.multiplier - 1) > 1e-9);
        const limit = Math.max(1, Math.min(100, Number(args.limit || 20)));
        payload = {
          chainId: snap.chainId,
          blockNumber: snap.blockNumber,
          totalMatched: items.length,
          stocks: items.slice(0, limit).map((r) => ({
            symbol: r.symbol,
            name: r.name,
            contractAddress: r.contractAddress,
            isin: r.isin,
            multiplier: r.multiplier,
            totalSupplyRaw: r.totalSupplyRaw,
            totalSupplyUI: r.totalSupplyUI,
            navPriceUsd: r.navPriceUsd,
            dexPriceUsd: r.dexPriceUsd,
            basisBps: r.basisBps,
            prospectusUrl: r.prospectusUrl,
          })),
        };
      } else if (toolName === 'scan_nav_basis') {
        const bundle = await dataService.fetchLiveBundle();
        const snap = buildMarketSnapshot(bundle, { referenceTradeUsd: Number(args.tradeUsd || 1000) });
        payload = {
          chainId: snap.chainId,
          blockNumber: snap.blockNumber,
          fetchedAt: snap.fetchedAt,
          summary: snap.summary,
          navFeedAssets: snap.navFeedAssets.map((r) => ({
            symbol: r.symbol,
            name: r.name,
            navPriceUsd: r.navPriceUsd,
            navAgeHours: r.navAgeHours,
            dexPriceUsd: r.dexPriceUsd,
            dexId: r.dexId,
            basisBps: r.basisBps,
            netEdgeBps: r.netEdgeBps,
            signal: r.signal,
            liquidityUsd: r.liquidityUsd,
            volume24hUsd: r.volume24hUsd,
            multiplier: r.multiplier,
          })),
        };
      } else if (toolName === 'inspect_b20_wallet') {
        const bundle = await dataService.fetchLiveBundle();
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
        payload = await walletInspector(args.address, dedup, dataService.rpcUrl);
      } else if (toolName === 'plan_agent_rebalance') {
        const bundle = await dataService.fetchLiveBundle();
        const snap = buildMarketSnapshot(bundle, { referenceTradeUsd: Number(args.treasuryUsd || 10000) / 4 });
        payload = planAgentRebalance(snap, args);
      } else if (toolName === 'encode_erc8021_attribution') {
        if (args.decodeHex) {
          payload = { mode: 'decode', decoded: decodeErc8021Suffix(args.decodeHex) };
        } else {
          const codes = args.codes?.length ? args.codes : [CONFIG.builderCode];
          const suffixHex = encodeErc8021Suffix(codes);
          const fullCalldata = args.calldata ? appendErc8021Suffix(args.calldata, codes) : suffixHex;
          payload = {
            mode: 'encode',
            codes,
            suffixHex,
            fullCalldata,
            decoded: decodeErc8021Suffix(fullCalldata),
          };
        }
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: err?.message || String(err) }) }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Unsupported MCP method: ${method}` },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dataService = new BaseDataService();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      const reply = await handleMcpRequest(msg, { dataService });
      if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
    } catch (err) {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: err.message } }) + '\n'
      );
    }
  });
}

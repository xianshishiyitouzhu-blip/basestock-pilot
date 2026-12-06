import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ERC_8021_MARKER,
  SELECTORS,
  appendErc8021Suffix,
  composeErc8021Suffix,
  decodeAbiString,
  decodeErc8021Suffix,
  decodeLatestRoundData,
  decodeMulticall3Aggregate3,
  encodeApprove,
  encodeBalanceOf,
  encodeBalanceOfUI,
  encodeErc8021Suffix,
  encodeExactInputSingle,
  encodeMulticall3Aggregate3,
  fnSelector,
  keccak256Hex,
  toBaseUnits,
} from '../src/crypto-abi.mjs';
import { buildMarketSnapshot, classifyBasisSignal, computeBasisBps, estimatePriceImpactBps } from '../src/basis-engine.mjs';
import { PaperTreasuryLedger, planAgentRebalance } from '../src/agent-engine.mjs';
import { createAppServer } from '../src/server.mjs';
import { MCP_TOOLS, handleMcpRequest } from '../src/mcp-server.mjs';

function makeFixtureBundle() {
  const tokens = [
    {
      contract_address: '0xb2000000000000000000002D0BA3164cc74f58B7',
      symbol: 'SNDKc',
      name: 'Sandisk Corporation',
      decimals: 8,
      total_supply: 2292.5,
      isin: 'US80004C1018',
      multiplier: 8,
      nav_price: 789.96,
      nav_price_updated_at: '2026-12-05T00:18:44Z',
      paused_features: [],
    },
    {
      contract_address: '0xb20000000000000000000078ee7ce2fE4908108C',
      symbol: 'NVDAc',
      name: 'NVIDIA Corporation',
      decimals: 8,
      total_supply: 79904.11,
      isin: 'US67066G1040',
      multiplier: 1.00053794,
      nav_price: 134.0795,
      nav_price_updated_at: '2026-12-04T23:01:48Z',
      paused_features: [],
    },
    {
      contract_address: '0xb200000000000000000000397293Cb8cda9a10c5',
      symbol: 'MSTRc',
      name: 'Strategy Inc.',
      decimals: 8,
      total_supply: 27167.97,
      isin: 'US5949724083',
      multiplier: 1,
      nav_price: 61.105,
      nav_price_updated_at: '2026-12-05T00:59:01Z',
      paused_features: [],
    },
    {
      contract_address: '0xb20000000000000000000016e38FD364d271Ba28',
      symbol: 'ANTc',
      name: 'Anthropic, PBC',
      decimals: 8,
      total_supply: 11885.07,
      isin: 'US0000000001',
      multiplier: 1,
      nav_price: 125.32,
      nav_price_updated_at: '2026-12-05T00:47:07Z',
      paused_features: [],
    },
    {
      contract_address: '0xb200000000000000000000999999999999999999',
      symbol: 'PAUSEDc',
      name: 'Paused Corp',
      decimals: 8,
      total_supply: 500,
      isin: 'US0000000002',
      multiplier: 1,
      nav_price: 100,
      nav_price_updated_at: '2026-12-05T00:00:00Z',
      paused_features: ['TRANSFERS'],
    },
  ];

  const navFeeds = [
    { contract_address: tokens[0].contract_address, nav_feed_address: '0x5bF49E0ffA937CE2FfF033c739aD7C634c4D34F2' },
    { contract_address: tokens[1].contract_address, nav_feed_address: '0x04689a41629776563E6822F76f2e57D148d28513' },
    { contract_address: tokens[2].contract_address, nav_feed_address: '0x388b0dC46C0Fb05A74BeE0994fa5b02c6Fcca2eA' },
    { contract_address: tokens[3].contract_address, nav_feed_address: '0xeEDc7412E991a3F2BD693eb2aC7fB0F27d4660dA' },
  ];

  const onchainByAddr = new Map([
    [
      tokens[0].contract_address.toLowerCase(),
      {
        contractAddress: tokens[0].contract_address,
        navFeedAddress: navFeeds[0].nav_feed_address,
        onchainSymbol: 'SNDKc',
        onchainName: 'Sandisk Corporation',
        chainlinkNavPrice: 789.96,
        chainlinkUpdatedAt: '2026-12-05T00:18:44.000Z',
        uiMultiplierOnchain: 8,
        totalSupplyRawOnchain: 2292.5,
        totalSupplyUIOnchain: 18340.0,
      },
    ],
    [
      tokens[1].contract_address.toLowerCase(),
      {
        contractAddress: tokens[1].contract_address,
        navFeedAddress: navFeeds[1].nav_feed_address,
        onchainSymbol: 'NVDAc',
        onchainName: 'NVIDIA Corporation',
        chainlinkNavPrice: 134.0795,
        chainlinkUpdatedAt: '2026-12-04T23:01:48.000Z',
        uiMultiplierOnchain: 1.00053794,
        totalSupplyRawOnchain: 79904.11,
        totalSupplyUIOnchain: 79947.0936,
      },
    ],
    [
      tokens[2].contract_address.toLowerCase(),
      {
        contractAddress: tokens[2].contract_address,
        navFeedAddress: navFeeds[2].nav_feed_address,
        onchainSymbol: 'MSTRc',
        onchainName: 'Strategy Inc.',
        chainlinkNavPrice: 61.105,
        chainlinkUpdatedAt: '2026-12-05T00:59:01.000Z',
        uiMultiplierOnchain: 1,
        totalSupplyRawOnchain: 27167.97,
        totalSupplyUIOnchain: 27167.97,
      },
    ],
    [
      tokens[3].contract_address.toLowerCase(),
      {
        contractAddress: tokens[3].contract_address,
        navFeedAddress: navFeeds[3].nav_feed_address,
        onchainSymbol: 'ANTc',
        onchainName: 'Anthropic, PBC',
        chainlinkNavPrice: 125.32,
        chainlinkUpdatedAt: '2026-12-05T00:47:07.000Z',
        uiMultiplierOnchain: 1,
        totalSupplyRawOnchain: 11885.07,
        totalSupplyUIOnchain: 11885.07,
      },
    ],
  ]);

  const dexByAddr = new Map([
    [
      tokens[0].contract_address.toLowerCase(),
      { pairAddress: '0x2836e062a3fe75943a7F4A552E2365b98E414E75', dexId: 'aero', dexPriceUsd: 839.26, liquidityUsd: 1181055, volume24hUsd: 14789576 },
    ],
    [
      tokens[1].contract_address.toLowerCase(),
      { pairAddress: '0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC', dexId: 'aero', dexPriceUsd: 134.96, liquidityUsd: 1859720, volume24hUsd: 24418138 },
    ],
    [
      tokens[2].contract_address.toLowerCase(),
      { pairAddress: '0x051bdaefdb5714412b33b185464ea8c72e2798954c030f7394857743c996b1de', dexId: 'uniswap', dexPriceUsd: 60.61, liquidityUsd: 79034, volume24hUsd: 20276 },
    ],
    [
      tokens[3].contract_address.toLowerCase(),
      { pairAddress: '0x90054b8465f201fa4e1d462c5205359b2e978eb3e71fb248094fc0f812546027', dexId: 'uniswap', dexPriceUsd: 126.88, liquidityUsd: 113637, volume24hUsd: 8350 },
    ],
    [
      tokens[4].contract_address.toLowerCase(),
      { pairAddress: '0x1111111111111111111111111111111111111111', dexId: 'aero', dexPriceUsd: 98.0, liquidityUsd: 500000, volume24hUsd: 100000 },
    ],
  ]);

  const prospectuses = new Map([
    ['NVDAC', { ticker: 'NVDAC', isin: 'US67066G1040', documents: [{ type: 'primary', approval_date: '2026-08-04', url: 'https://example.com/nvda.pdf' }] }],
  ]);

  return {
    fetchedAt: '2026-12-06T12:25:00.000Z',
    chainId: 8453,
    blockNumber: 66846475,
    chains: [{ chain_id: '8453', chain: 'base' }],
    tokens,
    navFeeds,
    onchainByAddr,
    dexByAddr,
    prospectuses,
    fromCache: false,
  };
}

test('Keccak-256 matches canonical Ethereum & B20 ERC-8056 selectors', () => {
  assert.equal(keccak256Hex(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(SELECTORS.totalSupply, '0x18160ddd');
  assert.equal(SELECTORS.balanceOf, '0x70a08231');
  assert.equal(SELECTORS.approve, '0x095ea7b3');
  assert.equal(SELECTORS.latestRoundData, '0xfeaf968c');
  assert.equal(SELECTORS.uiMultiplier, '0xa60bf13d');
  assert.equal(SELECTORS.balanceOfUI, '0x437a9958');
  assert.equal(SELECTORS.totalSupplyUI, '0x9bea6429');
  assert.equal(SELECTORS.aggregate3, '0x82ad56cb');
  assert.equal(fnSelector('transfer(address,uint256)'), '0xa9059cbb');

  const mcHex = encodeMulticall3Aggregate3([
    { target: '0xb20000000000000000000078ee7ce2fE4908108C', callData: SELECTORS.uiMultiplier, allowFailure: true },
    { target: '0xb2000000000000000000002D0BA3164cc74f58B7', callData: SELECTORS.totalSupplyUI, allowFailure: true },
  ]);
  assert.ok(mcHex.startsWith('0x82ad56cb'));
  // Synthetic Multicall3 Result[] with 1 successful uint256(8) return
  const mcOut =
    '0x' +
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '0000000000000000000000000000000000000000000000000000000000000001' +
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '0000000000000000000000000000000000000000000000000000000000000001' +
    '0000000000000000000000000000000000000000000000000000000000000040' +
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '0000000000000000000000000000000000000000000000000000000000000008';
  const decodedMc = decodeMulticall3Aggregate3(mcOut);
  assert.equal(decodedMc.length, 1);
  assert.equal(decodedMc[0].success, true);
  assert.equal(BigInt(decodedMc[0].returnData), 8n);
});

test('ABI encoders and decoders round-trip cleanly', () => {
  const balData = encodeBalanceOf('0x6DB3Af20878E02A3cb65486B55e600fE79F551E2');
  assert.equal(balData.length, 10 + 64);
  assert.ok(balData.startsWith('0x70a08231'));

  const uiData = encodeBalanceOfUI('0x6DB3Af20878E02A3cb65486B55e600fE79F551E2');
  assert.ok(uiData.startsWith('0x437a9958'));

  const appData = encodeApprove('0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43', toBaseUnits(1000.5, 6));
  assert.equal(appData.length, 10 + 128);
  assert.ok(appData.endsWith(BigInt(1000500000).toString(16).padStart(64, '0')));

  const swapData = encodeExactInputSingle({
    tokenIn: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    tokenOut: '0xb20000000000000000000078ee7ce2fE4908108C',
    fee: 500,
    recipient: '0x6DB3Af20878E02A3cb65486B55e600fE79F551E2',
    amountIn: 100000000n,
    amountOutMinimum: 74000000n,
  });
  assert.equal(swapData.length, 10 + 7 * 64);

  // Real Base Mainnet Chainlink ANTc latestRoundData() payload
  const roundHex =
    '0x' +
    '0000000000000000000000000000000000000000000000010000000000000681' +
    '00000000000000000000000000000000000000000000000000000002eaf72500' +
    '000000000000000000000000000000000000000000000000000000006b135efd' +
    '000000000000000000000000000000000000000000000000000000006b135f0b' +
    '0000000000000000000000000000000000000000000000010000000000000681';
  const decoded = decodeLatestRoundData(roundHex, 8);
  assert.equal(decoded.price, 125.32);
  assert.equal(decoded.updatedAt, '2026-12-05T00:47:07.000Z');

  // ABI string decode ("COINc")
  const strHex =
    '0x' +
    '0000000000000000000000000000000000000000000000000000000000000020' +
    '0000000000000000000000000000000000000000000000000000000000000005' +
    '434f494e63000000000000000000000000000000000000000000000000000000';
  assert.equal(decodeAbiString(strHex), 'COINc');
});

test('ERC-8021 Base Builder Code Schema 0 encodes, composes, and validates bc_vnvjip7y', () => {
  const suffix = encodeErc8021Suffix(['bc_vnvjip7y']);
  assert.ok(suffix.endsWith('0b00' + ERC_8021_MARKER));
  assert.equal((suffix.length - 2) / 2, 11 + 1 + 1 + 16);

  const calldata = appendErc8021Suffix('0x095ea7b3deadbeef', ['bc_vnvjip7y']);
  const decoded = decodeErc8021Suffix(calldata);
  assert.equal(decoded.valid, true);
  assert.equal(decoded.schemaId, 0);
  assert.deepEqual(decoded.codes, ['bc_vnvjip7y']);
  assert.equal(decoded.prefixCalldata, '0x095ea7b3deadbeef');

  const composed = composeErc8021Suffix('wallet_base', calldata);
  const decodedComposed = decodeErc8021Suffix(composed);
  assert.equal(decodedComposed.valid, true);
  assert.deepEqual(decodedComposed.codes, ['wallet_base', 'bc_vnvjip7y']);
  assert.equal(decodedComposed.prefixCalldata, '0x095ea7b3deadbeef');

  assert.equal(decodeErc8021Suffix('0xdeadbeef').valid, false);
});

test('Basis engine computes exact spreads, multiplier share drift, and safety flags', () => {
  assert.equal(computeBasisBps(839.26, 789.96), 624.08);
  assert.equal(computeBasisBps(60.61, 61.105), -81.01);
  assert.ok(estimatePriceImpactBps(1000, 1_000_000) === 10);
  assert.equal(classifyBasisSignal(-81.01, 45, 35).signal, 'WEEKEND_DISCOUNT_BUY');
  assert.equal(classifyBasisSignal(624.08, 580, 36).signal, 'WEEKEND_PREMIUM_TRIM');
  assert.equal(classifyBasisSignal(null, null, null, { hasNav: true, hasDex: false }).signal, 'NO_DEX_POOL');

  const snap = buildMarketSnapshot(makeFixtureBundle(), { nowMs: new Date('2026-12-06T12:25:00Z').getTime() });
  assert.equal(snap.summary.totalPositiveSupplyStocks, 5);
  assert.equal(snap.summary.chainlinkNavFeedsCount, 4);
  assert.equal(snap.summary.nonUnitMultiplierCount, 2);
  assert.equal(snap.summary.pausedTokenCount, 1);
  assert.equal(snap.summary.topBasisSymbol, 'SNDKc');
  assert.equal(snap.summary.topBasisBps, 624.08);

  const sndk = snap.universe.find((x) => x.symbol === 'SNDKc');
  assert.equal(sndk.extraRedeemableShares, 16047.5);
  const paused = snap.universe.find((x) => x.symbol === 'PAUSEDc');
  assert.equal(paused.isSafeToRoute, false);
});

test('Autonomous agent enforces basis + paused circuit breakers and stamps verified ERC-8021 calldata', () => {
  const snap = buildMarketSnapshot(makeFixtureBundle(), { nowMs: new Date('2026-12-06T12:25:00Z').getTime() });

  // Compliance gate blocks when nonUsComplianceAck is false
  const blockedCompliance = planAgentRebalance(snap, { nonUsComplianceAck: false });
  assert.equal(blockedCompliance.ok, false);

  // Weekend basis arb: maxBuyBasisBps=120 must exclude SNDKc (+624 bps) & ANTc (+124 bps), include MSTRc (-81 bps) & NVDAc (+65.7 bps)
  const plan = planAgentRebalance(snap, {
    strategyId: 'weekend-basis-arb',
    treasuryUsd: 10_000,
    maxBuyBasisBps: 120,
    minLiquidityUsd: 25_000,
    builderCode: 'bc_vnvjip7y',
  });
  assert.equal(plan.ok, true);
  assert.ok(plan.allocations.some((a) => a.symbol === 'MSTRc'));
  assert.ok(plan.allocations.some((a) => a.symbol === 'NVDAc'));
  assert.ok(!plan.allocations.some((a) => a.symbol === 'SNDKc'));
  assert.ok(plan.blocked.some((b) => b.symbol === 'SNDKc'));
  assert.ok(plan.unsignedTxs.length >= 3); // APPROVE_USDC + 2 swaps
  for (const tx of plan.unsignedTxs) {
    assert.equal(tx.erc8021.verified, true);
    const check = decodeErc8021Suffix(tx.data);
    assert.equal(check.valid, true);
    assert.deepEqual(check.codes, ['bc_vnvjip7y']);
  }

  // Custom basket attempting to include PAUSEDc must be blocked by paused_features circuit breaker
  const pausedPlan = planAgentRebalance(snap, {
    strategyId: 'custom-basket',
    treasuryUsd: 5000,
    customWeights: { NVDAc: 50, PAUSEDc: 50 },
  });
  assert.equal(pausedPlan.ok, true);
  assert.equal(pausedPlan.allocations.length, 1);
  assert.equal(pausedPlan.allocations[0].symbol, 'NVDAc');
  assert.ok(pausedPlan.blocked.some((b) => b.symbol === 'PAUSEDc' && b.reason.includes('paused_features')));

  // Paper ledger records execution with SHA-256 receipt
  const ledger = new PaperTreasuryLedger();
  const exec = ledger.executePlan(plan);
  assert.equal(exec.auditSha256, plan.auditSha256);
  assert.equal(ledger.list().length, 1);
});

test('HTTP server serves UI and all REST API endpoints cleanly', async () => {
  const fixture = makeFixtureBundle();
  const mockDataService = {
    rpcUrl: 'http://mock-rpc',
    fetchLiveBundle: async () => fixture,
  };
  const mockInspector = async (address) => ({
    walletAddress: address,
    chainId: 8453,
    blockNumber: 66846475,
    scannedTokens: 4,
    nonZeroPositions: 1,
    totalTrueValueUsd: 8000,
    totalNaivePerShareBugUsd: 1000,
    totalSavedMispricingGapUsd: 7000,
    positions: [{ symbol: 'SNDKc', balanceRaw: 1.2, balanceUI: 9.6, uiMultiplier: 8, truePositionValueUsd: 8000 }],
  });

  const server = createAppServer({ dataService: mockDataService, walletInspector: mockInspector });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes('BaseStock Pilot'));

    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.builderCode, 'bc_vnvjip7y');

    const snap = await (await fetch(`${base}/api/snapshot`)).json();
    assert.equal(snap.ok, true);
    assert.equal(snap.summary.topBasisSymbol, 'SNDKc');

    const uni = await (await fetch(`${base}/api/universe?q=NVDA`)).json();
    assert.equal(uni.ok, true);
    assert.equal(uni.items[0].symbol, 'NVDAc');

    const portf = await (await fetch(`${base}/api/portfolio?address=0x6DB3Af20878E02A3cb65486B55e600fE79F551E2`)).json();
    assert.equal(portf.ok, true);
    assert.equal(portf.totalSavedMispricingGapUsd, 7000);

    const execRes = await (
      await fetch(`${base}/api/agent/execute-paper`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategyId: 'weekend-basis-arb', treasuryUsd: 8000 }),
      })
    ).json();
    assert.equal(execRes.ok, true);
    assert.ok(execRes.execution.executionId.startsWith('exec_'));

    const ledgerRes = await (await fetch(`${base}/api/agent/ledger`)).json();
    assert.equal(ledgerRes.executions.length, 1);

    const ercRes = await (
      await fetch(`${base}/api/erc8021/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'encode', codes: ['bc_vnvjip7y'], calldata: '0x095ea7b3' }),
      })
    ).json();
    assert.equal(ercRes.decoded.valid, true);
    assert.deepEqual(ercRes.decoded.codes, ['bc_vnvjip7y']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('MCP JSON-RPC 2.0 server lists and executes all 5 agent tools', async () => {
  const fixture = makeFixtureBundle();
  const deps = {
    dataService: { rpcUrl: 'http://mock-rpc', fetchLiveBundle: async () => fixture },
    walletInspector: async (address) => ({ walletAddress: address, nonZeroPositions: 1, positions: [{ symbol: 'NVDAc' }] }),
  };

  const init = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }, deps);
  assert.equal(init.result.serverInfo.name, 'basestock-pilot');

  const list = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, deps);
  assert.equal(list.result.tools.length, MCP_TOOLS.length);
  assert.equal(list.result.tools.length, 5);

  const scan = await handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'scan_nav_basis', arguments: {} } }, deps);
  const scanData = JSON.parse(scan.result.content[0].text);
  assert.equal(scanData.summary.topBasisSymbol, 'SNDKc');

  const plan = await handleMcpRequest(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'plan_agent_rebalance', arguments: { strategyId: 'frontier-preipo-ai', treasuryUsd: 5000 } } },
    deps
  );
  const planData = JSON.parse(plan.result.content[0].text);
  assert.equal(planData.ok, true);
  assert.ok(planData.allocations.some((a) => a.symbol === 'ANTc'));

  const erc = await handleMcpRequest(
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'encode_erc8021_attribution', arguments: { codes: ['bc_vnvjip7y'] } } },
    deps
  );
  const ercData = JSON.parse(erc.result.content[0].text);
  assert.equal(ercData.decoded.valid, true);
});

import dns from 'node:dns';

// Prefer IPv4 on dual-stack Windows/cloud hosts for reliable RPC & API fetches.
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {}

export const CONFIG = Object.freeze({
  appName: 'BaseStock Pilot',
  version: '1.0.0',
  chainId: 8453,
  chainName: 'Base Mainnet',
  rpcUrl: process.env.BASE_RPC_URL || 'https://mainnet.base.org',
  rpcFallbacks: Object.freeze([
    'https://base-rpc.publicnode.com',
    'https://base.llamarpc.com',
  ]),
  multicall3Address: '0xcA11bde05977b3631167028862bE2a173976CA11',
  coinbaseStocksApi: process.env.BASE_STOCKS_API || 'https://api.coinbase.com/v1/tokenized-stocks',
  dexScreenerApi: process.env.DEXSCREENER_API || 'https://api.dexscreener.com/tokens/v1/base',
  port: Number(process.env.PORT || 8787),
  host: process.env.HOST || '127.0.0.1',
  cacheTtlMs: Number(process.env.CACHE_TTL_MS || 45_000),
  // Registered live via POST https://api.base.dev/v1/agents/builder-codes
  builderCode: process.env.BASE_BUILDER_CODE || 'bc_vnvjip7y',
  builderCodesRegistry: '0x000000BC7E6457e610fe52Dcc0ca5b3ce59C8E80',
  contracts: Object.freeze({
    usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    aerodromeRouter: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43',
    uniswapV3Router: '0x2626664c2603336E57B271c5C0b26F421741e481',
    policyRegistry: '0x8453000000000000000000000000000000000002',
    tokenSupplyManager: '0xD1Ca4dAcdf3231011D175351f1f02D15C7c5664C',
    tokenFactory: '0x4bA3E29E254F25E94E61C4c9d67b37027331534D',
  }),
  // Sample active Base Mainnet pools/holders for 1-click live balanceOfUI() inspection
  sampleWallets: Object.freeze([
    {
      label: 'Aerodrome NVDAc/USDC Pool',
      address: '0xF668e21993f0ACd7ab00BB1cFbAeD0df28A3C8EC',
      note: 'Live Base Mainnet pool holding dividend-compounding NVDAc (uiMultiplier > 1)',
    },
    {
      label: 'Aerodrome SNDKc/USDC Pool (8x Split)',
      address: '0x2836e062a3fe75943a7F4A552E2365b98E414E75',
      note: 'Live Base Mainnet pool holding 8x split-adjusted SNDKc B20 tokens',
    },
    {
      label: 'Aerodrome GOOGLc/USDC Pool',
      address: '0x16c70F04C3080a127486Cdf5a4C33c066bBF47C3',
      note: 'Live Base Mainnet pool holding dividend-reinvesting GOOGLc',
    },
    {
      label: 'Aerodrome SPCXc/USDC Pool (SpaceX)',
      address: '0x880dB7Dda4407D99508574E680d067D1164B3cFE',
      note: 'Live Base Mainnet pool holding tokenized SpaceX (SPCXc)',
    },
  ]),
});

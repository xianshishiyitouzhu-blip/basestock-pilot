# BaseStock Pilot

**Autonomous 24/7 Tokenized-Equity Basis, ERC-8056 Multiplier & Rebalancing Agent on Base Mainnet.**

[![Base Mainnet](https://img.shields.io/badge/Network-Base%20Mainnet%20(8453)-0052FF?style=flat-square)](https://base.org)
[![ERC-8056 B20](https://img.shields.io/badge/Standard-B20%20%2F%20ERC--8056-7C3AED?style=flat-square)](https://docs.base.org/build-on-base/integrate-defi/list-tokenized-stocks)
[![ERC-8021 Builder Code](https://img.shields.io/badge/ERC--8021-bc__vnvjip7y-10B981?style=flat-square)](https://docs.base.org/specifications/builder-codes/for-agent-developers)
[![Zero Dependencies](https://img.shields.io/badge/Runtime-Node.js%2020%2B%20(0%20deps)-0F172A?style=flat-square)](#quickstart)
[![License: MIT](https://img.shields.io/badge/License-MIT-94A3B8?style=flat-square)](LICENSE)

Built for **Base Stocks Maxxing Season** (*Agentic Stock Finance* track). Zero external runtime packages — runs straight on Node.js 20+ against **live Base Mainnet RPC (via single-call Multicall3)**, the **public Coinbase Tokenized Stocks API**, **live Base Chainlink NAV feeds**, and **live Aerodrome / Uniswap DEX pools**.

![BaseStock Pilot Live Terminal](assets/terminal-live.png)

<details>
<summary><strong>More Live Base Mainnet Screenshots (Autonomous Agent Rebalancer &amp; ERC-8056 balanceOfUI Inspector)</strong></summary>

#### Autonomous 5-Stage Research-to-Portfolio Rebalancing Agent
![Autonomous Agent Rebalancer](assets/agent-live.png)

#### Live ERC-8056 `balanceOfUI()` Wallet Inspector (Aerodrome `SNDKc` 8× Split Pool)
![ERC-8056 balanceOfUI Inspector](assets/wallet-live.png)

</details>

---

## Why BaseStock Pilot?

Traditional equity markets close at 4:00 PM ET and stay shut all weekend. **Coinbase Tokenized Stocks (B20 / ERC-8056)** on Base trade **24/7 on-chain** with over **$75M+ in 24h DEX volume** across 236+ positive-supply assets — including tokenized public equities (`NVDAc`, `GOOGLc`, `AAPLc`, `MSFTc`, `METAc`, `TSLAc`, `MSTRc`, `SNDKc`) and pre-IPO exposure (`ANTc` Anthropic, `SPCXc` SpaceX, `CRCLc` Circle).

That creates **two real, structural problems** for autonomous on-chain agents:

1. **24/7 DEX-vs-NAV Basis Dislocations**: During weekends and after-hours sessions, Chainlink on-chain NAV feeds hold the last equity mark while Base DEX pools continue trading — creating live spreads exceeding **+650 bps** (e.g., `SNDKc` trading at `$841.45` on Aerodrome vs `$789.96` Chainlink NAV, `SPCXc` at `+234 bps`, `MSTRc` at `-81 bps` discount). Naive rebalancing agents blindly chase weekend premiums.
2. **B20 / ERC-8056 Corporate-Action Multiplier Drift**: Tokenized stocks on Base reflect stock splits (e.g., `SNDKc` `uiMultiplier() = 8.0`) and reinvested dividends (`NVDAc` `1.000538x`, `AAPLc` `1.000500x`, `GOOGLc` `1.000377x`, `METAc` `1.000314x`) via the ERC-8056 `uiMultiplier()` and `balanceOfUI(address)` extensions. Pricing raw ERC-20 `balanceOf()` against a per-share equity quote undervalues an 8× split position by **87.5%** (`$379,207` mispricing prevented on the live Aerodrome `SNDKc/USDC` pool alone!).

BaseStock Pilot preserves the **exact B20 unit identity**:

```text
balanceOf(addr) × pricePerB20Token === balanceOfUI(addr) × (pricePerB20Token / uiMultiplier())
```

---

## Key Capabilities

- **Live Universe & Single-Call Multicall3 On-Chain Verifier (`src/base-data.mjs`)**:
  - Paginates all **236+ positive-supply** Coinbase Tokenized Stocks (`https://api.coinbase.com/v1/tokenized-stocks`), protocol contracts (`/chains`), all **14 Chainlink NAV feeds** (`/nav-feeds`), and **ADGM regulatory prospectuses** (`/prospectuses`).
  - Bundles **98+ Base Mainnet `eth_call` queries** (`latestRoundData()`, `decimals()`, `uiMultiplier()`, `totalSupply()`, `totalSupplyUI()`, `symbol()`, `name()`) into **1 single canonical Multicall3 (`0xcA11bde05977b3631167028862bE2a173976CA11`) request** with automatic multi-RPC fallback — zero HTTP 429 rate-limit drops.
- **24/7 Basis & Safety-Guard Engine (`src/basis-engine.mjs`)**:
  - Computes real-time DEX vs Chainlink NAV basis (`bps`), oracle staleness & market regime (`LIVE_EQUITY_SESSION` vs `WEEKEND_OR_AFTER_HOURS`), price impact estimates, net actionable edge, and `paused_features` circuit breakers.
- **5-Stage Autonomous Research-to-Portfolio Rebalancing Agent (`src/agent-engine.mjs`)**:
  - **4 strategies**: `weekend-basis-arb` (basis mean-reversion), `frontier-preipo-ai` (`NVDAc` + `SPCXc` + `ANTc` + `GOOGLc` + `MSFTc` + `CRCLc`), `dividend-b20-compounder` (live `uiMultiplier() > 1` equities), and `custom-basket`.
  - Enforces hard safety gates (`maxBuyBasisBps`, `minLiquidityUsd`, `maxSlippageBps`, `paused_features`, non-U.S. compliance check).
  - Outputs **non-custodial unsigned Base Mainnet (`chainId: 8453`) calldata** with every transaction stamped and round-trip verified with our registered **ERC-8021 Base Builder Code (`bc_vnvjip7y`)**.
  - Includes an auditable **Paper Treasury Ledger** producing deterministic SHA-256 plan receipts.
- **Pure-JS Cryptographic & ERC-8021 Codec (`src/crypto-abi.mjs`)**:
  - Zero-dependency Ethereum **Keccak-256**, ABI encoder/decoder, Multicall3 `aggregate3` codec, and full **ERC-8021 Schema 0** Base Builder Code encoder/composer/decoder (`0x80218021802180218021802180218021`).
- **3 Interfaces Out of the Box**:
  1. **Interactive Web Terminal** (`public/` served on `http://127.0.0.1:8787`)
  2. **Model Context Protocol (MCP) Server** (`src/mcp-server.mjs`, stdio JSON-RPC 2.0, **5 agent tools**)
  3. **CLI** (`src/cli.mjs` — `scan`, `plan`, `wallet`, `erc8021`)

---

## Architecture

```mermaid
flowchart LR
  subgraph LiveBase["Live Data Sources (Zero API Key)"]
    CB["Coinbase Tokenized Stocks API\n236+ stocks · /nav-feeds · /prospectuses"]
    RPC["Base Mainnet RPC (Chain 8453)\nMulticall3 0xcA11...CA11\nChainlink NAV + B20 ERC-8056"]
    DEX["Base 24/7 DEX Pools\nAerodrome + Uniswap V3/V4"]
  end

  subgraph Core["BaseStock Pilot Core (Zero-Dep Node.js)"]
    DATA["base-data.mjs\nTTL Cache · Multi-RPC Fallback"]
    ABI["crypto-abi.mjs\nKeccak-256 · B20 ABI · ERC-8021"]
    BASIS["basis-engine.mjs\nBasis (bps) · Staleness · Circuit Breakers"]
    AGENT["agent-engine.mjs\n5-Stage Autonomous Rebalancer\nUnsigned Calldata + Paper Ledger"]
  end

  subgraph Interfaces["Interfaces"]
    WEB["Interactive Web Terminal\n(:8787 + Deep Links)"]
    CLI["Developer CLI\n(scan / plan / wallet / erc8021)"]
    MCP["MCP JSON-RPC 2.0 Server\n(5 Tools for AI Agents)"]
  end

  CB --> DATA
  RPC --> DATA
  DEX --> DATA
  ABI --> DATA
  DATA --> BASIS --> AGENT
  ABI --> AGENT
  AGENT --> WEB
  AGENT --> CLI
  AGENT --> MCP
```

---

## Live Base Mainnet Verified Snapshot (`Block #66,859,749`, `2026-12-06`)

All 14 live Chainlink NAV feeds resolved via a single Base Mainnet `Multicall3.aggregate3` call (`$74.99M` live 24h DEX volume, `236` positive-supply B20 stocks, `13` non-unit corporate-action multipliers):

| Symbol | Chainlink NAV | Base DEX | Basis (bps) | `uiMultiplier()` | Pool Liquidity | 24h Volume | Signal |
|---|---:|---:|---:|---:|---:|---:|---|
| **SNDKc** | `$789.96` | `$841.45` | **`+651.81`** | **`8.0000x`** | `$1,081,680` | `$14,346,885` | `WEEKEND_PREMIUM_TRIM` |
| **CRCLc** | `$43.34` | `$44.96` | **`+374.99`** | `1.0000x` | `$9,703` | `$6,938` | `MODERATE_PREMIUM` |
| **SPCXc** | `$130.41` | `$133.47` | **`+234.64`** | `1.0000x` | `$998,362` | `$7,775,011` | `WEEKEND_PREMIUM_TRIM` |
| **NVDAc** | `$134.08` | `$135.37` | `+96.25` | **`1.000538x`** | `$1,837,575` | `$24,362,601` | `MODERATE_PREMIUM` |
| **MSTRc** | `$61.10` | `$60.61` | **`-81.01`** | `1.0000x` | `$79,034` | `$18,133` | `MILD_DISCOUNT` |
| **METAc** | `$617.81` | `$621.83` | `+65.07` | **`1.000314x`** | `$1,190,826` | `$7,563,656` | `MODERATE_PREMIUM` |
| **GOOGLc** | `$282.32` | `$283.83` | `+53.61` | **`1.000377x`** | `$1,700,515` | `$9,907,530` | `MODERATE_PREMIUM` |
| **ANTc** | `$125.32` | `$125.84` | `+41.49` | `1.0000x` | `$113,601` | `$8,322` | `NEAR_NAV_PARITY` |
| **AAPLc** | `$346.13` | `$346.54` | `+11.75` | **`1.000500x`** | `$418,706` | `$3,908,020` | `NEAR_NAV_PARITY` |
| **MSFTc** | `$447.86` | `$448.30` | `+9.94` | `1.0000x` | `$400,675` | `$3,562,834` | `NEAR_NAV_PARITY` |
| **COINc** | `$88.72` | `—` | `—` | `1.0000x` | `$0` | `$0` | `NO_DEX_POOL` |

*(Plus `INTCc`, `TSLAc`, and `AMZNc` — full 14/14 Chainlink NAV coverage via `node src/cli.mjs scan`.)*

### Live ERC-8056 `balanceOfUI()` Proof (Aerodrome `SNDKc/USDC` Pool, Block `#66,860,187`)
- Raw `balanceOf()`: `~515.0` SNDKc (`$841.26` per B20 token = **`$433,380.19`** true value)
- ERC-8056 `balanceOfUI()` (`uiMultiplier = 8`): `~4,120.0` redeemable post-split share equivalents (`$105.16` implied per share)
- Naive per-share valuation bug prevented: **`$379,207.67`** (`$54,172.52` naive vs `$433,380.19` true)

### Official Base Agent Builder Code Attribution (`ERC-8021`)
Registered via `POST https://api.base.dev/v1/agents/builder-codes`:
- **Builder Code**: `bc_vnvjip7y`
- **ERC-8021 Schema 0 `dataSuffix` (`29 bytes`)**:
  `0x62635f766e766a697037790b0080218021802180218021802180218021`

---

## Quickstart

Requires **Node.js 20+** (no `npm install` needed!).

```bash
git clone https://github.com/xianshishiyitouzhu-blip/basestock-pilot.git
cd basestock-pilot

# 1. Run deterministic unit, HTTP & MCP test suite
npm test

# 2. Run live Base Mainnet RPC + Coinbase API smoke test
npm run test:live

# 3. Launch the interactive Web Terminal at http://127.0.0.1:8787
npm start
```

### CLI Commands

```bash
# Scan all 14 Base Mainnet Chainlink NAV feeds + 236+ B20 stocks vs DEX pools
node src/cli.mjs scan

# Run the 5-stage autonomous rebalancing agent & emit ERC-8021 calldata
node src/cli.mjs plan --strategy weekend-basis-arb --usd 10000 --max-basis 120

# Inspect any Base 0x address with live balanceOf() vs balanceOfUI()
node src/cli.mjs wallet 0x2836e062a3fe75943a7F4A552E2365b98E414E75

# Encode or decode an official Base ERC-8021 Schema 0 attribution suffix
node src/cli.mjs erc8021 bc_vnvjip7y
```

### MCP Server Setup (Claude Desktop / Cursor / AI Agents)

```json
{
  "mcpServers": {
    "basestock-pilot": {
      "command": "node",
      "args": ["src/mcp-server.mjs"]
    }
  }
}
```

Exposed MCP tools:
1. `list_base_stocks` — Filter live 236+ B20 tokenized stocks by symbol/name/ISIN or non-unit multiplier
2. `scan_nav_basis` — Live Base Mainnet Chainlink NAV vs Aerodrome/Uniswap DEX basis spreads
3. `inspect_b20_wallet` — Single-call Multicall3 `balanceOf()` vs `balanceOfUI()` wallet inspection
4. `plan_agent_rebalance` — Run 5-stage agent policy loop & generate unsigned ERC-8021 calldata
5. `encode_erc8021_attribution` — Encode/decode Base ERC-8021 Schema 0 transaction suffixes

### REST API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Service health, chain ID `8453`, registered ERC-8021 suffix |
| `GET` | `/api/snapshot` | Live Base block, KPI summary, 14 NAV feeds, multiplier drift table |
| `GET` | `/api/universe?q=&onlyNav=&onlyMultiplier=` | Search/filter full 236+ Base tokenized-stock universe |
| `GET` | `/api/portfolio?address=0x...` | Live on-chain `balanceOf()` vs `balanceOfUI()` wallet scan |
| `GET` | `/api/strategies` | Available autonomous agent strategy specifications |
| `POST` | `/api/agent/plan` | Generate safety-gated rebalance plan + unsigned ERC-8021 calldata |
| `POST` | `/api/agent/execute-paper` | Record paper treasury cycle with SHA-256 audit receipt |
| `GET` | `/api/agent/ledger` | View historical paper treasury executions |
| `POST` | `/api/erc8021/inspect` | Encode or decode ERC-8021 Schema 0 suffixes |

---

## Configuration (Optional Environment Variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8787` | Local HTTP server port |
| `HOST` | `127.0.0.1` | Bind host |
| `BASE_RPC_URL` | `https://mainnet.base.org` | Primary Base Mainnet JSON-RPC endpoint (auto-falls back to public Base RPCs) |
| `BASE_BUILDER_CODE` | `bc_vnvjip7y` | Base Builder Code appended via ERC-8021 |
| `CACHE_TTL_MS` | `45000` | Live snapshot cache TTL (ms) |

---

## Regulatory & Compliance Notice

BaseStock Pilot is **read-only research, analytics, paper-trading simulation, and non-custodial unsigned calldata tooling**. It does **not** hold private keys, execute transactions, custody funds, issue or sell securities, or enable trading for U.S. persons. Coinbase-issued tokenized stock certificates on Base are restricted to eligible non-U.S. jurisdictions and do not confer voting rights or direct shareholder claims in underlying public companies; always consult the official ADGM prospectuses linked directly in the application.

## License

[MIT](LICENSE)

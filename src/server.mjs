import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_STRATEGIES, PaperTreasuryLedger, planAgentRebalance } from './agent-engine.mjs';
import { BaseDataService, inspectWalletB20Positions } from './base-data.mjs';
import { buildMarketSnapshot } from './basis-engine.mjs';
import { CONFIG } from './config.mjs';
import { appendErc8021Suffix, decodeErc8021Suffix, encodeErc8021Suffix, isValidAddress } from './crypto-abi.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HERE, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 256_000) {
  let total = 0;
  const chunks = [];
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Request payload too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function serveStatic(reqPath, res) {
  const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, rel);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(resolved).pipe(res);
}

export function createAppServer({
  dataService = new BaseDataService(),
  ledger = new PaperTreasuryLedger(),
  walletInspector = inspectWalletB20Positions,
} = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = url.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          app: CONFIG.appName,
          version: CONFIG.version,
          chainId: CONFIG.chainId,
          chainName: CONFIG.chainName,
          builderCode: CONFIG.builderCode,
          erc8021Suffix: encodeErc8021Suffix([CONFIG.builderCode]),
          timestamp: new Date().toISOString(),
        });
      }

      if (req.method === 'GET' && pathname === '/api/strategies') {
        return sendJson(res, 200, {
          ok: true,
          builderCode: CONFIG.builderCode,
          sampleWallets: CONFIG.sampleWallets,
          strategies: Object.values(AGENT_STRATEGIES),
        });
      }

      if (req.method === 'GET' && pathname === '/api/snapshot') {
        const force = url.searchParams.get('force') === '1';
        const tradeUsd = Number(url.searchParams.get('tradeUsd') || 1000);
        const bundle = await dataService.fetchLiveBundle({ force });
        const snapshot = buildMarketSnapshot(bundle, { referenceTradeUsd: tradeUsd });
        return sendJson(res, 200, {
          ok: true,
          builderCode: CONFIG.builderCode,
          erc8021Suffix: encodeErc8021Suffix([CONFIG.builderCode]),
          sampleWallets: CONFIG.sampleWallets,
          ...snapshot,
          // Keep full universe count in summary; return top 60 sorted by liquidity/NAV to keep browser payload snappy
          universePreview: snapshot.universe
            .slice()
            .sort((a, b) => (b.volume24hUsd - a.volume24hUsd) || (b.liquidityUsd - a.liquidityUsd) || (b.totalSupplyRaw - a.totalSupplyRaw))
            .slice(0, 60),
          universe: undefined,
        });
      }

      if (req.method === 'GET' && pathname === '/api/universe') {
        const bundle = await dataService.fetchLiveBundle();
        const snapshot = buildMarketSnapshot(bundle);
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const onlyNav = url.searchParams.get('onlyNav') === '1';
        const onlyMult = url.searchParams.get('onlyMultiplier') === '1';
        const limit = Math.max(1, Math.min(300, Number(url.searchParams.get('limit') || 100)));

        let items = snapshot.universe;
        if (q) {
          items = items.filter(
            (r) =>
              r.symbol.toLowerCase().includes(q) ||
              r.name.toLowerCase().includes(q) ||
              (r.isin || '').toLowerCase().includes(q) ||
              r.contractAddress.toLowerCase().includes(q)
          );
        }
        if (onlyNav) items = items.filter((r) => r.hasNavFeed);
        if (onlyMult) items = items.filter((r) => Math.abs(r.multiplier - 1) > 1e-9);
        items = items
          .slice()
          .sort((a, b) => (b.volume24hUsd - a.volume24hUsd) || (b.liquidityUsd - a.liquidityUsd) || (b.totalSupplyRaw - a.totalSupplyRaw));

        return sendJson(res, 200, {
          ok: true,
          totalMatched: items.length,
          items: items.slice(0, limit),
        });
      }

      if (req.method === 'GET' && pathname === '/api/portfolio') {
        const address = (url.searchParams.get('address') || '').trim();
        if (!isValidAddress(address)) {
          return sendJson(res, 400, { ok: false, error: 'Provide a valid 0x Base address via ?address=0x...' });
        }
        const bundle = await dataService.fetchLiveBundle();
        const snapshot = buildMarketSnapshot(bundle);
        // Prioritize all NAV-feed, multiplier != 1, and high-liquidity stocks
        const prioritized = [
          ...snapshot.navFeedAssets,
          ...snapshot.multiplierAssets,
          ...snapshot.liquidDexAssets,
        ];
        const dedup = [];
        const seen = new Set();
        for (const item of prioritized) {
          const k = item.contractAddress.toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            dedup.push(item);
          }
        }
        const report = await walletInspector(address, dedup, dataService.rpcUrl);
        return sendJson(res, 200, { ok: true, ...report });
      }

      if (req.method === 'POST' && pathname === '/api/agent/plan') {
        const body = await readJsonBody(req);
        const bundle = await dataService.fetchLiveBundle();
        const snapshot = buildMarketSnapshot(bundle, { referenceTradeUsd: Number(body.treasuryUsd || 1000) / 4 });
        const plan = planAgentRebalance(snapshot, body);
        return sendJson(res, plan.ok ? 200 : 400, plan);
      }

      if (req.method === 'POST' && pathname === '/api/agent/execute-paper') {
        const body = await readJsonBody(req);
        const bundle = await dataService.fetchLiveBundle();
        const snapshot = buildMarketSnapshot(bundle, { referenceTradeUsd: Number(body.treasuryUsd || 1000) / 4 });
        const plan = planAgentRebalance(snapshot, body);
        if (!plan.ok) return sendJson(res, 400, plan);
        const execution = ledger.executePlan(plan);
        return sendJson(res, 200, { ok: true, plan, execution });
      }

      if (req.method === 'GET' && pathname === '/api/agent/ledger') {
        return sendJson(res, 200, { ok: true, executions: ledger.list() });
      }

      if (req.method === 'POST' && pathname === '/api/erc8021/inspect') {
        const body = await readJsonBody(req);
        if (body.mode === 'decode' || body.hex) {
          const decoded = decodeErc8021Suffix(body.hex || '');
          return sendJson(res, 200, { ok: true, mode: 'decode', decoded });
        }
        const codes = body.codes || [body.code || CONFIG.builderCode];
        const baseCalldata = body.calldata || '0x095ea7b3';
        const suffixHex = encodeErc8021Suffix(codes);
        const fullCalldata = appendErc8021Suffix(baseCalldata, codes);
        const decoded = decodeErc8021Suffix(fullCalldata);
        return sendJson(res, 200, {
          ok: true,
          mode: 'encode',
          codes: Array.isArray(codes) ? codes : [codes],
          suffixHex,
          fullCalldata,
          decoded,
        });
      }

      if (req.method === 'GET') {
        return serveStatic(pathname, res);
      }

      return sendJson(res, 404, { ok: false, error: `Unknown endpoint ${req.method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'Internal server error' });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createAppServer();
  server.listen(CONFIG.port, CONFIG.host, () => {
    console.log(
      `[BaseStock Pilot] Live on http://${CONFIG.host}:${CONFIG.port} | chainId=${CONFIG.chainId} | builderCode=${CONFIG.builderCode}`
    );
  });
}

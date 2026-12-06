const state = {
  snapshot: null,
  strategies: [],
  selectedStrategy: 'weekend-basis-arb',
  lastPlan: null,
};

const $ = (id) => document.getElementById(id);

function fmtUsd(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '—';
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function fmtCompactUsd(n) {
  if (!n) return '$0';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Number(n).toFixed(0)}`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function basisPill(bps) {
  if (bps === null || bps === undefined) return '<span class="pill pill-blue">NO NAV</span>';
  const sign = bps >= 0 ? '+' : '';
  const cls = bps <= -30 ? 'pill-green' : bps >= 150 ? 'pill-red' : bps >= 60 ? 'pill-amber' : 'pill-blue';
  return `<span class="pill ${cls}">${sign}${bps.toFixed(1)} bps</span>`;
}

function signalPill(sig) {
  const cls = sig.includes('DISCOUNT')
    ? 'pill-green'
    : sig.includes('PREMIUM_TRIM')
    ? 'pill-red'
    : sig.includes('PARITY')
    ? 'pill-blue'
    : 'pill-amber';
  return `<span class="pill ${cls}">${escapeHtml(sig)}</span>`;
}

async function fetchJson(url, opts) {
  const r = await fetch(url, opts);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

function renderKpis(snap) {
  const s = snap.summary;
  $('statusText').textContent = `Base #${(snap.blockNumber || 0).toLocaleString()} • Live ${new Date(snap.fetchedAt).toLocaleTimeString()}`;
  $('builderCodeText').textContent = snap.builderCode || 'bc_vnvjip7y';
  $('kpiStocks').textContent = s.totalPositiveSupplyStocks.toLocaleString();
  $('kpiStocksSub').textContent = `${s.totalTrackedUniverse} tracked incl. NAV feeds`;
  $('kpiNavFeeds').textContent = s.chainlinkNavFeedsCount;
  $('kpiTopBasis').textContent =
    s.topBasisSymbol && s.topBasisBps !== null
      ? `${s.topBasisSymbol} ${s.topBasisBps >= 0 ? '+' : ''}${s.topBasisBps} bps`
      : '—';
  $('kpiTopBasisSub').textContent = 'Live Aerodrome/Uniswap vs Chainlink NAV';
  $('kpiVolume').textContent = fmtCompactUsd(s.totalDexVolume24hUsd);
  $('kpiLiqSub').textContent = `Liquidity: ${fmtCompactUsd(s.totalDexLiquidityUsd)} across ${s.activeDexPoolsCount} pools`;
  $('kpiMults').textContent = s.nonUnitMultiplierCount;
  $('kpiSafety').textContent = s.pausedTokenCount === 0 ? 'ALL CLEAR' : `${s.pausedTokenCount} PAUSED`;
}

function renderScannerTable(rows) {
  const tbody = $('scannerBody');
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="loading-cell">No matching Base tokenized stocks found.</td></tr>';
    return;
  }
  tbody.innerHTML = rows
    .map((r) => {
      const multBadge =
        Math.abs(r.multiplier - 1) > 1e-9
          ? `<span class="pill pill-purple">${r.multiplier.toFixed(4)}x</span><div class="small muted">+${r.extraRedeemableShares.toFixed(2)} UI shares</div>`
          : `<span class="muted">1.0000x</span>`;
      const regimeBadge =
        r.marketRegime === 'WEEKEND_OR_AFTER_HOURS'
          ? `<span class="pill pill-amber">24/7 (${r.navAgeHours}h NAV)</span>`
          : r.marketRegime === 'LIVE_EQUITY_SESSION'
          ? `<span class="pill pill-green">LIVE (${r.navAgeHours}h)</span>`
          : `<span class="muted">—</span>`;
      return `<tr>
        <td>
          <div class="asset-cell">
            ${r.iconUrl ? `<img class="asset-icon" src="${escapeHtml(r.iconUrl)}" alt="" loading="lazy" />` : '<div class="asset-icon"></div>'}
            <div>
              <div class="asset-sym">${escapeHtml(r.symbol)}</div>
              <div class="asset-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</div>
            </div>
          </div>
        </td>
        <td>${fmtUsd(r.navPriceUsd, 2)}<div class="small muted">${escapeHtml(r.navSource || '—')}</div></td>
        <td>${fmtUsd(r.dexPriceUsd, 2)}<div class="small muted">${escapeHtml(r.dexId || '—')}</div></td>
        <td>${basisPill(r.basisBps)}</td>
        <td>${regimeBadge}</td>
        <td>${multBadge}</td>
        <td>${fmtCompactUsd(r.liquidityUsd)}<div class="small muted">Vol ${fmtCompactUsd(r.volume24hUsd)}</div></td>
        <td>${signalPill(r.signal)}</td>
        <td>
          <a class="link-btn" href="${escapeHtml(r.basescanUrl)}" target="_blank" rel="noreferrer">Basescan</a>
          ${r.prospectusUrl ? `<a class="link-btn" href="${escapeHtml(r.prospectusUrl)}" target="_blank" rel="noreferrer">ADGM PDF</a>` : ''}
        </td>
      </tr>`;
    })
    .join('');
}

async function applyScannerFilters() {
  if (!state.snapshot) return;
  const q = $('scannerSearch').value.trim();
  const navOnly = $('filterNavOnly').checked;
  const multOnly = $('filterMultOnly').checked;

  if (q || (!navOnly && !multOnly)) {
    const qs = new URLSearchParams({ limit: '80' });
    if (q) qs.set('q', q);
    if (navOnly) qs.set('onlyNav', '1');
    if (multOnly) qs.set('onlyMultiplier', '1');
    const res = await fetchJson(`/api/universe?${qs.toString()}`);
    renderScannerTable(res.items);
    return;
  }
  let rows = navOnly ? state.snapshot.navFeedAssets : state.snapshot.universePreview || [];
  if (multOnly) rows = rows.filter((r) => Math.abs(r.multiplier - 1) > 1e-9);
  renderScannerTable(rows);
}

function renderStrategies() {
  $('strategyCards').innerHTML = state.strategies
    .map((s) => {
      const sel = s.id === state.selectedStrategy ? 'selected' : '';
      return `<article class="strategy-card ${sel}" data-strategy="${escapeHtml(s.id)}">
        <span class="pill pill-blue">${escapeHtml(s.track)}</span>
        <h4>${escapeHtml(s.name)}</h4>
        <p>${escapeHtml(s.description)}</p>
      </article>`;
    })
    .join('');

  document.querySelectorAll('.strategy-card').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedStrategy = el.dataset.strategy;
      const found = state.strategies.find((x) => x.id === state.selectedStrategy);
      if (found) {
        $('maxBuyBasisBps').value = found.defaultMaxBuyBasisBps;
        $('minLiquidityUsd').value = found.defaultMinLiquidityUsd;
        $('maxSlippageBps').value = found.defaultMaxSlippageBps;
      }
      $('customBasketWrap').style.display = state.selectedStrategy === 'custom-basket' ? 'flex' : 'none';
      renderStrategies();
    });
  });
}

function buildAgentRequest() {
  const req = {
    strategyId: state.selectedStrategy,
    treasuryUsd: Number($('treasuryUsd').value || 10000),
    maxBuyBasisBps: Number($('maxBuyBasisBps').value || 120),
    minLiquidityUsd: Number($('minLiquidityUsd').value || 25000),
    maxSlippageBps: Number($('maxSlippageBps').value || 100),
    recipient: $('recipientAddr').value.trim(),
    nonUsComplianceAck: true,
  };
  if (state.selectedStrategy === 'custom-basket') {
    const map = {};
    for (const part of $('customBasketInput').value.split(',')) {
      const [sym, w] = part.split(':').map((x) => x.trim());
      if (sym && Number(w) > 0) map[sym] = Number(w);
    }
    req.customWeights = map;
  }
  return req;
}

function renderAgentPlan(plan) {
  state.lastPlan = plan;
  $('agentResult').style.display = 'block';
  $('planBuilderCode').textContent = plan.builderCode;
  $('planMeta').textContent = `Plan ${plan.planId} • Weighted Basis ${plan.metrics.weightedBasisBps >= 0 ? '+' : ''}${plan.metrics.weightedBasisBps} bps • SHA-256 ${plan.auditSha256.slice(0, 14)}…`;

  $('allocationBars').innerHTML = plan.allocations.length
    ? plan.allocations
        .map(
          (a) => `<div class="alloc-row">
            <div class="alloc-top">
              <span><strong>${escapeHtml(a.symbol)}</strong> (${a.targetWeightPct}%) • ${fmtUsd(a.targetUsd)}</span>
              <span>${a.estRawTokens.toFixed(4)} B20 &rarr; <strong>${a.estShareEquivalentsUI.toFixed(4)} UI shares</strong> ${a.basisBps !== null ? `(${a.basisBps >= 0 ? '+' : ''}${a.basisBps} bps)` : ''}</span>
            </div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, a.targetWeightPct)}%"></div></div>
          </div>`
        )
        .join('')
    : '<p class="muted">All candidate stocks were gated out by your current risk limits. Relax Max Buy Basis or Min Liquidity to generate allocations.</p>';

  $('blockedBox').innerHTML = plan.blocked.length
    ? `<strong>Safety Circuit-Breaker Exclusions (${plan.blocked.length})</strong>` +
      plan.blocked
        .map((b) => `<div class="blocked-item"><strong>${escapeHtml(b.symbol)}</strong>: ${escapeHtml(b.reason)}</div>`)
        .join('')
    : '';

  $('traceList').innerHTML = plan.trace.map((t) => `<li>${escapeHtml(t)}</li>`).join('');

  $('txList').innerHTML = plan.unsignedTxs
    .map(
      (tx) => `<div class="tx-card">
        <div class="tx-head">
          <div><strong>${escapeHtml(tx.step)}</strong> • ${escapeHtml(tx.venue)} • ${fmtUsd(tx.amountInUsdc)}</div>
          <span class="pill pill-green">ERC-8021 ${escapeHtml(tx.erc8021.builderCode)} VERIFIED (${tx.erc8021.suffixBytes}B)</span>
        </div>
        <div class="small muted mono">to: ${escapeHtml(tx.to)} | chainId: ${tx.chainId}</div>
        <div class="tx-data mono">${escapeHtml(tx.data)}</div>
      </div>`
    )
    .join('');
}

async function renderLedger() {
  const res = await fetchJson('/api/agent/ledger');
  if (!res.executions.length) {
    $('ledgerList').innerHTML = 'No paper rebalance cycles executed yet. Click "Execute Paper Treasury Cycle" above.';
    return;
  }
  $('ledgerList').innerHTML = res.executions
    .map(
      (ex) => `<div class="tx-card" style="margin-top:8px">
        <div class="tx-head">
          <div><strong>${escapeHtml(ex.executionId)}</strong> • ${escapeHtml(ex.strategyName)} • ${fmtUsd(ex.treasuryUsd)}</div>
          <span class="pill pill-blue">Block #${ex.blockNumber ?? '—'} • ${ex.positionsCount} positions</span>
        </div>
        <div class="small muted mono">SHA-256: ${escapeHtml(ex.auditSha256)} | Builder Code: ${escapeHtml(ex.builderCode)} | Weighted Basis: ${ex.weightedBasisBps} bps</div>
      </div>`
    )
    .join('');
}

async function inspectWallet(address) {
  $('walletInput').value = address;
  $('walletResult').innerHTML = '<p class="muted">Querying live Base Mainnet RPC <code>balanceOf()</code> &amp; <code>balanceOfUI()</code>...</p>';
  try {
    const res = await fetchJson(`/api/portfolio?address=${encodeURIComponent(address)}`);
    if (!res.positions.length) {
      $('walletResult').innerHTML = `<p class="muted">Scanned ${res.scannedTokens} top Base B20 stocks at Block #${res.blockNumber}: 0 non-zero balances found for <code>${escapeHtml(res.walletAddress)}</code>.</p>`;
      return;
    }
    $('walletResult').innerHTML = `
      <div class="controls-row" style="justify-content:space-between;margin-bottom:10px">
        <div><strong>${escapeHtml(res.walletAddress)}</strong> <span class="muted small">(Block #${res.blockNumber?.toLocaleString()})</span></div>
        <div>
          <span class="pill pill-green">True Value: ${fmtUsd(res.totalTrueValueUsd)}</span>
          <span class="pill pill-amber">Naive Per-Share Bug: ${fmtUsd(res.totalNaivePerShareBugUsd)}</span>
          <span class="pill pill-purple">Mispricing Prevented: ${fmtUsd(res.totalSavedMispricingGapUsd)}</span>
        </div>
      </div>
      <div class="small muted" style="margin-bottom:8px">Exact B20 identity: <code>balanceOf() × pricePerB20 === balanceOfUI() × (pricePerB20 / uiMultiplier)</code></div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Stock</th><th>Raw balanceOf()</th><th>ERC-8056 balanceOfUI()</th><th>uiMultiplier()</th><th>Implied $/Share</th><th>True Position USD</th><th>Basescan</th></tr>
          </thead>
          <tbody>
            ${res.positions
              .map(
                (p) => `<tr>
                  <td><strong>${escapeHtml(p.symbol)}</strong><div class="small muted">${escapeHtml(p.name)}</div></td>
                  <td>${p.balanceRaw.toLocaleString()}</td>
                  <td><strong>${p.balanceUI.toLocaleString()}</strong><div class="small muted">+${p.extraShareEquivalents.toLocaleString()} extra shares</div></td>
                  <td><span class="pill ${Math.abs(p.uiMultiplier - 1) > 1e-9 ? 'pill-purple' : 'pill-blue'}">${p.uiMultiplier.toFixed(6)}x</span></td>
                  <td>${fmtUsd(p.impliedPricePerShareUsd)}<div class="small muted">B20: ${fmtUsd(p.pricePerB20Usd)}</div></td>
                  <td><strong>${fmtUsd(p.truePositionValueUsd)}</strong></td>
                  <td><a class="link-btn" href="${escapeHtml(p.basescanUrl)}" target="_blank" rel="noreferrer">View</a></td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) {
    $('walletResult').innerHTML = `<p style="color:#fca5a5">Error: ${escapeHtml(err.message)}</p>`;
  }
}

async function loadAll(force = false) {
  $('statusText').textContent = 'Syncing Base Mainnet...';
  const [snap, stratRes] = await Promise.all([
    fetchJson(`/api/snapshot${force ? '?force=1' : ''}`),
    fetchJson('/api/strategies'),
  ]);
  state.snapshot = snap;
  state.strategies = stratRes.strategies;
  renderKpis(snap);
  renderStrategies();
  await applyScannerFilters();

  $('sampleWalletChips').innerHTML = (snap.sampleWallets || [])
    .map(
      (w) => `<button class="chip" type="button" data-addr="${escapeHtml(w.address)}" title="${escapeHtml(w.note)}">${escapeHtml(w.label)}</button>`
    )
    .join('');
  document.querySelectorAll('.chip').forEach((el) => {
    el.addEventListener('click', () => inspectWallet(el.dataset.addr));
  });

  await renderLedger();
}

// Tabs & event bindings
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

$('refreshBtn').addEventListener('click', () => loadAll(true));
$('scannerSearch').addEventListener('input', () => applyScannerFilters());
$('filterNavOnly').addEventListener('change', () => applyScannerFilters());
$('filterMultOnly').addEventListener('change', () => applyScannerFilters());

$('runPlanBtn').addEventListener('click', async () => {
  try {
    const plan = await fetchJson('/api/agent/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAgentRequest()),
    });
    renderAgentPlan(plan);
  } catch (err) {
    $('planMeta').textContent = `Error: ${err.message}`;
  }
});

$('executePaperBtn').addEventListener('click', async () => {
  try {
    const res = await fetchJson('/api/agent/execute-paper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildAgentRequest()),
    });
    renderAgentPlan(res.plan);
    await renderLedger();
  } catch (err) {
    $('planMeta').textContent = `Error: ${err.message}`;
  }
});

$('inspectWalletBtn').addEventListener('click', () => inspectWallet($('walletInput').value.trim()));

$('encodeErcBtn').addEventListener('click', async () => {
  try {
    const codes = $('ercCodeInput').value.split(',').map((s) => s.trim()).filter(Boolean);
    const calldata = $('ercCalldataInput').value.trim() || '0x095ea7b3';
    const res = await fetchJson('/api/erc8021/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'encode', codes, calldata }),
    });
    $('ercOutput').textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    $('ercOutput').textContent = `Error: ${err.message}`;
  }
});

loadAll(false)
  .then(async () => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab && $(`tab-${tab}`)) {
      document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
    }
    if (params.get('autorun') === '1') {
      if (tab === 'agent') $('runPlanBtn').click();
      if (tab === 'wallet') inspectWallet(params.get('address') || $('walletInput').value.trim());
      if (tab === 'erc8021') $('encodeErcBtn').click();
    }
  })
  .catch((err) => {
    $('statusText').textContent = `Load error: ${err.message}`;
  });

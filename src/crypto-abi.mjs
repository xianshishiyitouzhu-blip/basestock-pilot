// Zero-dependency Ethereum Keccak-256, B20/ERC-8056 ABI helpers, and ERC-8021 Base Builder Code codec.

const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const RHO = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43,
  25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
];
const MASK64 = (1n << 64n) - 1n;

function rotl64(x, n) {
  return n === 0 ? x : (((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK64);
}

/**
 * Compute standard Ethereum Keccak-256 (0x01 padding, not SHA3-256 0x06).
 * @param {string | Uint8Array} input
 * @returns {string} 0x-prefixed 64-hex-char hash
 */
export function keccak256Hex(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : Buffer.from(input);
  const rate = 136;
  const st = new BigUint64Array(25);
  const padLen = rate - (bytes.length % rate);
  const padded = Buffer.alloc(bytes.length + padLen);
  bytes.copy(padded);
  padded[bytes.length] = 0x01;
  padded[padded.length - 1] |= 0x80;

  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      st[i] ^= padded.readBigUInt64LE(off + i * 8);
    }
    for (let r = 0; r < 24; r++) {
      const C = new BigUint64Array(5);
      for (let x = 0; x < 5; x++) {
        C[x] = st[x] ^ st[x + 5] ^ st[x + 10] ^ st[x + 15] ^ st[x + 20];
      }
      const D = new BigUint64Array(5);
      for (let x = 0; x < 5; x++) {
        D[x] = C[(x + 4) % 5] ^ rotl64(C[(x + 1) % 5], 1);
      }
      for (let i = 0; i < 25; i++) st[i] ^= D[i % 5];

      const B = new BigUint64Array(25);
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) {
          B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(st[x + 5 * y], RHO[x + 5 * y]);
        }
      }
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
          st[x + 5 * y] = B[x + 5 * y] ^ ((~B[((x + 1) % 5) + 5 * y] & MASK64) & B[((x + 2) % 5) + 5 * y]);
        }
      }
      st[0] ^= RC[r];
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(st[i], i * 8);
  return '0x' + out.toString('hex');
}

export function fnSelector(signature) {
  return keccak256Hex(signature).slice(0, 10);
}

export const SELECTORS = Object.freeze({
  // Standard ERC-20
  totalSupply: fnSelector('totalSupply()'),
  balanceOf: fnSelector('balanceOf(address)'),
  approve: fnSelector('approve(address,uint256)'),
  symbol: fnSelector('symbol()'),
  name: fnSelector('name()'),
  decimals: fnSelector('decimals()'),
  // Base B20 / ERC-8056 Tokenized Stocks extensions
  totalSupplyUI: fnSelector('totalSupplyUI()'),
  uiMultiplier: fnSelector('uiMultiplier()'),
  multiplier: fnSelector('multiplier()'),
  balanceOfUI: fnSelector('balanceOfUI(address)'),
  scaledBalanceOf: fnSelector('scaledBalanceOf(address)'),
  toUIAmount: fnSelector('toUIAmount(uint256)'),
  fromUIAmount: fnSelector('fromUIAmount(uint256)'),
  // Chainlink AggregatorV3
  latestRoundData: fnSelector('latestRoundData()'),
  // Multicall3 aggregate3((address,bool,bytes)[])
  aggregate3: fnSelector('aggregate3((address,bool,bytes)[])'),
  // Uniswap V3 SwapRouter02 exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))
  exactInputSingle: fnSelector('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))'),
});

export function isValidAddress(addr) {
  return typeof addr === 'string' && /^0x[0-9a-fA-F]{40}$/.test(addr.trim());
}

export function padAddress(addr) {
  if (!isValidAddress(addr)) throw new Error(`Invalid EVM address: ${addr}`);
  return addr.trim().toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

export function padUint256(val) {
  const bi = BigInt(val);
  if (bi < 0n) throw new Error(`Negative uint256 value: ${val}`);
  const hex = bi.toString(16);
  if (hex.length > 64) throw new Error(`uint256 overflow: ${val}`);
  return hex.padStart(64, '0');
}

export function encodeBalanceOf(addr) {
  return SELECTORS.balanceOf + padAddress(addr);
}

export function encodeBalanceOfUI(addr) {
  return SELECTORS.balanceOfUI + padAddress(addr);
}

export function encodeApprove(spender, amountBaseUnits) {
  return SELECTORS.approve + padAddress(spender) + padUint256(amountBaseUnits);
}

export function encodeExactInputSingle({
  tokenIn,
  tokenOut,
  fee = 3000,
  recipient,
  amountIn,
  amountOutMinimum,
  sqrtPriceLimitX96 = 0n,
}) {
  return (
    SELECTORS.exactInputSingle +
    padAddress(tokenIn) +
    padAddress(tokenOut) +
    padUint256(fee) +
    padAddress(recipient) +
    padUint256(amountIn) +
    padUint256(amountOutMinimum) +
    padUint256(sqrtPriceLimitX96)
  );
}

export function decodeUint256(hex) {
  if (!hex || hex === '0x' || !/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  return BigInt(hex);
}

export function decodeAbiString(hex) {
  if (!hex || hex === '0x' || hex.length < 130) return '';
  const body = hex.replace(/^0x/, '');
  const offset = parseInt(body.slice(0, 64), 16) * 2;
  if (Number.isNaN(offset) || body.length < offset + 64) return '';
  const len = parseInt(body.slice(offset, offset + 64), 16);
  if (Number.isNaN(len) || len === 0) return '';
  return Buffer.from(body.slice(offset + 64, offset + 64 + len * 2), 'hex').toString('utf8');
}

export function decodeLatestRoundData(hex, decimals = 8) {
  if (!hex || hex === '0x') return null;
  const body = hex.replace(/^0x/, '');
  if (body.length < 320) return null;
  const roundId = BigInt('0x' + body.slice(0, 64));
  // int256 answer (two's complement check)
  let answer = BigInt('0x' + body.slice(64, 128));
  if (answer >= (1n << 255n)) answer -= 1n << 256n;
  const startedAt = Number(BigInt('0x' + body.slice(128, 192)));
  const updatedAt = Number(BigInt('0x' + body.slice(192, 256)));
  const answeredInRound = BigInt('0x' + body.slice(256, 320));
  const price = Number(answer) / 10 ** decimals;
  return {
    roundId: roundId.toString(),
    answerRaw: answer.toString(),
    decimals,
    price,
    startedAt: startedAt > 0 ? new Date(startedAt * 1000).toISOString() : null,
    updatedAt: updatedAt > 0 ? new Date(updatedAt * 1000).toISOString() : null,
    updatedAtSec: updatedAt,
    answeredInRound: answeredInRound.toString(),
  };
}

export function formatUnits(rawBigInt, decimals = 8) {
  if (rawBigInt === null || rawBigInt === undefined) return null;
  return Number(rawBigInt) / 10 ** decimals;
}

export function toBaseUnits(amountNumber, decimals = 6) {
  if (!Number.isFinite(amountNumber) || amountNumber < 0) {
    throw new Error(`Invalid token amount: ${amountNumber}`);
  }
  const fixed = amountNumber.toFixed(decimals);
  const [whole, frac = ''] = fixed.split('.');
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0').slice(0, decimals));
}

// ---- Multicall3 aggregate3((address,bool,bytes)[]) ABI codec ----
export function encodeMulticall3Aggregate3(calls) {
  const n = calls.length;
  const encodedTuples = calls.map((c) => {
    const cleanData = String(c.callData || '0x').replace(/^0x/i, '');
    const byteLen = cleanData.length / 2;
    const paddedBytesLen = Math.ceil(byteLen / 32) * 32;
    const paddedData = cleanData.padEnd(paddedBytesLen * 2, '0');
    return (
      padAddress(c.target) +
      padUint256(c.allowFailure === false ? 0n : 1n) +
      padUint256(96n) + // 3 words offset to dynamic bytes
      padUint256(BigInt(byteLen)) +
      paddedData
    );
  });

  // Offsets relative to start of tuple array elements (immediately after length word)
  let currentByteOffset = n * 32;
  const offsetsHex = [];
  for (const tup of encodedTuples) {
    offsetsHex.push(padUint256(BigInt(currentByteOffset)));
    currentByteOffset += tup.length / 2;
  }

  return (
    SELECTORS.aggregate3 +
    padUint256(32n) +
    padUint256(BigInt(n)) +
    offsetsHex.join('') +
    encodedTuples.join('')
  );
}

export function decodeMulticall3Aggregate3(hex) {
  if (!hex || hex === '0x') return [];
  const body = hex.replace(/^0x/i, '');
  if (body.length < 128) return [];
  const arrayOffsetBytes = parseInt(body.slice(0, 64), 16);
  const lenPos = arrayOffsetBytes * 2;
  const count = parseInt(body.slice(lenPos, lenPos + 64), 16);
  const elemsStart = lenPos + 64;
  const results = [];

  for (let i = 0; i < count; i++) {
    const relOffsetBytes = parseInt(body.slice(elemsStart + i * 64, elemsStart + (i + 1) * 64), 16);
    const tupStart = elemsStart + relOffsetBytes * 2;
    const success = BigInt('0x' + body.slice(tupStart, tupStart + 64)) !== 0n;
    const dataRelOffsetBytes = parseInt(body.slice(tupStart + 64, tupStart + 128), 16);
    const dataLenPos = tupStart + dataRelOffsetBytes * 2;
    const dataByteLen = parseInt(body.slice(dataLenPos, dataLenPos + 64), 16);
    const dataHex = '0x' + body.slice(dataLenPos + 64, dataLenPos + 64 + dataByteLen * 2);
    results.push({ success, returnData: dataHex });
  }
  return results;
}

// ---- ERC-8021 Base Builder Code Attribution (Schema 0) ----
// Official Base layout:
//   [ascii_codes (comma-separated)] [codesLength (1 byte)] [schemaId (0x00, 1 byte)] [marker (16 bytes 0x8021...8021)]
export const ERC_8021_MARKER = '80218021802180218021802180218021';

export function encodeErc8021Suffix(codes) {
  const list = (Array.isArray(codes) ? codes : [codes])
    .map((c) => String(c || '').trim())
    .filter(Boolean);
  if (list.length === 0) throw new Error('At least one ERC-8021 builder code is required');
  for (const c of list) {
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(c)) {
      throw new Error(`Invalid ERC-8021 builder code: ${c}`);
    }
  }
  const joined = list.join(',');
  const ascii = Buffer.from(joined, 'ascii');
  if (ascii.length > 255) throw new Error('ERC-8021 Schema 0 codes exceed 255 bytes');
  const lenHex = ascii.length.toString(16).padStart(2, '0');
  const schemaHex = '00';
  return '0x' + ascii.toString('hex') + lenHex + schemaHex + ERC_8021_MARKER;
}

export function appendErc8021Suffix(calldata, codes) {
  const base = (calldata || '0x').trim();
  if (!/^0x([0-9a-fA-F]{2})*$/.test(base)) {
    throw new Error('Invalid hex calldata');
  }
  const suffix = encodeErc8021Suffix(codes);
  return base + suffix.slice(2);
}

export function decodeErc8021Suffix(hexData) {
  const clean = String(hexData || '').trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    return { valid: false, reason: 'Invalid hex string', codes: [] };
  }
  const byteLen = clean.length / 2;
  if (byteLen < 18) {
    return { valid: false, reason: 'Too short for ERC-8021 suffix (<18 bytes)', codes: [] };
  }
  const marker = clean.slice(-32).toLowerCase();
  if (marker !== ERC_8021_MARKER) {
    return { valid: false, reason: 'Missing 16-byte 0x8021 repeating marker', codes: [] };
  }
  const schemaId = parseInt(clean.slice(-34, -32), 16);
  if (schemaId !== 0) {
    return { valid: false, reason: `Unsupported schemaId ${schemaId} (expected 0)`, schemaId, codes: [] };
  }
  const codesLength = parseInt(clean.slice(-36, -34), 16);
  if (byteLen < 18 + codesLength) {
    return { valid: false, reason: 'Declared codesLength exceeds payload length', schemaId, codes: [] };
  }
  const codesHex = clean.slice(clean.length - (18 + codesLength) * 2, clean.length - 36);
  const rawCodes = Buffer.from(codesHex, 'hex').toString('ascii');
  const codes = rawCodes ? rawCodes.split(',').filter(Boolean) : [];
  const prefixHex = '0x' + clean.slice(0, clean.length - (18 + codesLength) * 2);
  const suffixHex = '0x' + clean.slice(clean.length - (18 + codesLength) * 2);
  return {
    valid: true,
    schemaId,
    codesLength,
    codes,
    marker: '0x' + ERC_8021_MARKER,
    suffixBytes: 18 + codesLength,
    prefixCalldata: prefixHex,
    suffixHex,
  };
}

export function composeErc8021Suffix(walletCode, existingHex) {
  const decoded = decodeErc8021Suffix(existingHex);
  if (!decoded.valid) {
    return appendErc8021Suffix(existingHex || '0x', [walletCode]);
  }
  const merged = [walletCode, ...decoded.codes.filter((c) => c !== walletCode)];
  return appendErc8021Suffix(decoded.prefixCalldata, merged);
}

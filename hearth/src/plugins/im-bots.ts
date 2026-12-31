import {Context, Service} from 'cordis'
import {randomBytes} from 'node:crypto'
import {join} from 'node:path'
import {fail} from '../core/errors.ts'
import {KeyedMutex, now, readJSON, shortId, truncate, writeJSON} from '../core/util.ts'
import {normalizeCorpusTag, normalizeCorpusTags} from '../domain/corpus.ts'

declare module 'cordis' {
  interface Context {
    imBots: ImBotsService
  }
}

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

export type ImChannel = 'wechat' | 'feishu' | 'wecom'
export type ImRoutingMode = 'dual' | 'corpus_only' | 'chat_only'
export type ImConnState = 'disconnected' | 'connecting' | 'connected' | 'expired' | 'error'

export const CRED_WECHAT_TOKEN = 'im:wechat:token'
export const CRED_FEISHU_SECRET = 'im:feishu:secret'
export const CRED_FEISHU_MCP_FALLBACK = 'mcp:feishu:env:APP_SECRET'
export const CRED_WECOM_WEBHOOK = 'im:wecom:webhook'

const DEFAULT_WECHAT_BASE_URL = 'https://ilinkai.weixin.qq.com'
const DEFAULT_FEISHU_DOMAIN = 'https://open.feishu.cn'
const DEFAULT_PARTNER_SPACE = 'partner:noe'
const WECHAT_APP_ID = 'bot'
const WECHAT_CLIENT_VERSION = '196608'
const MAX_RECENT_LOGS = 25
const MAX_SEEN_IDS = 500
const FRAGMENT_TTL_MS = 60_000
const CHANNEL_LABELS: Record<ImChannel, string> = {
  wechat: '个人微信',
  feishu: '飞书',
  wecom: '企业微信',
}

export interface ImLogEntry {
  id: string
  ts: number
  channel: ImChannel
  direction: 'in' | 'out' | 'system'
  senderId?: string
  route?: 'corpus' | 'chat' | 'control' | 'push' | 'error'
  summary: string
}

interface ImBotsConfigFile {
  schema: 1
  routing: {
    mode: ImRoutingMode
    defaultTag: string
  }
  wechat: {
    enabled: boolean
    ownerUserId: string
    baseUrl: string
    accountId: string
    getUpdatesBuf: string
  }
  feishu: {
    enabled: boolean
    appId: string
    domain: string
    allowedOpenIds: string[]
  }
  wecom: {
    enabled: boolean
  }
}

export interface ImStatusSnapshot {
  routing: {
    mode: ImRoutingMode
    defaultTag: string
  }
  wechat: {
    enabled: boolean
    configured: boolean
    state: ImConnState
    ownerUserId: string
    accountId: string
    baseUrl: string
    lastError: string
    lastActiveAt: number
  }
  feishu: {
    enabled: boolean
    configured: boolean
    state: ImConnState
    appId: string
    domain: string
    allowedOpenIds: string[]
    lastError: string
    lastActiveAt: number
  }
  wecom: {
    enabled: boolean
    configured: boolean
    webhookHint: string
    state: ImConnState
    lastError: string
    lastActiveAt: number
  }
  recentLogs: ImLogEntry[]
}

const DEFAULT_CONFIG: ImBotsConfigFile = {
  schema: 1,
  routing: {
    mode: 'dual',
    defaultTag: '',
  },
  wechat: {
    enabled: false,
    ownerUserId: '',
    baseUrl: DEFAULT_WECHAT_BASE_URL,
    accountId: '',
    getUpdatesBuf: '',
  },
  feishu: {
    enabled: false,
    appId: '',
    domain: DEFAULT_FEISHU_DOMAIN,
    allowedOpenIds: [],
  },
  wecom: {
    enabled: false,
  },
}

// ---------------------------------------------------------------------------
// 1. Pure TS ISO/IEC 18004 Byte Mode ECC-L QR SVG Encoder (Versions 1..10)
// ---------------------------------------------------------------------------

interface QrVersionSpec {
  version: number
  size: number
  ecPerBlock: number
  g1Blocks: number
  g1Data: number
  g2Blocks: number
  g2Data: number
  alignment: number[]
}

const QR_ECC_L_SPECS: QrVersionSpec[] = [
  {version: 1,  size: 21, ecPerBlock: 7,  g1Blocks: 1, g1Data: 19,  g2Blocks: 0, g2Data: 0,  alignment: []},
  {version: 2,  size: 25, ecPerBlock: 10, g1Blocks: 1, g1Data: 34,  g2Blocks: 0, g2Data: 0,  alignment: [6, 18]},
  {version: 3,  size: 29, ecPerBlock: 15, g1Blocks: 1, g1Data: 55,  g2Blocks: 0, g2Data: 0,  alignment: [6, 22]},
  {version: 4,  size: 33, ecPerBlock: 20, g1Blocks: 1, g1Data: 80,  g2Blocks: 0, g2Data: 0,  alignment: [6, 26]},
  {version: 5,  size: 37, ecPerBlock: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0,  alignment: [6, 30]},
  {version: 6,  size: 41, ecPerBlock: 18, g1Blocks: 2, g1Data: 68,  g2Blocks: 0, g2Data: 0,  alignment: [6, 34]},
  {version: 7,  size: 45, ecPerBlock: 20, g1Blocks: 2, g1Data: 78,  g2Blocks: 0, g2Data: 0,  alignment: [6, 22, 38]},
  {version: 8,  size: 49, ecPerBlock: 24, g1Blocks: 2, g1Data: 97,  g2Blocks: 0, g2Data: 0,  alignment: [6, 24, 42]},
  {version: 9,  size: 53, ecPerBlock: 30, g1Blocks: 2, g1Data: 116, g2Blocks: 0, g2Data: 0,  alignment: [6, 26, 46]},
  {version: 10, size: 57, ecPerBlock: 18, g1Blocks: 2, g1Data: 68,  g2Blocks: 2, g2Data: 69, alignment: [6, 28, 50]},
]

// GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1)
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount)
  const msg = new Uint8Array(data.length + ecCount)
  msg.set(data, 0)
  for (let i = 0; i < data.length; i++) {
    const coef = msg[i]
    if (coef === 0) continue
    for (let j = 0; j < gen.length; j++) {
      msg[i + j] ^= gfMul(gen[j], coef)
    }
  }
  return msg.slice(data.length)
}

function pickQrVersion(byteLen: number): QrVersionSpec {
  for (const spec of QR_ECC_L_SPECS) {
    const countBits = spec.version <= 9 ? 8 : 16
    const totalDataCodewords = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data
    const maxDataBits = totalDataCodewords * 8
    const neededBits = 4 + countBits + byteLen * 8
    if (neededBits <= maxDataBits) return spec
  }
  fail('E_LIMIT', `二维码内容过长（${byteLen} 字节），超出 Versions 1..10 ECC-L 容量上限（271 字节）`)
  throw new Error('unreachable')
}

function buildQrCodewords(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const totalData = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }

  // Mode indicator: Byte mode = 0100
  pushBits(0b0100, 4)
  // Character count indicator: 8 bits for V1..V9, 16 bits for V10+
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  // Payload bytes
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8)
  // Terminator (up to 4 zero bits)
  const totalDataBits = totalData * 8
  const terminator = Math.min(4, totalDataBits - bits.length)
  for (let i = 0; i < terminator; i++) bits.push(0)
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(totalData)
  const dataByteCount = bits.length / 8
  for (let i = 0; i < dataByteCount; i++) {
    let b = 0
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j]
    data[i] = b
  }
  // Alternate pad codewords 0xEC, 0x11
  for (let i = dataByteCount; i < totalData; i++) {
    data[i] = (i - dataByteCount) % 2 === 0 ? 0xec : 0x11
  }

  // Split into RS blocks and compute EC per block
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (let i = 0; i < spec.g1Blocks; i++) {
    const block = data.slice(offset, offset + spec.g1Data)
    offset += spec.g1Data
    dataBlocks.push(block)
    ecBlocks.push(rsEncode(block, spec.ecPerBlock))
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const block = data.slice(offset, offset + spec.g2Data)
    offset += spec.g2Data
    dataBlocks.push(block)
    ecBlocks.push(rsEncode(block, spec.ecPerBlock))
  }

  // Interleave data codewords, then EC codewords
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data)
  const out: number[] = []
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) out.push(blk[i])
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      if (i < ec.length) out.push(ec[i])
    }
  }
  return Uint8Array.from(out)
}

function qrBchFormatInfo(mask: number): number {
  // ECC-L format indicator = 01 (2 bits) + mask (3 bits)
  const data = (0b01 << 3) | (mask & 0x7)
  let rem = data << 10
  const poly = 0x537
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10)
  }
  return ((data << 10) | rem) ^ 0x5412
}

function qrBchVersionInfo(version: number): number {
  let rem = version << 12
  const poly = 0x1f25
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12)
  }
  return (version << 12) | rem
}

function createQrBaseMatrix(spec: QrVersionSpec): {modules: Uint8Array, isFunc: Uint8Array} {
  const n = spec.size
  const modules = new Uint8Array(n * n)
  const isFunc = new Uint8Array(n * n)
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return
    const idx = r * n + c
    modules[idx] = dark ? 1 : 0
    isFunc[idx] = 1
  }

  // Finder patterns + 1-module white separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr
        const c = left + dc
        if (r < 0 || r >= n || c < 0 || c >= n) continue
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
        let dark = false
        if (inOuter) {
          const border = dr === 0 || dr === 6 || dc === 0 || dc === 6
          const core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
          dark = border || core
        }
        setFunc(r, c, dark)
      }
    }
  }
  drawFinder(0, 0)
  drawFinder(0, n - 7)
  drawFinder(n - 7, 0)

  // Alignment patterns (skip the 3 positions overlapping finders)
  const lastIdx = spec.alignment.length - 1
  for (let i = 0; i <= lastIdx; i++) {
    for (let j = 0; j <= lastIdx; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === lastIdx) || (i === lastIdx && j === 0)) continue
      const cr = spec.alignment[i]
      const cc = spec.alignment[j]
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFunc(cr + dr, cc + dc, dist === 0 || dist === 2)
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    const dark = i % 2 === 0
    if (!isFunc[6 * n + i]) setFunc(6, i, dark)
    if (!isFunc[i * n + 6]) setFunc(i, 6, dark)
  }

  // Dark module
  setFunc(4 * spec.version + 9, 8, true)

  // Reserve format info modules
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8 * n + i]) setFunc(8, i, false)
    if (!isFunc[i * n + 8]) setFunc(i, 8, false)
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, n - 1 - i, false)
  }
  for (let i = 0; i < 7; i++) {
    setFunc(n - 1 - i, 8, false)
  }

  // Version info for Versions 7..10
  if (spec.version >= 7) {
    const vbits = qrBchVersionInfo(spec.version)
    for (let i = 0; i < 18; i++) {
      const dark = ((vbits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = n - 11 + (i % 3)
      setFunc(b, a, dark) // bottom-left
      setFunc(a, b, dark) // top-right
    }
  }

  return {modules, isFunc}
}

function placeQrDataBits(modules: Uint8Array, isFunc: Uint8Array, n: number, codewords: Uint8Array) {
  let bitIdx = 0
  const totalBits = codewords.length * 8
  let upward = true
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc
        const idx = r * n + c
        if (isFunc[idx]) continue
        let bit = 0
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1
          bitIdx++
        }
        modules[idx] = bit
      }
    }
    upward = !upward
  }
}

function writeQrFormatInfo(modules: Uint8Array, n: number, mask: number) {
  const fmt = qrBchFormatInfo(mask)
  const bit = (pos: number) => ((fmt >>> pos) & 1)

  // Copy 1: around top-left finder (bit 14 -> bit 0)
  modules[8 * n + 0] = bit(14)
  modules[8 * n + 1] = bit(13)
  modules[8 * n + 2] = bit(12)
  modules[8 * n + 3] = bit(11)
  modules[8 * n + 4] = bit(10)
  modules[8 * n + 5] = bit(9)
  modules[8 * n + 7] = bit(8)
  modules[8 * n + 8] = bit(7)
  modules[7 * n + 8] = bit(6)
  modules[5 * n + 8] = bit(5)
  modules[4 * n + 8] = bit(4)
  modules[3 * n + 8] = bit(3)
  modules[2 * n + 8] = bit(2)
  modules[1 * n + 8] = bit(1)
  modules[0 * n + 8] = bit(0)

  // Copy 2: bottom-left (bits 14..8) and top-right (bits 7..0)
  for (let i = 0; i < 7; i++) {
    modules[(n - 1 - i) * n + 8] = bit(14 - i)
  }
  for (let i = 0; i < 8; i++) {
    modules[8 * n + (n - 8 + i)] = bit(7 - i)
  }
}

function qrMaskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0
    case 1: return r % 2 === 0
    case 2: return c % 3 === 0
    case 3: return (r + c) % 3 === 0
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    default: return false
  }
}

function scoreQrPenalty(modules: Uint8Array, n: number): number {
  let penalty = 0

  // N1: runs of 5+ consecutive same-color modules
  for (let i = 0; i < n; i++) {
    let rColor = modules[i * n]
    let rLen = 1
    let cColor = modules[i]
    let cLen = 1
    for (let j = 1; j < n; j++) {
      const rv = modules[i * n + j]
      if (rv === rColor) {
        rLen++
      } else {
        if (rLen >= 5) penalty += 3 + (rLen - 5)
        rColor = rv
        rLen = 1
      }
      const cv = modules[j * n + i]
      if (cv === cColor) {
        cLen++
      } else {
        if (cLen >= 5) penalty += 3 + (cLen - 5)
        cColor = cv
        cLen = 1
      }
    }
    if (rLen >= 5) penalty += 3 + (rLen - 5)
    if (cLen >= 5) penalty += 3 + (cLen - 5)
  }

  // N2: 2x2 blocks of identical color
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = modules[r * n + c]
      if (v === modules[r * n + c + 1] && v === modules[(r + 1) * n + c] && v === modules[(r + 1) * n + c + 1]) {
        penalty += 3
      }
    }
  }

  // N3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const isPatA = (get: (k: number) => number, start: number) =>
    get(start) === 1 && get(start + 1) === 0 && get(start + 2) === 1 && get(start + 3) === 1 &&
    get(start + 4) === 1 && get(start + 5) === 0 && get(start + 6) === 1 &&
    get(start + 7) === 0 && get(start + 8) === 0 && get(start + 9) === 0 && get(start + 10) === 0
  const isPatB = (get: (k: number) => number, start: number) =>
    get(start) === 0 && get(start + 1) === 0 && get(start + 2) === 0 && get(start + 3) === 0 &&
    get(start + 4) === 1 && get(start + 5) === 0 && get(start + 6) === 1 &&
    get(start + 7) === 1 && get(start + 8) === 1 && get(start + 9) === 0 && get(start + 10) === 1
  for (let i = 0; i < n; i++) {
    const rowGet = (k: number) => modules[i * n + k]
    const colGet = (k: number) => modules[k * n + i]
    for (let j = 0; j <= n - 11; j++) {
      if (isPatA(rowGet, j) || isPatB(rowGet, j)) penalty += 40
      if (isPatA(colGet, j) || isPatB(colGet, j)) penalty += 40
    }
  }

  // N4: dark module ratio deviation from 50%
  let darkCount = 0
  for (let i = 0; i < modules.length; i++) darkCount += modules[i]
  const percent = (darkCount * 100) / modules.length
  const k = Math.floor(Math.abs(percent - 50) / 5)
  penalty += k * 10

  return penalty
}

/**
 * Pure TypeScript ISO/IEC 18004 Byte Mode ECC-L QR SVG encoder (Versions 1..10, max 271 bytes).
 * Includes GF(256) `0x11d` Reed-Solomon EC, block interleaving, all 8 mask penalty scoring,
 * BCH format/version information, and a 4-module quiet zone.
 */
export function encodeQrSvg(text: string): string {
  const bytes = new TextEncoder().encode(String(text ?? ''))
  const spec = pickQrVersion(bytes.length)
  const n = spec.size
  const codewords = buildQrCodewords(bytes, spec)
  const {modules: base, isFunc} = createQrBaseMatrix(spec)
  placeQrDataBits(base, isFunc, n, codewords)

  let bestPenalty = Infinity
  let bestModules: Uint8Array | null = null
  for (let mask = 0; mask < 8; mask++) {
    const trial = base.slice()
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const idx = r * n + c
        if (!isFunc[idx] && qrMaskBit(mask, r, c)) trial[idx] ^= 1
      }
    }
    writeQrFormatInfo(trial, n, mask)
    const p = scoreQrPenalty(trial, n)
    if (p < bestPenalty) {
      bestPenalty = p
      bestModules = trial
    }
  }

  const finalModules = bestModules!
  const quiet = 4
  const total = n + quiet * 2
  const pxScale = 8
  const paths: string[] = []
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (finalModules[r * n + c] === 1) {
        let len = 1
        while (c + len < n && finalModules[r * n + c + len] === 1) len++
        paths.push(`M${c + quiet},${r + quiet}h${len}v1h-${len}z`)
        c += len
      } else {
        c++
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `width="${total * pxScale}" height="${total * pxScale}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="#ffffff"/>` +
    `<path d="${paths.join('')}" fill="#000000"/>` +
    `</svg>`
  )
}

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
}

// ---------------------------------------------------------------------------
// 2. Pure TS Feishu / Lark PBBP2 Protobuf Codec
// ---------------------------------------------------------------------------

export interface Pbbp2Header {
  key: string
  value: string
}

export interface Pbbp2Frame {
  SeqID: bigint
  LogID: bigint
  service: number
  method: number
  headers: Pbbp2Header[]
  payloadEncoding?: string
  payloadType?: string
  payload?: Uint8Array
}

export interface Pbbp2FrameInput {
  SeqID: bigint | number
  LogID: bigint | number
  service: number
  method: number
  headers?: Pbbp2Header[]
  payloadEncoding?: string
  payloadType?: string
  payload?: Uint8Array
}

const utf8Enc = new TextEncoder()
const utf8Dec = new TextDecoder()

function writeVarint(out: number[], value: bigint | number) {
  let v = typeof value === 'bigint' ? BigInt.asUintN(64, value) : BigInt.asUintN(64, BigInt(Math.trunc(value)))
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n))
    v >>= 7n
  }
  out.push(Number(v))
}

function writeTag(out: number[], fieldNumber: number, wireType: number) {
  writeVarint(out, (fieldNumber << 3) | wireType)
}

function writeBytesField(out: number[], fieldNumber: number, bytes: Uint8Array) {
  writeTag(out, fieldNumber, 2)
  writeVarint(out, bytes.length)
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i])
}

function writeStringField(out: number[], fieldNumber: number, str: string) {
  writeBytesField(out, fieldNumber, utf8Enc.encode(str))
}

function readVarint(buf: Uint8Array, pos: number): {value: bigint, next: number} {
  let result = 0n
  let shift = 0n
  let i = pos
  while (i < buf.length) {
    const b = buf[i++]
    result |= BigInt(b & 0x7f) << shift
    if ((b & 0x80) === 0) return {value: BigInt.asUintN(64, result), next: i}
    shift += 7n
    if (shift >= 70n) throw new Error('pbbp2 varint overflow')
  }
  throw new Error('pbbp2 truncated varint')
}

function readLengthDelimited(buf: Uint8Array, pos: number): {bytes: Uint8Array, next: number} {
  const lenInfo = readVarint(buf, pos)
  const len = Number(lenInfo.value)
  const end = lenInfo.next + len
  if (end > buf.length || len < 0) throw new Error('pbbp2 truncated length-delimited field')
  return {bytes: buf.subarray(lenInfo.next, end), next: end}
}

function decodePbbp2Header(buf: Uint8Array): Pbbp2Header {
  let key = ''
  let value = ''
  let pos = 0
  while (pos < buf.length) {
    const tag = readVarint(buf, pos)
    pos = tag.next
    const field = Number(tag.value >> 3n)
    const wire = Number(tag.value & 7n)
    if (wire === 2 && field === 1) {
      const f = readLengthDelimited(buf, pos)
      key = utf8Dec.decode(f.bytes)
      pos = f.next
    } else if (wire === 2 && field === 2) {
      const f = readLengthDelimited(buf, pos)
      value = utf8Dec.decode(f.bytes)
      pos = f.next
    } else {
      pos = skipWireField(buf, pos, wire)
    }
  }
  return {key, value}
}

function skipWireField(buf: Uint8Array, pos: number, wire: number): number {
  if (wire === 0) return readVarint(buf, pos).next
  if (wire === 1) return Math.min(buf.length, pos + 8)
  if (wire === 2) return readLengthDelimited(buf, pos).next
  if (wire === 5) return Math.min(buf.length, pos + 4)
  throw new Error(`pbbp2 unsupported wire type: ${wire}`)
}

/**
 * Encode a Feishu/Lark PBBP2 WebSocket binary frame.
 * Fields: 1:uint64 SeqID, 2:uint64 LogID, 3:int32 service, 4:int32 method,
 *         5:repeated Header{1:key,2:value}, 6:payloadEncoding, 7:payloadType, 8:bytes payload.
 */
export function encodePbbp2Frame(frame: Pbbp2FrameInput): Uint8Array {
  const out: number[] = []
  writeTag(out, 1, 0)
  writeVarint(out, frame.SeqID)
  writeTag(out, 2, 0)
  writeVarint(out, frame.LogID)
  writeTag(out, 3, 0)
  writeVarint(out, BigInt.asUintN(64, BigInt(frame.service | 0)))
  writeTag(out, 4, 0)
  writeVarint(out, BigInt.asUintN(64, BigInt(frame.method | 0)))

  for (const h of frame.headers || []) {
    const hOut: number[] = []
    writeStringField(hOut, 1, String(h.key ?? ''))
    writeStringField(hOut, 2, String(h.value ?? ''))
    writeBytesField(out, 5, Uint8Array.from(hOut))
  }
  if (frame.payloadEncoding) writeStringField(out, 6, frame.payloadEncoding)
  if (frame.payloadType) writeStringField(out, 7, frame.payloadType)
  if (frame.payload && frame.payload.length > 0) writeBytesField(out, 8, frame.payload)

  return Uint8Array.from(out)
}

/**
 * Decode a Feishu/Lark PBBP2 WebSocket binary frame.
 */
export function decodePbbp2Frame(buf: Uint8Array): Pbbp2Frame {
  const data = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const frame: Pbbp2Frame = {
    SeqID: 0n,
    LogID: 0n,
    service: 0,
    method: 0,
    headers: [],
  }
  let pos = 0
  while (pos < data.length) {
    const tag = readVarint(data, pos)
    pos = tag.next
    const field = Number(tag.value >> 3n)
    const wire = Number(tag.value & 7n)
    if (wire === 0 && field === 1) {
      const v = readVarint(data, pos)
      frame.SeqID = v.value
      pos = v.next
    } else if (wire === 0 && field === 2) {
      const v = readVarint(data, pos)
      frame.LogID = v.value
      pos = v.next
    } else if (wire === 0 && field === 3) {
      const v = readVarint(data, pos)
      frame.service = Number(BigInt.asIntN(32, v.value))
      pos = v.next
    } else if (wire === 0 && field === 4) {
      const v = readVarint(data, pos)
      frame.method = Number(BigInt.asIntN(32, v.value))
      pos = v.next
    } else if (wire === 2 && field === 5) {
      const f = readLengthDelimited(data, pos)
      frame.headers.push(decodePbbp2Header(f.bytes))
      pos = f.next
    } else if (wire === 2 && field === 6) {
      const f = readLengthDelimited(data, pos)
      frame.payloadEncoding = utf8Dec.decode(f.bytes)
      pos = f.next
    } else if (wire === 2 && field === 7) {
      const f = readLengthDelimited(data, pos)
      frame.payloadType = utf8Dec.decode(f.bytes)
      pos = f.next
    } else if (wire === 2 && field === 8) {
      const f = readLengthDelimited(data, pos)
      frame.payload = f.bytes.slice()
      pos = f.next
    } else {
      pos = skipWireField(data, pos, wire)
    }
  }
  return frame
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeWechatUin(): string {
  const n = randomBytes(4).readUInt32BE(0)
  return Buffer.from(String(n), 'utf8').toString('base64')
}

function wechatHeaders(token?: string | null): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    'iLink-App-Id': WECHAT_APP_ID,
    'iLink-App-ClientVersion': WECHAT_CLIENT_VERSION,
    'X-WECHAT-UIN': makeWechatUin(),
  }
  if (token) {
    h['AuthorizationType'] = 'ilink_bot_token'
    h['Authorization'] = `Bearer ${token}`
  }
  return h
}

function normalizeUrl(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim().replace(/\/+$/, '')
  if (!s) return fallback
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback
    return u.toString().replace(/\/+$/, '')
  } catch {
    return fallback
  }
}

function redactText(input: string): string {
  return String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(key|token|secret)=[^&\s]+/gi, '$1=[REDACTED]')
}

function formatWebhookHint(rawUrl: string | null): string {
  if (!rawUrl) return ''
  try {
    const u = new URL(rawUrl)
    const key = (u.searchParams.get('key') || '').trim()
    if (key) {
      if (key.length <= 4) return '…key=****'
      return `…key=****${key.slice(-4)}`
    }
    const clean = `${u.hostname}${u.pathname}`.replace(/\/+$/, '')
    if (clean.length < 4) return ''
    return `…****${clean.slice(-4)}`
  } catch {
    const trimmed = rawUrl.trim()
    if (trimmed.length < 4) return ''
    return `…****${trimmed.slice(-4)}`
  }
}

function parseInboundCorpusCandidate(rawText: string, defaultTag: string): {
  isCorpus: boolean
  text: string
  originUrl: string
  sourceType: 'web' | 'manual'
  tags: string[]
} {
  const trimmed = String(rawText || '').trim()
  if (!trimmed) return {isCorpus: false, text: '', originUrl: '', sourceType: 'manual', tags: []}

  const pureUrlMatch = trimmed.match(/^(https?:\/\/\S+)$/i)
  const prefixMatch = trimmed.match(/^(?:摘|语料)[：:]\s*([\s\S]*)$/)
  const startsHash = trimmed.startsWith('#')

  if (!pureUrlMatch && !prefixMatch && !startsHash) {
    return {isCorpus: false, text: trimmed, originUrl: '', sourceType: 'manual', tags: []}
  }

  const tags: string[] = []
  const pushTag = (t: string) => {
    const clean = normalizeCorpusTag(t)
    if (clean && !tags.includes(clean)) tags.push(clean)
  }

  if (pureUrlMatch) {
    if (defaultTag) pushTag(defaultTag)
    return {
      isCorpus: true,
      text: pureUrlMatch[1],
      originUrl: pureUrlMatch[1],
      sourceType: 'web',
      tags,
    }
  }

  let body = prefixMatch ? prefixMatch[1].trim() : trimmed
  // Extract inline or leading #tag tokens (avoid swallowing pure "#1" headings or URL fragments)
  const foundTags: string[] = []
  body = body.replace(/(^|\s)#([^\s#]{1,24})/g, (_m, lead, tag) => {
    if (/^\d+$/.test(tag)) return `${lead}#${tag}`
    foundTags.push(tag)
    return lead
  }).trim()
  for (const t of foundTags) pushTag(t)
  if (defaultTag) pushTag(defaultTag)

  const urlOnly = body.match(/^(https?:\/\/\S+)$/i)
  const finalText = body || trimmed
  return {
    isCorpus: true,
    text: finalText,
    originUrl: urlOnly ? urlOnly[1] : '',
    sourceType: urlOnly ? 'web' : 'manual',
    tags: normalizeCorpusTags(tags),
  }
}

function getHeader(headers: Pbbp2Header[], key: string): string | undefined {
  return headers.find(h => h.key === key)?.value
}

function parseFeishuMessageText(msgType: string, rawContent: string): string {
  if (!rawContent) return ''
  let parsed: any
  try { parsed = JSON.parse(rawContent) } catch { return rawContent }
  if (msgType === 'text') {
    return String(parsed?.text || '').replace(/@_user_\d+\s*/g, '').trim()
  }
  if (msgType === 'post') {
    const title = parsed?.title ? `${parsed.title}\n` : ''
    const rows = Array.isArray(parsed?.content) ? parsed.content : []
    const lines = rows.map((row: any[]) =>
      (Array.isArray(row) ? row : [])
        .map(el => {
          if (el?.tag === 'text') return el.text || ''
          if (el?.tag === 'a') return el.href || el.text || ''
          return ''
        })
        .join(''),
    )
    return (title + lines.join('\n')).replace(/@_user_\d+\s*/g, '').trim()
  }
  return ''
}

function pushBoundedSet(set: Set<string>, id: string, max = MAX_SEEN_IDS): boolean {
  if (!id) return false
  if (set.has(id)) return true
  set.add(id)
  if (set.size > max) {
    const first = set.values().next().value
    if (first !== undefined) set.delete(first)
  }
  return false
}

// ---------------------------------------------------------------------------
// 3. ImBotsService (Cordis Service)
// ---------------------------------------------------------------------------

interface FragmentBuffer {
  parts: (Uint8Array | undefined)[]
  received: number
  sum: number
  ts: number
}

/**
 * Zero-server IM Bot Bridge Service:
 * - Personal WeChat Tencent `iLink` Bot API (HTTPS QR login + long polling `getupdates`)
 * - Feishu / Lark `PBBP2` WebSocket long connection (Node 24 native `WebSocket` & `fetch`)
 * - WeCom group robot Webhook (test + Noe `im.pushWecom` tool)
 * - Dual-mode inbound router: Corpus capture (`#` / `摘:` / `语料:` / pure URL) + serialized Noe chat.
 *
 * Security invariant: `bot_token`, `appSecret`, and `webhookUrl` are NEVER written to disk;
 * they live strictly in `ctx.host.setCredential` / `ctx.host.credential` (OS Keychain).
 */
export class ImBotsService extends Service {
  static inject = ['rpc', 'host', 'corpus', 'memoryStream', 'sessions', 'agent', 'tools']

  private configPath: string
  private config: ImBotsConfigFile | null = null
  private configLock = new KeyedMutex()
  private chatMutex = new KeyedMutex()
  private recentLogs: ImLogEntry[] = []
  private disposed = false

  // WeChat state
  private wechatState: ImConnState = 'disconnected'
  private wechatLastError = ''
  private wechatLastActiveAt = 0
  private wechatLoopAbort: AbortController | null = null
  private wechatLoopRunning = false
  private wechatSeenIds = new Set<string>()
  private wechatContextTokens = new Map<string, string>()

  // Feishu state
  private feishuState: ImConnState = 'disconnected'
  private feishuLastError = ''
  private feishuLastActiveAt = 0
  private feishuWs: WebSocket | null = null
  private feishuWsAbort = false
  private feishuPingTimer: NodeJS.Timeout | null = null
  private feishuReconnectTimer: NodeJS.Timeout | null = null
  private feishuReconnectAttempt = 0
  private feishuServiceId = 0
  private feishuPingIntervalMs = 120_000
  private feishuSeenIds = new Set<string>()
  private feishuFragments = new Map<string, FragmentBuffer>()
  private feishuTenantToken = ''
  private feishuTenantTokenExpireAt = 0

  // WeCom state
  private wecomState: ImConnState = 'disconnected'
  private wecomLastError = ''
  private wecomLastActiveAt = 0

  constructor(ctx: Context, opts: {dataDir: string}) {
    super(ctx, 'imBots')
    this.configPath = join(opts.dataDir, 'im-bots.json')

    ctx.effect(() => {
      this.disposed = false
      // Gentle deferred auto-start so kernel boot & headless CLI commands never block.
      const bootTimer = setTimeout(() => {
        if (this.disposed) return
        void this.bootConnections().catch(() => {})
      }, 1500)
      bootTimer.unref?.()

      return () => {
        this.disposed = true
        clearTimeout(bootTimer)
        this.stopWechatLoop()
        this.stopFeishuWs()
      }
    }, 'im-bots:lifecycle')
  }

  private async safeCredential(key: string): Promise<string | null> {
    try {
      const val = await this.ctx.host.credential(key)
      return val ? String(val).trim() : null
    } catch {
      return null
    }
  }

  private async loadConfig(): Promise<ImBotsConfigFile> {
    if (this.config) return this.config
    const raw = await readJSON<any>(this.configPath, null)
    const modeRaw = String(raw?.routing?.mode || 'dual')
    const mode: ImRoutingMode = (modeRaw === 'corpus_only' || modeRaw === 'chat_only') ? modeRaw : 'dual'
    const cfg: ImBotsConfigFile = {
      schema: 1,
      routing: {
        mode,
        defaultTag: normalizeCorpusTag(raw?.routing?.defaultTag || ''),
      },
      wechat: {
        enabled: !!raw?.wechat?.enabled,
        ownerUserId: String(raw?.wechat?.ownerUserId || '').trim(),
        baseUrl: normalizeUrl(raw?.wechat?.baseUrl, DEFAULT_WECHAT_BASE_URL),
        accountId: String(raw?.wechat?.accountId || '').trim(),
        getUpdatesBuf: String(raw?.wechat?.getUpdatesBuf || ''),
      },
      feishu: {
        enabled: !!raw?.feishu?.enabled,
        appId: String(raw?.feishu?.appId || '').trim(),
        domain: normalizeUrl(raw?.feishu?.domain, DEFAULT_FEISHU_DOMAIN),
        allowedOpenIds: Array.isArray(raw?.feishu?.allowedOpenIds)
          ? raw.feishu.allowedOpenIds.map((x: any) => String(x || '').trim()).filter(Boolean)
          : [],
      },
      wecom: {
        enabled: !!raw?.wecom?.enabled,
      },
    }
    this.config = cfg
    return cfg
  }

  /** Persist strictly non-secret configuration to `<dataDir>/im-bots.json`. */
  private async saveConfig(cfg: ImBotsConfigFile): Promise<void> {
    const clean: ImBotsConfigFile = {
      schema: 1,
      routing: {
        mode: cfg.routing.mode,
        defaultTag: normalizeCorpusTag(cfg.routing.defaultTag),
      },
      wechat: {
        enabled: !!cfg.wechat.enabled,
        ownerUserId: String(cfg.wechat.ownerUserId || ''),
        baseUrl: normalizeUrl(cfg.wechat.baseUrl, DEFAULT_WECHAT_BASE_URL),
        accountId: String(cfg.wechat.accountId || ''),
        getUpdatesBuf: String(cfg.wechat.getUpdatesBuf || ''),
      },
      feishu: {
        enabled: !!cfg.feishu.enabled,
        appId: String(cfg.feishu.appId || ''),
        domain: normalizeUrl(cfg.feishu.domain, DEFAULT_FEISHU_DOMAIN),
        allowedOpenIds: [...new Set((cfg.feishu.allowedOpenIds || []).map(x => String(x).trim()).filter(Boolean))],
      },
      wecom: {
        enabled: !!cfg.wecom.enabled,
      },
    }
    this.config = clean
    await this.configLock.run('cfg', () => writeJSON(this.configPath, clean))
  }

  private pushLog(entry: Omit<ImLogEntry, 'id' | 'ts'>) {
    const item: ImLogEntry = {
      id: shortId('iml'),
      ts: now(),
      channel: entry.channel,
      direction: entry.direction,
      ...(entry.senderId ? {senderId: String(entry.senderId).slice(0, 64)} : {}),
      ...(entry.route ? {route: entry.route} : {}),
      summary: truncate(redactText(entry.summary), 160),
    }
    this.recentLogs.unshift(item)
    if (this.recentLogs.length > MAX_RECENT_LOGS) this.recentLogs.length = MAX_RECENT_LOGS
  }

  private async emitUpdated() {
    if (this.disposed) return
    try {
      const status = await this.getStatus()
      this.ctx.rpc.notify('im/updated', status)
    } catch { /* ignore notification failures during shutdown */ }
  }

  private async resolveFeishuSecret(): Promise<string | null> {
    return (await this.safeCredential(CRED_FEISHU_SECRET)) || (await this.safeCredential(CRED_FEISHU_MCP_FALLBACK))
  }

  async bootConnections() {
    if (this.disposed) return
    const cfg = await this.loadConfig()
    if (cfg.wechat.enabled) {
      const token = await this.safeCredential(CRED_WECHAT_TOKEN)
      if (token) this.startWechatLoop()
      else this.wechatState = 'disconnected'
    }
    if (cfg.feishu.enabled && cfg.feishu.appId) {
      const secret = await this.resolveFeishuSecret()
      if (secret) void this.startFeishuWs()
      else this.feishuState = 'disconnected'
    }
    if (cfg.wecom.enabled) {
      const hook = await this.safeCredential(CRED_WECOM_WEBHOOK)
      this.wecomState = hook ? 'connected' : 'disconnected'
    }
    await this.emitUpdated()
  }

  // -------------------------------------------------------------------------
  // Status & Routing RPCs
  // -------------------------------------------------------------------------

  async getStatus(): Promise<ImStatusSnapshot> {
    const cfg = await this.loadConfig()
    const [wechatTok, feishuSec, wecomHook] = await Promise.all([
      this.safeCredential(CRED_WECHAT_TOKEN),
      this.resolveFeishuSecret(),
      this.safeCredential(CRED_WECOM_WEBHOOK),
    ])
    const wecomConfigured = !!wecomHook
    return {
      routing: {
        mode: cfg.routing.mode,
        defaultTag: cfg.routing.defaultTag,
      },
      wechat: {
        enabled: cfg.wechat.enabled,
        configured: !!wechatTok,
        state: this.wechatState,
        ownerUserId: cfg.wechat.ownerUserId,
        accountId: cfg.wechat.accountId,
        baseUrl: cfg.wechat.baseUrl,
        lastError: this.wechatLastError,
        lastActiveAt: this.wechatLastActiveAt,
      },
      feishu: {
        enabled: cfg.feishu.enabled,
        configured: !!(cfg.feishu.appId && feishuSec),
        state: this.feishuState,
        appId: cfg.feishu.appId,
        domain: cfg.feishu.domain,
        allowedOpenIds: cfg.feishu.allowedOpenIds,
        lastError: this.feishuLastError,
        lastActiveAt: this.feishuLastActiveAt,
      },
      wecom: {
        enabled: cfg.wecom.enabled,
        configured: wecomConfigured,
        webhookHint: wecomConfigured ? formatWebhookHint(wecomHook) : '',
        state: wecomConfigured && cfg.wecom.enabled ? (this.wecomState === 'error' ? 'error' : 'connected') : 'disconnected',
        lastError: this.wecomLastError,
        lastActiveAt: this.wecomLastActiveAt,
      },
      recentLogs: [...this.recentLogs],
    }
  }

  async updateRouting(input: {mode?: ImRoutingMode, defaultTag?: string}): Promise<ImStatusSnapshot> {
    const cfg = await this.loadConfig()
    if (input?.mode !== undefined) {
      if (input.mode !== 'dual' && input.mode !== 'corpus_only' && input.mode !== 'chat_only') {
        fail('E_INVALID', `无效的路由模式：${String(input.mode)}`)
      }
      cfg.routing.mode = input.mode
    }
    if (input?.defaultTag !== undefined) {
      cfg.routing.defaultTag = normalizeCorpusTag(input.defaultTag).slice(0, 32)
    }
    await this.saveConfig(cfg)
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  // -------------------------------------------------------------------------
  // Dual-Mode Inbound Message Router
  // -------------------------------------------------------------------------

  async handleInboundMessage(input: {
    channel: ImChannel
    senderId: string
    text: string
    reply: (text: string) => Promise<void>
  }): Promise<{handled: boolean, mode: 'corpus' | 'chat' | 'ignored', qid?: string, replyText?: string}> {
    const text = String(input.text || '').trim()
    if (!text) return {handled: false, mode: 'ignored'}

    const cfg = await this.loadConfig()
    const routingMode = cfg.routing.mode
    const label = CHANNEL_LABELS[input.channel] || input.channel

    this.pushLog({
      channel: input.channel,
      direction: 'in',
      senderId: input.senderId,
      summary: text,
    })

    // 1. Memory Stream capture branch (`dual` or `corpus_only`)
    if (routingMode === 'dual' || routingMode === 'corpus_only') {
      const candidate = parseInboundCorpusCandidate(text, cfg.routing.defaultTag)
      if (candidate.isCorpus) {
        try {
          const added = await this.ctx.memoryStream.create({
            body: candidate.text,
            tags: candidate.tags,
            dedupeByBody: true,
            sourceMeta: {
              origin: 'im',
              channel: input.channel,
              source: `${label}速记`,
              sourceType: candidate.sourceType,
              originUrl: candidate.originUrl,
              note: input.senderId ? `来自 ${label}（${input.senderId.slice(0, 20)}）` : `来自 ${label}`,
            },
          })
          const replyText = added.duplicate ? '✓ 记忆流中已有这条内容' : '✓ 已存入记忆流'
          await input.reply(replyText).catch(() => {})
          this.pushLog({
            channel: input.channel,
            direction: 'out',
            senderId: input.senderId,
            route: 'corpus',
            summary: replyText,
          })
          await this.emitUpdated()
          return {handled: true, mode: 'corpus', qid: added.id, replyText}
        } catch (e: any) {
          const errMsg = `存入记忆流失败：${truncate(e?.message || String(e), 80)}`
          await input.reply(errMsg).catch(() => {})
          this.pushLog({
            channel: input.channel,
            direction: 'out',
            senderId: input.senderId,
            route: 'error',
            summary: errMsg,
          })
          await this.emitUpdated()
          return {handled: true, mode: 'corpus', replyText: errMsg}
        }
      }
      if (routingMode === 'corpus_only') {
        const replyText = '当前为仅收记忆模式。发送 #标签 内容、摘：内容 或纯链接即可存入记忆流。'
        await input.reply(replyText).catch(() => {})
        this.pushLog({
          channel: input.channel,
          direction: 'out',
          senderId: input.senderId,
          route: 'control',
          summary: replyText,
        })
        await this.emitUpdated()
        return {handled: true, mode: 'ignored', replyText}
      }
    }

    // 2. Chat branch (`dual` or `chat_only`) -> serialized to `partner:noe`
    return this.chatMutex.run(DEFAULT_PARTNER_SPACE, async () => {
      try {
        let sessions = await this.ctx.sessions.list(DEFAULT_PARTNER_SPACE, {all: true})
        if (!sessions.length) {
          await this.ctx.sessions.create({
            spaceId: DEFAULT_PARTNER_SPACE,
            workId: null,
            title: '与 Noe 的日常交流',
            kind: 'exploration',
          })
          sessions = await this.ctx.sessions.list(DEFAULT_PARTNER_SPACE, {all: true})
        }
        const sessionId = sessions[0].id
        const {runId} = await this.ctx.agent.start({
          spaceId: DEFAULT_PARTNER_SPACE,
          sessionId,
          text,
          policy: 'suggest',
        })
        const result = await this.ctx.agent.wait(runId)
        const replyText = result.reason === 'error'
          ? `Noe 处理出错：${truncate(result.error?.message || '未知错误', 120)}`
          : (result.text?.trim() || '（Noe 暂未返回文本回复）')
        await input.reply(replyText).catch(() => {})
        this.pushLog({
          channel: input.channel,
          direction: 'out',
          senderId: input.senderId,
          route: 'chat',
          summary: replyText,
        })
        await this.emitUpdated()
        return {handled: true, mode: 'chat' as const, replyText}
      } catch (e: any) {
        const replyText = `Noe 暂时无法回复：${truncate(e?.message || String(e), 100)}`
        await input.reply(replyText).catch(() => {})
        this.pushLog({
          channel: input.channel,
          direction: 'out',
          senderId: input.senderId,
          route: 'error',
          summary: replyText,
        })
        await this.emitUpdated()
        return {handled: true, mode: 'chat' as const, replyText}
      }
    })
  }

  // -------------------------------------------------------------------------
  // Channel A: Personal WeChat Tencent `iLink` Bot API
  // -------------------------------------------------------------------------

  async wechatStartQr(): Promise<{qrcode: string, qrcodeUrl: string, qrSvg: string, qrDataUrl: string}> {
    const cfg = await this.loadConfig()
    const baseUrl = normalizeUrl(cfg.wechat.baseUrl, DEFAULT_WECHAT_BASE_URL)
    const resp = await fetch(`${baseUrl}/ilink/bot/get_bot_qrcode?bot_type=3`, {
      method: 'GET',
      headers: wechatHeaders(),
      signal: AbortSignal.timeout(15_000),
    })
    const data: any = await resp.json().catch(() => null)
    if (!resp.ok || !data) {
      fail('E_PROVIDER', `获取微信二维码失败（HTTP ${resp.status}）`)
    }
    const qrcode = String(data.qrcode || '').trim()
    const qrcodeUrl = String(data.qrcode_img_content || data.qrcode_url || data.url || '').trim()
    if (!qrcode || !qrcodeUrl) {
      fail('E_PROVIDER', `微信二维码响应缺少字段：${truncate(JSON.stringify(data), 160)}`)
    }
    const qrSvg = encodeQrSvg(qrcodeUrl)
    const qrDataUrl = svgToDataUrl(qrSvg)
    return {qrcode, qrcodeUrl, qrSvg, qrDataUrl}
  }

  async wechatPollQr(qrcodeInput: string): Promise<{status: string, accountId?: string, ownerUserId?: string}> {
    const qrcode = String(qrcodeInput || '').trim()
    if (!qrcode) fail('E_INVALID', '缺少 qrcode 参数')
    const cfg = await this.loadConfig()
    const baseUrl = normalizeUrl(cfg.wechat.baseUrl, DEFAULT_WECHAT_BASE_URL)

    let resp: Response
    try {
      resp = await fetch(`${baseUrl}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`, {
        method: 'GET',
        headers: wechatHeaders(),
        signal: AbortSignal.timeout(12_000),
      })
    } catch (e: any) {
      if (e?.name === 'AbortError' || e?.name === 'TimeoutError') {
        return {status: 'wait'}
      }
      throw e
    }
    const data: any = await resp.json().catch(() => null)
    if (!resp.ok || !data) {
      return {status: 'wait'}
    }
    const status = String(data.status || 'wait')
    if (status === 'confirmed') {
      const botToken = String(data.bot_token || '').trim()
      if (!botToken) {
        fail('E_PROVIDER', '微信确认响应缺少 bot_token')
      }
      await this.ctx.host.setCredential(CRED_WECHAT_TOKEN, botToken)
      cfg.wechat.ownerUserId = String(data.ilink_user_id || data.user_id || data.from_user_id || '').trim()
      cfg.wechat.accountId = String(data.ilink_bot_id || data.bot_id || '').trim()
      cfg.wechat.baseUrl = normalizeUrl(data.baseurl || baseUrl, DEFAULT_WECHAT_BASE_URL)
      cfg.wechat.enabled = true
      cfg.wechat.getUpdatesBuf = ''
      await this.saveConfig(cfg)
      this.wechatLastError = cfg.wechat.ownerUserId
        ? ''
        : '扫码确认响应缺少 ownerUserId，已启用安全拒收（请重新扫码绑定）'
      this.wechatLastActiveAt = now()
      this.pushLog({
        channel: 'wechat',
        direction: 'system',
        route: 'control',
        summary: cfg.wechat.ownerUserId
          ? `微信扫码登录成功${cfg.wechat.accountId ? `（${cfg.wechat.accountId}）` : ''}`
          : '微信扫码成功但响应缺少 ownerUserId，已启用 fail-closed 拒收所有消息',
      })
      this.startWechatLoop()
      await this.emitUpdated()
      return {
        status: 'confirmed',
        accountId: cfg.wechat.accountId,
        ownerUserId: cfg.wechat.ownerUserId,
      }
    }
    return {status}
  }

  async wechatToggle(enabled: boolean): Promise<ImStatusSnapshot> {
    const cfg = await this.loadConfig()
    cfg.wechat.enabled = !!enabled
    await this.saveConfig(cfg)
    if (cfg.wechat.enabled) {
      const token = await this.safeCredential(CRED_WECHAT_TOKEN)
      if (!token) fail('E_UNAVAILABLE', '尚未扫码登录个人微信')
      this.wechatLastError = ''
      this.startWechatLoop()
    } else {
      this.stopWechatLoop()
    }
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  async wechatDisconnect(): Promise<ImStatusSnapshot> {
    this.stopWechatLoop()
    await this.ctx.host.setCredential(CRED_WECHAT_TOKEN, null).catch(() => {})
    const cfg = await this.loadConfig()
    cfg.wechat.enabled = false
    cfg.wechat.ownerUserId = ''
    cfg.wechat.accountId = ''
    cfg.wechat.getUpdatesBuf = ''
    await this.saveConfig(cfg)
    this.wechatContextTokens.clear()
    this.wechatSeenIds.clear()
    this.wechatState = 'disconnected'
    this.wechatLastError = ''
    this.pushLog({channel: 'wechat', direction: 'system', route: 'control', summary: '已断开个人微信连接并清除密钥'})
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  private startWechatLoop() {
    if (this.disposed || this.wechatLoopRunning) return
    const abort = new AbortController()
    this.wechatLoopAbort = abort
    this.wechatLoopRunning = true
    this.wechatState = 'connecting'
    void this.runWechatPollLoop(abort.signal).finally(() => {
      if (this.wechatLoopAbort === abort) {
        this.wechatLoopAbort = null
        this.wechatLoopRunning = false
      }
    })
  }

  private stopWechatLoop() {
    if (this.wechatLoopAbort) {
      this.wechatLoopAbort.abort()
      this.wechatLoopAbort = null
    }
    this.wechatLoopRunning = false
    if (this.wechatState === 'connected' || this.wechatState === 'connecting') {
      this.wechatState = 'disconnected'
    }
  }

  private async runWechatPollLoop(signal: AbortSignal) {
    let backoffMs = 1500
    while (!signal.aborted && !this.disposed) {
      const cfg = await this.loadConfig()
      if (!cfg.wechat.enabled) break
      const token = await this.safeCredential(CRED_WECHAT_TOKEN)
      if (!token) {
        this.wechatState = 'disconnected'
        this.wechatLastError = '缺少微信 bot_token，请重新扫码登录'
        await this.emitUpdated()
        break
      }

      const timeoutCtrl = new AbortController()
      const onParentAbort = () => timeoutCtrl.abort()
      signal.addEventListener('abort', onParentAbort, {once: true})
      const timer = setTimeout(() => timeoutCtrl.abort(), 35_000)

      try {
        const resp = await fetch(`${cfg.wechat.baseUrl}/ilink/bot/getupdates`, {
          method: 'POST',
          headers: wechatHeaders(token),
          body: JSON.stringify({
            get_updates_buf: cfg.wechat.getUpdatesBuf || '',
            base_info: {channel_version: '2.0.0'},
          }),
          signal: timeoutCtrl.signal,
        })
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`)
        }
        const data: any = await resp.json().catch(() => null)
        if (!data) throw new Error('响应不是有效 JSON')

        const ret = data.ret ?? data.errcode ?? 0
        if (ret === -14) {
          this.wechatState = 'expired'
          this.wechatLastError = '微信会话已过期（ret=-14），请重新扫码登录'
          cfg.wechat.enabled = false
          await this.saveConfig(cfg)
          this.pushLog({channel: 'wechat', direction: 'system', route: 'error', summary: this.wechatLastError})
          await this.emitUpdated()
          break
        }
        if (ret !== 0) {
          throw new Error(`iLink error ret=${ret}: ${data.errmsg || ''}`)
        }

        if (this.wechatState !== 'connected') {
          this.wechatState = 'connected'
          this.wechatLastError = ''
          await this.emitUpdated()
        }
        this.wechatLastActiveAt = now()
        backoffMs = 1500

        if (typeof data.get_updates_buf === 'string' && data.get_updates_buf !== cfg.wechat.getUpdatesBuf) {
          cfg.wechat.getUpdatesBuf = data.get_updates_buf
          await this.saveConfig(cfg)
        }

        const msgs: any[] = Array.isArray(data.msgs) ? data.msgs : []
        for (const msg of msgs) {
          if (signal.aborted) break
          await this.handleWechatInboundItem(msg, cfg, token)
        }
      } catch (e: any) {
        if (signal.aborted || this.disposed) break
        if (e?.name === 'AbortError') {
          // Normal long-poll idle timeout; continue immediately.
          continue
        }
        this.wechatState = 'error'
        this.wechatLastError = truncate(redactText(e?.message || String(e)), 140)
        await this.emitUpdated()
        await new Promise(resolve => {
          const t = setTimeout(resolve, backoffMs)
          t.unref?.()
          signal.addEventListener('abort', () => { clearTimeout(t); resolve(undefined) }, {once: true})
        })
        backoffMs = Math.min(backoffMs * 2, 30_000)
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', onParentAbort)
      }
    }
  }

  private async handleWechatInboundItem(msg: any, cfg: ImBotsConfigFile, token: string) {
    if (!msg || Number(msg.message_type) !== 1) return
    const fromUserId = String(msg.from_user_id || '').trim()
    if (!fromUserId) return
    // Fail-closed: strictly require a bound ownerUserId whitelist and exact sender match.
    if (!cfg.wechat.ownerUserId || fromUserId !== cfg.wechat.ownerUserId) {
      this.pushLog({
        channel: 'wechat',
        direction: 'system',
        senderId: fromUserId,
        route: 'control',
        summary: !cfg.wechat.ownerUserId
          ? '安全拦截：未绑定 ownerUserId 白名单，已拒收消息'
          : '安全拦截：非授权发送者消息已忽略',
      })
      void this.emitUpdated()
      return
    }

    const dedupKey = String(msg.message_id || msg.seq || '')
    if (dedupKey && pushBoundedSet(this.wechatSeenIds, dedupKey)) return

    if (typeof msg.context_token === 'string' && msg.context_token) {
      this.wechatContextTokens.set(fromUserId, msg.context_token)
    }

    const items: any[] = Array.isArray(msg.item_list) ? msg.item_list : []
    const texts: string[] = []
    for (const item of items) {
      if (item?.type === 1 && item?.text_item?.text) texts.push(String(item.text_item.text))
      else if (item?.voice_item?.text) texts.push(String(item.voice_item.text))
    }
    const text = texts.join('\n').trim()
    if (!text) return

    const contextToken = String(msg.context_token || this.wechatContextTokens.get(fromUserId) || '')
    await this.handleInboundMessage({
      channel: 'wechat',
      senderId: fromUserId,
      text,
      reply: async replyText => {
        await this.wechatSendText(cfg.wechat.baseUrl, token, fromUserId, contextToken, replyText)
      },
    })
  }

  private async wechatSendText(baseUrl: string, token: string, toUserId: string, contextToken: string, text: string) {
    const resp = await fetch(`${baseUrl}/ilink/bot/sendmessage`, {
      method: 'POST',
      headers: wechatHeaders(token),
      body: JSON.stringify({
        msg: {
          from_user_id: '',
          to_user_id: toUserId,
          client_id: shortId('wxm'),
          message_type: 2,
          message_state: 2,
          ...(contextToken ? {context_token: contextToken} : {}),
          item_list: [{type: 1, text_item: {text: String(text || '')}}],
        },
        base_info: {channel_version: '2.0.0'},
      }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!resp.ok) {
      throw new Error(`微信发送消息失败（HTTP ${resp.status}）`)
    }
  }

  // -------------------------------------------------------------------------
  // Channel B: Feishu / Lark `PBBP2` WebSocket Long Connection
  // -------------------------------------------------------------------------

  async feishuSave(input: {
    appId?: string
    appSecret?: string
    domain?: string
    allowedOpenIds?: string[]
    enabled?: boolean
  }): Promise<ImStatusSnapshot> {
    const cfg = await this.loadConfig()
    const appId = String(input?.appId ?? cfg.feishu.appId).trim()
    if (!appId) fail('E_INVALID', '请填写飞书 App ID')

    const incomingSecret = typeof input?.appSecret === 'string' ? input.appSecret.trim() : ''
    if (incomingSecret) {
      await this.ctx.host.setCredential(CRED_FEISHU_SECRET, incomingSecret)
      this.feishuTenantToken = ''
      this.feishuTenantTokenExpireAt = 0
    } else {
      const existing = await this.resolveFeishuSecret()
      if (!existing) {
        fail('E_INVALID', '请填写飞书 App Secret（或先在飞书 MCP 中配置）')
      }
    }

    cfg.feishu.appId = appId
    cfg.feishu.domain = normalizeUrl(input?.domain ?? cfg.feishu.domain, DEFAULT_FEISHU_DOMAIN)
    if (Array.isArray(input?.allowedOpenIds)) {
      cfg.feishu.allowedOpenIds = [...new Set(input.allowedOpenIds.map(x => String(x || '').trim()).filter(Boolean))]
    }
    cfg.feishu.enabled = input?.enabled !== undefined ? !!input.enabled : true
    await this.saveConfig(cfg)

    this.feishuLastError = ''
    this.stopFeishuWs()
    if (cfg.feishu.enabled) {
      void this.startFeishuWs()
    }
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  async feishuDisconnect(): Promise<ImStatusSnapshot> {
    this.stopFeishuWs()
    await this.ctx.host.setCredential(CRED_FEISHU_SECRET, null).catch(() => {})
    const cfg = await this.loadConfig()
    cfg.feishu.enabled = false
    cfg.feishu.appId = ''
    await this.saveConfig(cfg)
    this.feishuTenantToken = ''
    this.feishuTenantTokenExpireAt = 0
    this.feishuSeenIds.clear()
    this.feishuFragments.clear()
    this.feishuState = 'disconnected'
    this.feishuLastError = ''
    this.pushLog({channel: 'feishu', direction: 'system', route: 'control', summary: '已断开飞书长连接并清除密钥'})
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  private stopFeishuWs() {
    this.feishuWsAbort = true
    if (this.feishuPingTimer) { clearInterval(this.feishuPingTimer); this.feishuPingTimer = null }
    if (this.feishuReconnectTimer) { clearTimeout(this.feishuReconnectTimer); this.feishuReconnectTimer = null }
    if (this.feishuWs) {
      try { this.feishuWs.close() } catch {}
      this.feishuWs = null
    }
    if (this.feishuState === 'connected' || this.feishuState === 'connecting') {
      this.feishuState = 'disconnected'
    }
  }

  private scheduleFeishuReconnect() {
    if (this.disposed || this.feishuWsAbort) return
    if (this.feishuReconnectTimer) return
    const delay = Math.min(2000 * Math.pow(2, this.feishuReconnectAttempt), 60_000)
    this.feishuReconnectAttempt++
    this.feishuReconnectTimer = setTimeout(() => {
      this.feishuReconnectTimer = null
      if (!this.disposed && !this.feishuWsAbort) void this.startFeishuWs()
    }, delay)
    this.feishuReconnectTimer.unref?.()
  }

  private async startFeishuWs() {
    if (this.disposed) return
    const cfg = await this.loadConfig()
    if (!cfg.feishu.enabled || !cfg.feishu.appId) return
    const appSecret = await this.resolveFeishuSecret()
    if (!appSecret) {
      this.feishuState = 'error'
      this.feishuLastError = '缺少飞书 App Secret'
      await this.emitUpdated()
      return
    }

    this.feishuWsAbort = false
    this.feishuState = 'connecting'
    await this.emitUpdated()

    try {
      const resp = await fetch(`${cfg.feishu.domain}/callback/ws/endpoint`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'locale': 'zh',
        },
        body: JSON.stringify({
          AppID: cfg.feishu.appId,
          AppSecret: appSecret,
        }),
        signal: AbortSignal.timeout(15_000),
      })
      const data: any = await resp.json().catch(() => null)
      if (!resp.ok || !data || data.code !== 0 || !data.data?.URL) {
        throw new Error(`获取飞书 WS 端点失败（code=${data?.code ?? resp.status}）：${data?.msg || resp.statusText}`)
      }
      if (this.disposed || this.feishuWsAbort) return

      const wsUrl = String(data.data.URL)
      const clientCfg = data.data.ClientConfig || {}
      if (Number(clientCfg.PingInterval) > 0) {
        this.feishuPingIntervalMs = Math.max(15, Number(clientCfg.PingInterval)) * 1000
      }
      try {
        const parsedUrl = new URL(wsUrl)
        const sid = Number(parsedUrl.searchParams.get('service_id') || clientCfg.ServiceID || 0)
        this.feishuServiceId = Number.isFinite(sid) ? sid : 0
      } catch {
        this.feishuServiceId = 0
      }

      const ws = new WebSocket(wsUrl)
      ws.binaryType = 'arraybuffer'
      this.feishuWs = ws

      ws.addEventListener('open', () => {
        if (this.feishuWs !== ws) return
        this.feishuReconnectAttempt = 0
        this.feishuState = 'connected'
        this.feishuLastError = ''
        this.feishuLastActiveAt = now()
        this.pushLog({channel: 'feishu', direction: 'system', route: 'control', summary: '飞书 PBBP2 WebSocket 已连接'})
        this.startFeishuPingLoop(ws)
        void this.emitUpdated()
      })

      ws.addEventListener('message', ev => {
        if (this.feishuWs !== ws) return
        void this.handleFeishuWsMessage(ws, ev.data, cfg).catch(() => {})
      })

      ws.addEventListener('close', () => {
        if (this.feishuWs !== ws) return
        if (this.feishuPingTimer) { clearInterval(this.feishuPingTimer); this.feishuPingTimer = null }
        this.feishuWs = null
        if (!this.feishuWsAbort && !this.disposed) {
          this.feishuState = 'disconnected'
          void this.emitUpdated()
          this.scheduleFeishuReconnect()
        }
      })

      ws.addEventListener('error', () => {
        if (this.feishuWs !== ws) return
        this.feishuState = 'error'
        this.feishuLastError = '飞书 WebSocket 连接错误'
        void this.emitUpdated()
      })
    } catch (e: any) {
      if (this.disposed || this.feishuWsAbort) return
      this.feishuState = 'error'
      this.feishuLastError = truncate(redactText(e?.message || String(e)), 140)
      await this.emitUpdated()
      this.scheduleFeishuReconnect()
    }
  }

  private startFeishuPingLoop(ws: WebSocket) {
    if (this.feishuPingTimer) clearInterval(this.feishuPingTimer)
    this.feishuPingTimer = setInterval(() => {
      if (this.feishuWs !== ws || ws.readyState !== WebSocket.OPEN) return
      const ping = encodePbbp2Frame({
        SeqID: BigInt(Date.now()),
        LogID: 0n,
        service: this.feishuServiceId,
        method: 0,
        headers: [{key: 'type', value: 'ping'}],
      })
      try { ws.send(ping) } catch {}
    }, this.feishuPingIntervalMs)
    this.feishuPingTimer.unref?.()
  }

  private async handleFeishuWsMessage(ws: WebSocket, raw: any, cfg: ImBotsConfigFile) {
    let bytes: Uint8Array
    if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw)
    else if (raw instanceof Uint8Array) bytes = raw
    else if (typeof Blob !== 'undefined' && raw instanceof Blob) bytes = new Uint8Array(await raw.arrayBuffer())
    else return

    const frame = decodePbbp2Frame(bytes)
    this.feishuLastActiveAt = now()

    // Control frame (method === 0): pong may carry updated PingInterval
    if (frame.method === 0) {
      if (getHeader(frame.headers, 'type') === 'pong' && frame.payload?.length) {
        try {
          const pongCfg = JSON.parse(utf8Dec.decode(frame.payload))
          const nextSec = Number(pongCfg?.PingInterval || 0)
          if (nextSec > 0 && nextSec * 1000 !== this.feishuPingIntervalMs) {
            this.feishuPingIntervalMs = Math.max(15, nextSec) * 1000
            this.startFeishuPingLoop(ws)
          }
        } catch {}
      }
      return
    }

    // Data frame (method === 1): immediately ACK (<1s) before any slow processing
    const startMs = Date.now()
    const msgId = getHeader(frame.headers, 'message_id') || ''
    const sum = Number(getHeader(frame.headers, 'sum') || 1)
    const seq = Number(getHeader(frame.headers, 'seq') || 0)
    const ackHeaders = [...frame.headers, {key: 'biz_rt', value: String(Math.max(0, Date.now() - startMs))}]
    const ackFrame = encodePbbp2Frame({
      SeqID: frame.SeqID,
      LogID: frame.LogID,
      service: frame.service,
      method: frame.method,
      headers: ackHeaders,
      payloadEncoding: frame.payloadEncoding,
      payloadType: frame.payloadType,
      payload: utf8Enc.encode(JSON.stringify({code: 200})),
    })
    if (ws.readyState === WebSocket.OPEN) {
      try { ws.send(ackFrame) } catch {}
    }

    // Reassemble multi-part frames when sum > 1
    let payloadBytes = frame.payload || new Uint8Array(0)
    if (sum > 1 && msgId) {
      this.cleanupFeishuFragments()
      let entry = this.feishuFragments.get(msgId)
      if (!entry || entry.sum !== sum) {
        entry = {parts: new Array(sum).fill(undefined), received: 0, sum, ts: Date.now()}
        this.feishuFragments.set(msgId, entry)
      }
      if (seq >= 0 && seq < sum && !entry.parts[seq]) {
        entry.parts[seq] = payloadBytes
        entry.received++
      }
      if (entry.received < sum) return
      this.feishuFragments.delete(msgId)
      const totalLen = entry.parts.reduce((acc, p) => acc + (p?.length || 0), 0)
      const merged = new Uint8Array(totalLen)
      let off = 0
      for (const p of entry.parts) {
        if (p) { merged.set(p, off); off += p.length }
      }
      payloadBytes = merged
    }

    if (!payloadBytes.length) return
    let eventBody: any
    try { eventBody = JSON.parse(utf8Dec.decode(payloadBytes)) } catch { return }

    const eventType = String(eventBody?.header?.event_type || '')
    if (eventType !== 'im.message.receive_v1') return

    const message = eventBody?.event?.message
    const senderOpenId = String(eventBody?.event?.sender?.sender_id?.open_id || '').trim()
    const feishuMessageId = String(message?.message_id || msgId).trim()
    if (!feishuMessageId) return
    if (pushBoundedSet(this.feishuSeenIds, feishuMessageId)) return

    if (cfg.feishu.allowedOpenIds.length && (!senderOpenId || !cfg.feishu.allowedOpenIds.includes(senderOpenId))) {
      return
    }

    const text = parseFeishuMessageText(String(message?.message_type || ''), String(message?.content || ''))
    if (!text) return

    await this.handleInboundMessage({
      channel: 'feishu',
      senderId: senderOpenId,
      text,
      reply: async replyText => {
        await this.feishuReplyMessage(cfg.feishu.domain, cfg.feishu.appId, feishuMessageId, replyText)
      },
    })
  }

  private cleanupFeishuFragments() {
    const cutoff = Date.now() - FRAGMENT_TTL_MS
    for (const [k, v] of this.feishuFragments.entries()) {
      if (v.ts < cutoff) this.feishuFragments.delete(k)
    }
  }

  private async getFeishuTenantToken(domain: string, appId: string): Promise<string> {
    if (this.feishuTenantToken && Date.now() < this.feishuTenantTokenExpireAt) {
      return this.feishuTenantToken
    }
    const appSecret = await this.resolveFeishuSecret()
    if (!appSecret) fail('E_UNAVAILABLE', '缺少飞书 App Secret')
    const resp = await fetch(`${domain}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json; charset=utf-8'},
      body: JSON.stringify({app_id: appId, app_secret: appSecret}),
      signal: AbortSignal.timeout(15_000),
    })
    const data: any = await resp.json().catch(() => null)
    if (!resp.ok || !data || data.code !== 0 || !data.tenant_access_token) {
      throw new Error(`飞书获取 tenant_access_token 失败（code=${data?.code ?? resp.status}）：${data?.msg || resp.statusText}`)
    }
    const expireSec = Number(data.expire || 7200)
    this.feishuTenantToken = String(data.tenant_access_token)
    this.feishuTenantTokenExpireAt = Date.now() + expireSec * 1000 - Math.min(300_000, Math.floor((expireSec * 1000) / 2))
    return this.feishuTenantToken
  }

  private async feishuReplyMessage(domain: string, appId: string, messageId: string, text: string) {
    const token = await this.getFeishuTenantToken(domain, appId)
    const resp = await fetch(`${domain}/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reply`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        msg_type: 'text',
        content: JSON.stringify({text: String(text || '')}),
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const data: any = await resp.json().catch(() => null)
    if (!resp.ok || !data || data.code !== 0) {
      throw new Error(`飞书回复消息失败（code=${data?.code ?? resp.status}）：${data?.msg || resp.statusText}`)
    }
  }

  // -------------------------------------------------------------------------
  // Channel C: WeCom (企业微信) Group Robot Webhook
  // -------------------------------------------------------------------------

  async wecomSave(input: {webhookUrl?: string, enabled?: boolean}): Promise<ImStatusSnapshot> {
    const cfg = await this.loadConfig()
    const rawHook = typeof input?.webhookUrl === 'string' ? input.webhookUrl.trim() : ''
    if (rawHook) {
      let parsed: URL
      try { parsed = new URL(rawHook) } catch { fail('E_INVALID', '无效的企业微信 Webhook URL') }
      if (parsed!.protocol !== 'https:' && parsed!.protocol !== 'http:') {
        fail('E_INVALID', 'Webhook URL 必须为 https:// 或 http://')
      }
      await this.ctx.host.setCredential(CRED_WECOM_WEBHOOK, parsed!.toString())
    } else {
      const existing = await this.safeCredential(CRED_WECOM_WEBHOOK)
      if (!existing && input?.enabled !== false) {
        fail('E_INVALID', '请填写企业微信群机器人 Webhook URL')
      }
    }
    cfg.wecom.enabled = input?.enabled !== undefined ? !!input.enabled : true
    await this.saveConfig(cfg)
    this.wecomLastError = ''
    this.wecomState = cfg.wecom.enabled ? 'connected' : 'disconnected'
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  async wecomDisconnect(): Promise<ImStatusSnapshot> {
    await this.ctx.host.setCredential(CRED_WECOM_WEBHOOK, null).catch(() => {})
    const cfg = await this.loadConfig()
    cfg.wecom.enabled = false
    await this.saveConfig(cfg)
    this.wecomState = 'disconnected'
    this.wecomLastError = ''
    this.pushLog({channel: 'wecom', direction: 'system', route: 'control', summary: '已断开企业微信 Webhook 并清除密钥'})
    const status = await this.getStatus()
    this.ctx.rpc.notify('im/updated', status)
    return status
  }

  async wecomPush(content: string, msgtype: 'text' | 'markdown' = 'text'): Promise<{ok: true}> {
    const text = String(content || '').trim()
    if (!text) fail('E_INVALID', '推送内容不能为空')
    const hook = await this.safeCredential(CRED_WECOM_WEBHOOK)
    if (!hook) fail('E_UNAVAILABLE', '尚未配置企业微信群机器人 Webhook')
    const body = msgtype === 'markdown'
      ? {msgtype: 'markdown', markdown: {content: text}}
      : {msgtype: 'text', text: {content: text}}
    try {
      const resp = await fetch(hook!, {
        method: 'POST',
        headers: {'Content-Type': 'application/json; charset=utf-8'},
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000),
      })
      const data: any = await resp.json().catch(() => null)
      if (!resp.ok || (data && typeof data.errcode === 'number' && data.errcode !== 0)) {
        throw new Error(`企业微信推送失败（errcode=${data?.errcode ?? resp.status}）：${data?.errmsg || resp.statusText}`)
      }
      this.wecomState = 'connected'
      this.wecomLastError = ''
      this.wecomLastActiveAt = now()
      this.pushLog({channel: 'wecom', direction: 'out', route: 'push', summary: text})
      await this.emitUpdated()
      return {ok: true}
    } catch (e: any) {
      this.wecomState = 'error'
      this.wecomLastError = truncate(redactText(e?.message || String(e)), 140)
      this.pushLog({channel: 'wecom', direction: 'out', route: 'error', summary: this.wecomLastError})
      await this.emitUpdated()
      throw e
    }
  }

  async wecomTest(overrideUrl?: string): Promise<{ok: true}> {
    const raw = typeof overrideUrl === 'string' ? overrideUrl.trim() : ''
    if (!raw) {
      return this.wecomPush('Susie 企业微信机器人连接测试成功 ✓', 'text')
    }
    let parsed: URL
    try { parsed = new URL(raw) } catch { fail('E_INVALID', '无效的企业微信 Webhook URL') }
    const host = parsed!.hostname.toLowerCase()
    if (parsed!.protocol !== 'https:' || !(host === 'qyapi.weixin.qq.com' || host.endsWith('.weixin.qq.com'))) {
      fail('E_INVALID', '测试 Webhook URL 必须为合法的企业微信 HTTPS 地址（https://qyapi.weixin.qq.com/...）')
    }
    const text = 'Susie 企业微信机器人连接测试成功 ✓'
    const resp = await fetch(parsed!.toString(), {
      method: 'POST',
      headers: {'Content-Type': 'application/json; charset=utf-8'},
      body: JSON.stringify({msgtype: 'text', text: {content: text}}),
      signal: AbortSignal.timeout(12_000),
    })
    const data: any = await resp.json().catch(() => null)
    if (!resp.ok || (data && typeof data.errcode === 'number' && data.errcode !== 0)) {
      throw new Error(`企业微信推送失败（errcode=${data?.errcode ?? resp.status}）：${data?.errmsg || resp.statusText}`)
    }
    this.pushLog({channel: 'wecom', direction: 'out', route: 'push', summary: '[临时测试] ' + text})
    await this.emitUpdated()
    return {ok: true}
  }
}

// ---------------------------------------------------------------------------
// 4. Cordis Vertical Plugin: IM Bots RPCs & Agent Tool
// ---------------------------------------------------------------------------

export const imBotsPlugin = {
  name: 'plugin-im-bots',
  inject: ['rpc', 'imBots', 'tools'],
  apply(ctx: Context) {
    const m = (name: string, handler: (p: any) => any, description?: string) =>
      ctx.rpc.method(name, handler, {description, plugin: 'plugin-im-bots'})

    m('im.status', () => ctx.imBots.getStatus(), '获取三通道 IM 机器人连接状态、路由配置与最近 25 条日志')
    m('im.updateRouting', p => ctx.imBots.updateRouting(p || {}), '更新 IM 双模路由策略与默认标签')

    m('im.wechatStartQr', () => ctx.imBots.wechatStartQr(), '启动个人微信 iLink 扫码登录并返回二维码 SVG / DataURL')
    m('im.wechatPollQr', p => ctx.imBots.wechatPollQr(p?.qrcode), '轮询个人微信扫码状态（12s 超时）')
    m('im.wechatToggle', p => ctx.imBots.wechatToggle(p?.enabled !== false), '启停个人微信长轮询接收')
    m('im.wechatDisconnect', () => ctx.imBots.wechatDisconnect(), '断开个人微信并清除钥匙串中的 bot_token')

    m('im.feishuSave', p => ctx.imBots.feishuSave(p || {}), '保存飞书长连接配置（App Secret 存入钥匙串）并重连')
    m('im.feishuDisconnect', () => ctx.imBots.feishuDisconnect(), '断开飞书长连接并清除钥匙串中的 App Secret')

    m('im.wecomSave', p => ctx.imBots.wecomSave(p || {}), '保存企业微信群机器人 Webhook（存入钥匙串）')
    m('im.wecomDisconnect', () => ctx.imBots.wecomDisconnect(), '断开企业微信机器人并清除钥匙串中的 Webhook')
    m('im.wecomTest', p => ctx.imBots.wecomTest(typeof p?.webhookUrl === 'string' ? p.webhookUrl : undefined), '发送企业微信群机器人连通性测试消息（支持可选临时 webhookUrl，不覆盖钥匙串）')

    ctx.tools.register({
      name: 'im.pushWecom',
      plugin: 'plugin-im-bots',
      risk: 'write',
      description: '通过已配置的企业微信群机器人 Webhook，向企业微信群主动推送一条文本或 Markdown 消息。',
      parameters: {
        type: 'object',
        required: ['content'],
        properties: {
          content: {type: 'string', maxLength: 4000, description: '要推送的消息正文'},
          msgtype: {type: 'string', enum: ['text', 'markdown'], description: '消息格式，默认 text'},
        },
      },
      async run(args) {
        return ctx.imBots.wecomPush(String(args.content || ''), args.msgtype === 'markdown' ? 'markdown' : 'text')
      },
      summarize: a => `推送企业微信消息「${truncate(String(a.content || ''), 24)}」`,
    })
  },
}

// Stable error vocabulary shared by every service and surfaced over noe/1.
// Codes are part of the protocol contract: add new ones, never repurpose old ones.
export type ErrorCode =
  | 'E_INVALID'      // malformed params or arguments
  | 'E_NOT_FOUND'    // space, work, session, proposal... does not exist
  | 'E_CONFLICT'     // optimistic concurrency failure (file changed since read)
  | 'E_DENIED'       // policy or user denied the action
  | 'E_CANCELLED'    // run or request was cancelled
  | 'E_BUSY'         // a run is already active for this session
  | 'E_CORRUPT'      // persistent JSON/storage file is corrupted; write refused to prevent loss
  | 'E_PROVIDER'     // model provider failed
  | 'E_LIMIT'        // budget / size limit exceeded
  | 'E_UNAVAILABLE'  // capability not configured (no key, no host)
  | 'E_INTERNAL'

const rpcCodes: Record<ErrorCode, number> = {
  E_INVALID: -32602,
  E_NOT_FOUND: -32004,
  E_CONFLICT: -32009,
  E_DENIED: -32003,
  E_CANCELLED: -32800,
  E_BUSY: -32010,
  E_CORRUPT: -32011,
  E_PROVIDER: -32020,
  E_LIMIT: -32021,
  E_UNAVAILABLE: -32022,
  E_INTERNAL: -32603,
}

export class HearthError extends Error {
  code: ErrorCode
  data?: unknown
  constructor(code: ErrorCode, message: string, data?: unknown) {
    super(message)
    this.name = 'HearthError'
    this.code = code
    this.data = data
  }
  get rpcCode() { return rpcCodes[this.code] }
  toJSON() { return {code: this.rpcCode, message: this.message, data: {code: this.code, ...(this.data !== undefined ? {detail: this.data} : {})}} }
}

export const fail = (code: ErrorCode, message: string, data?: unknown): never => {
  throw new HearthError(code, message, data)
}

export function toHearthError(e: unknown): HearthError {
  if (e instanceof HearthError) return e
  if (e instanceof Error && e.name === 'AbortError') return new HearthError('E_CANCELLED', '已取消')
  const message = e instanceof Error ? e.message : String(e)
  return new HearthError('E_INTERNAL', message)
}

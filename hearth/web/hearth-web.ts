// WebView side of the Hearth bridge. Import from the NoefLare page:
//   import {connectHearth} from '../Hearth/dist/hearth-web.js'
//   const noe = await connectHearth()
//   noe.on('run/delta', p => ...)
//   await noe.request('agent.run', {...})
import {HearthClient} from '../src/protocol/client.ts'

declare global {
  interface Window {
    hearth?: {receive(message: any): void}
    webkit?: any
  }
}

export interface HearthConnection extends HearthClient {
  ready: Promise<any>
}

/**
 * Connect over the existing `shiju` WKScriptMessageHandler. Messages go out as
 * `{op: 'hearth', message}`; the native bridge pushes kernel messages back with
 * `window.hearth.receive(json)`. Re-initializes automatically after a kernel restart.
 */
export function connectHearth(opts: {client?: {name: string, version: string}, handler?: any} = {}): HearthConnection {
  const bridge = opts.handler || window.webkit?.messageHandlers?.shiju
  if (!bridge) throw new Error('Noe 只能在 NoefLare Mac 应用中使用')
  let deliver: (m: any) => void = () => {}
  window.hearth = {receive: (m: any) => deliver(typeof m === 'string' ? JSON.parse(m) : m)}
  const client = new HearthClient({
    send: message => { void bridge.postMessage({op: 'hearth', message}) },
    onMessage: h => { deliver = h },
  }) as HearthConnection
  const info = opts.client || {name: 'NoefLare-web', version: '1'}
  client.ready = client.initialize(info)
  client.on('kernel/restarted', () => { client.ready = client.initialize(info) })
  return client
}

export {HearthClient}

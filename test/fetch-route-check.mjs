// Verify the authenticated DSH Fetch route and its request validation.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-route-'))
process.env.DSH_HOME = home
process.env.PLAIN_TALK_DEFAULT = 'on'
delete process.env.DSH_PROFILE
delete process.env.DSH_PROFILE_DIR
fs.writeFileSync(path.join(home, 'plain-talk-vocab.json'), JSON.stringify({ version: 3, observations: {}, decisions: {}, pending: {}, preferences: {} }, null, 2))

const routes = []
const injections = []
const ctx = {
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  inject: (services, fn) => {
    injections.push(services)
    if (Array.isArray(services) && services.includes('connection')) {
      fn({ effect: (f) => f(), connection: { fetch: { register: (route) => { routes.push(route); return () => {} } } } })
    }
    return () => {}
  },
  on: () => () => {},
  systemPrompt: { section: () => () => {} },
  tools: { register: () => () => {} },
  logger: { info() {}, warn() {}, error() {}, debug() {} },
}
const mod = await import('../dsh/index.js')
mod.apply(ctx)

let failed = 0
const check = (label, ok, detail) => {
  if (!ok) failed += 1
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)))
}
const route = routes[0]
check('injects the DSH connection service', JSON.stringify(injections), JSON.stringify([['connection']]))
check('registers only one route', routes.length === 1, routes.length)
check('uses exact API path', route?.path === '/api/plain-talk/state', route?.path)
check('registers GET and POST only', JSON.stringify(route?.methods), JSON.stringify(['GET', 'POST']))
check('buffers request body through DSH', route?.requestBody === 'buffered', route?.requestBody)
check('uses Fetch route without raw handler', typeof route?.fetch === 'function' && !('handler' in route))

const call = async (url, init) => route.fetch(new Request(url, init))
const get = async (url) => {
  const res = await call('http://localhost/api/plain-talk/state' + url)
  return { status: res.status, body: await res.json() }
}
const post = async (body, headers = { 'content-type': 'application/json' }) => {
  const res = await call('http://localhost/api/plain-talk/state', { method: 'POST', headers, body })
  return { status: res.status, body: await res.json() }
}

let result = await get('?sessionId=fetch-test')
check('GET returns session state', result.status === 200 && result.body.enabled === true && result.body.sessionId === 'fetch-test', result)
result = await get('')
check('GET requires session id', result.status === 400, result.status)
result = await post('{"sessionId":"fetch-test","enabled":false}')
check('POST updates session state', result.status === 200 && result.body.enabled === false, result)
check('POST persists per-session state', JSON.parse(fs.readFileSync(path.join(home, 'plain-talk.json'), 'utf8')).sessions['fetch-test'].enabled === false)
result = await get('?sessionId=fetch-test')
check('GET reads the persisted session state', result.status === 200 && result.body.enabled === false, result)
result = await post('{')
check('POST rejects invalid JSON', result.status === 400, result.status)
result = await post('{"sessionId":"fetch-test","enabled":"false"}')
check('POST requires boolean enabled', result.status === 400, result.status)
result = await post('{"enabled":true}')
check('POST requires session id', result.status === 400, result.status)
result = await post('{"sessionId":"fetch-test","enabled":true}', { 'content-type': 'text/plain' })
check('POST rejects unsupported media type', result.status === 415, result.status)
result = await post('x'.repeat(8193))
check('POST rejects bodies larger than 8 KiB', result.status === 413, result.status)
result = await post('x'.repeat(8192))
check('8 KiB body is not rejected by the size limit', result.status !== 413, result.status)

fs.rmSync(home, { recursive: true, force: true })
console.log(failed === 0 ? 'fetch route check passed' : failed + ' failed')
process.exit(failed === 0 ? 0 : 1)

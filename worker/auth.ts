import { LiveError, isRecord } from '../src/domain/live'

export interface Principal {
  role: 'manager' | 'driver' | 'telematics'
  name: string
  depot: string
  driverId?: string
  vehicleId?: string
  provider?: string
}

interface Credential extends Principal { token: string }

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

/** Credentials come only from the AUTH_TOKENS secret. Missing or invalid configuration denies access. */
export async function authenticate(request: Request, secret: string | undefined): Promise<Principal> {
  if (!secret) throw new LiveError('Server authentication is not configured.', 503)
  let parsed: unknown
  try { parsed = JSON.parse(secret) } catch { throw new LiveError('Server authentication is not configured.', 503) }
  if (!Array.isArray(parsed)) throw new LiveError('Server authentication is not configured.', 503)

  const header = request.headers.get('Authorization')
  let token = header?.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    const protocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim())
    token = protocols.find((p) => p.startsWith('bearer.'))?.slice(7) ?? ''
  }
  if (!token) throw new LiveError('Authentication required.', 401)
  const given = await digest(token)
  let found: Credential | null = null
  for (const c of parsed) {
    if (!isRecord(c) || typeof c.token !== 'string' || c.token.length < 16) continue
    if (!['manager', 'driver', 'telematics'].includes(String(c.role))) continue
    const same = equal(given, await digest(c.token))
    if (same) found = c as unknown as Credential
  }
  if (!found) throw new LiveError('Invalid credentials.', 401)
  if (found.role === 'driver' && (!found.driverId || !found.vehicleId)) throw new LiveError('Driver credential is missing its assignment.', 403)
  if (found.role === 'telematics' && !found.provider) throw new LiveError('Telematics credential is missing its provider.', 403)
  const depot = found.depot || 'eagle-farm'
  if (!/^[a-z0-9-]+$/.test(depot)) throw new LiveError('Invalid depot.', 403)
  return {
    role: found.role, name: typeof found.name === 'string' && found.name ? found.name : found.role, depot,
    ...(found.driverId ? { driverId: found.driverId } : {}),
    ...(found.vehicleId ? { vehicleId: found.vehicleId } : {}),
    ...(found.provider ? { provider: found.provider } : {}),
  }
}

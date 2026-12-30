import { LiveError, parseTelemetry } from '../src/domain/live'
import type { TelemetryPoint } from '../src/domain/live'

/**
 * Server-side ingestion adapters. A vendor adapter converts that vendor's payload
 * into normalised points. Vendor-specific API formats depend on the operator's account,
 * so only the documented normalised format is shipped.
 */
export interface TelemetryAdapter {
  readonly id: string
  normalise(payload: unknown): TelemetryPoint[]
}

export const normalisedAdapter = (provider: string): TelemetryAdapter => ({
  id: provider,
  normalise(payload) {
    if (!Array.isArray(payload)) throw new LiveError('Expected an array of telemetry points.')
    if (payload.length === 0 || payload.length > 100) throw new LiveError('Send between 1 and 100 telemetry points.')
    return payload.map(parseTelemetry)
  },
})

const adapters = new Map<string, TelemetryAdapter>()

export function registerTelemetryAdapter(adapter: TelemetryAdapter): void {
  adapters.set(adapter.id, adapter)
}

export function telemetryAdapter(provider: string): TelemetryAdapter {
  return adapters.get(provider) ?? normalisedAdapter(provider)
}

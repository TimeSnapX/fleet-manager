// Generate credentials for local development only.
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'

const file = new URL('../worker/.dev.vars', import.meta.url)
const creds = [
  { token: randomBytes(24).toString('hex'), role: 'manager', name: 'Local manager', depot: 'eagle-farm' },
  { token: randomBytes(24).toString('hex'), role: 'driver', name: 'Local driver', depot: 'eagle-farm', driverId: 'driver-01', vehicleId: 'truck-01' },
]
try {
  fs.writeFileSync(file, "AUTH_TOKENS='" + JSON.stringify(creds) + "'\n", { flag: 'wx', mode: 0o600 })
  console.log('Created worker/.dev.vars')
} catch (e) {
  if (e.code === 'EEXIST') {
    console.error('worker/.dev.vars already exists; leaving it unchanged.')
    process.exitCode = 1
  } else throw e
}

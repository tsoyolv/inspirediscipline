import { networkInterfaces } from 'node:os'

// Limit the phone listener to private IPv4 addresses on local network adapters.
export function* phoneAddresses() {
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (!/^(en|wl|eth|wi-fi)/i.test(name)) continue
    for (const { address, family, internal } of addresses || []) {
      if (family !== 'IPv4' || internal || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
        continue
      yield { name, address }
    }
  }
}

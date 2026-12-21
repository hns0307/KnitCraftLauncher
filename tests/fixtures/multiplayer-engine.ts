import { parse } from 'smol-toml';
import { readPeerObservation } from '../../src/services/multiplayer/transport.js';
import type { EngineProcess } from '../../src/services/multiplayer/transport.js';
import type { Invitation } from '../../src/services/multiplayer/config.js';

export { acceptGuestProof, openGateway, probeMinecraft, verifyRoomHost } from '../../src/services/multiplayer/transport.js';

// Only the isolated test bundle resolves Electron and Windows engine calls to this module.
export const BrowserWindow = { fromWebContents: () => ({}) };
export const dialog = { showOpenDialog: async () => ({ canceled: false, filePaths: ['fixture.zip'] }) };
export const simulation = {
  gamePort: 0, gateway: 0, connected: true, starts: 0, stops: 0,
  running: new Map<'host' | 'guest', () => void>(),
};

/** Two synthetic LAN interfaces for address selection only. All real sockets bind to loopback. */
export function networkInterfaces() {
  const address = simulation.running.has('host') ? '192.168.42.11' : '192.168.42.10';
  return { fixture: [{ family: 'IPv4', internal: false, address, netmask: '255.255.255.0' }] };
}

/** Substitute the test-owned status server for the Windows JVM ownership check. */
export async function ownsWindowsSocket(_helper: string, pid: number, port: number, signal: AbortSignal) {
  return !signal.aborted && pid === process.pid && port === simulation.gamePort;
}

/** Connect the guest gateway directly to the signed host gateway in place of EasyTier. */
export async function freePort(address: string) {
  if (address === '127.0.0.1' && simulation.running.has('host')) return simulation.gateway;
  if (address === '192.168.42.10') return 51425;
  throw new Error('Unexpected fixture interface');
}

/** Simulate engine process lifetime and peer-list replies without launching executable files. */
export async function startEngine(_helper: string, _directory: string, _name: string, toml: string, _key: string,
  invitation: Invitation, role: 'host' | 'guest'): Promise<EngineProcess> {
  const host = role === 'host';
  if (host) simulation.gateway = invitation.gateway;
  if (simulation.running.has(role) || invitation.gateway !== simulation.gateway) throw new Error('Unexpected fixture route');
  simulation.starts++;
  let exit!: () => void;
  const ended = new Promise<void>(resolve => { exit = resolve; });
  simulation.running.set(role, exit);
  const config = parse(toml);
  const hostAddress = '198.51.100.' + invitation.roomSubnet;
  const guestAddress = '198.51.100.' + (invitation.roomSubnet === 1 ? 2 : 1);
  return {
    ended,
    async policy() {
      return Array.isArray(config.port_forward) && config.port_forward.length === (host ? 0 : 1);
    },
    async observe() {
      const local = [{ id: host ? '1' : '2', cost: 'Local', ipv4: host ? hostAddress : guestAddress }];
      const peer = {
        route: { peer_id: host ? 2 : 1, cost: 1, ipv4_addr: host ? guestAddress : hostAddress },
        peer: { conns: [{ noise_remote_static_pubkey: [...Buffer.from(invitation.hostKey, 'base64')],
          tunnel: { remote_addr: { url: 'tcp://192.168.42.10:51425' } } }] },
      };
      return readPeerObservation(local, simulation.connected && simulation.running.size === 2 ? [peer] : [], invitation, role);
    },
    async close() {
      simulation.stops++;
      simulation.running.delete(role);
      exit();
    },
  };
}

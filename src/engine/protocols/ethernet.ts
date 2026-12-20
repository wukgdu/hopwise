import type { Localized, Packet, Row } from '../types.ts';
import { clonePacket, findField } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { effectiveEtherType } from './helpers.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export function macTableRowId(switchId: string, mac: string, vlan = 1): string {
  return `mac:${switchId}:${mac.toLowerCase()}:${vlan}`;
}

export function learnMac(sim: Sim, switchId: string, mac: string, port: string, vlan = 1): Row {
  const table = sim.table(switchId, 'mac');
  const id = macTableRowId(switchId, mac, vlan);
  const existing = table.rows.find((r) => r.id === id);
  if (existing) {
    if (existing.cells.port !== port) {
      const updated: Row = {
        ...existing,
        cells: { ...existing.cells, port },
        meta: { ...(existing.meta ?? {}), reason: L('MAC 移动到新端口，更新表项', 'MAC moved to a new port; update entry') },
      };
      sim.updateTableRow(switchId, 'mac', updated, L('刷新 MAC 表项', 'Refresh MAC entry'), 'IEEE 802.3');
      return updated;
    }
    return existing;
  }
  const nowSec = Math.round(sim.now / 1000);
  const row: Row = {
    id,
    cells: { mac: mac.toLowerCase(), port, vlan: String(vlan), type: 'dynamic', age: String(nowSec) },
    meta: { source: L('源 MAC 学习', 'Source MAC learning'), rfc: 'IEEE 802.3' },
  };
  sim.emitTable(switchId, 'mac', row, L('从入端口学习源 MAC', 'Learn source MAC on ingress port'), 'IEEE 802.3');
  return row;
}

export function lookupMac(sim: Sim, switchId: string, mac: string, vlan = 1): Row | undefined {
  const table = sim.table(switchId, 'mac');
  return table.rows.find((r) => r.cells.mac?.toLowerCase() === mac.toLowerCase() && (r.cells.vlan === undefined || Number(r.cells.vlan) === vlan || vlan === 0));
}

export function macAge(sim: Sim, switchId: string, ageSeconds?: number): void {
  const ageSec = ageSeconds ?? Number(sim.param('mac.ageSeconds', 300));
  const table = sim.table(switchId, 'mac');
  const toRemove: string[] = [];
  for (const row of table.rows) {
    if (row.cells.type !== 'dynamic') continue;
    const updatedAt = row.meta?.updatedAt ?? 0;
    if (sim.now - updatedAt >= ageSec * 1000) toRemove.push(row.id);
  }
  if (toRemove.length > 0) {
    sim.emit('table.age', {
      node: switchId,
      table: { kind: 'mac' },
      data: { tableKind: 'mac', remove: toRemove, reason: L(`超过老化时间 ${ageSec}s`, `Exceeded aging time ${ageSec}s`) },
    });
    const t = sim.table(switchId, 'mac');
    for (const id of toRemove) {
      const i = t.rows.findIndex((r) => r.id === id);
      if (i >= 0) t.rows.splice(i, 1);
    }
  } else {
    sim.emit('table.age', { node: switchId, table: { kind: 'mac' }, data: { tableKind: 'mac', scanned: table.rows.length, ageSeconds: ageSec } });
  }
}

export function switchForward(
  sim: Sim,
  switchId: string,
  inIfaceId: string,
  packet: Packet,
  deliver: (packet: Packet, nodeId: string, ifaceId: string) => void,
): void {
  const ethFail = (reason: string) => sim.emit('net.drop', { node: switchId, iface: inIfaceId, packet: packet.id, data: { packetId: packet.id, reason } });
  const srcMac = String(findField(packet, 'eth.src')?.field.value ?? '');
  const dstMac = String(findField(packet, 'eth.dst')?.field.value ?? '');
  const vidField = findField(packet, 'vlan.vid');
  const vid = vidField ? Number(vidField.field.value) : undefined;
  const inIface = sim.iface(switchId, inIfaceId);
  const inName = inIface?.id ?? inIfaceId;
  const visitedSwitches = packet.floodVisited ?? [];
  if (visitedSwitches.includes(switchId) || visitedSwitches.length >= 32) {
    sim.emit('net.drop', {
      node: switchId, iface: inName, packet: packet.id,
      data: { packetId: packet.id, reason: 'flood-loop-guard', visited: [...visitedSwitches, switchId] },
    });
    return;
  }
  const nextVisited = [...visitedSwitches, switchId];
  const inStpState = stpPortState(sim, switchId, inName);
  if (inStpState && inStpState !== 'Forwarding') {
    sim.emit('net.drop', {
      node: switchId, iface: inName, packet: packet.id,
      data: { packetId: packet.id, reason: 'stp-port-not-forwarding', portState: inStpState },
    });
    return;
  }
  if (srcMac) learnMac(sim, switchId, srcMac, inName, vid ?? inIface?.vlan?.access ?? 1);
  const isBroadcast = dstMac.toLowerCase() === 'ff:ff:ff:ff:ff:ff';
  const isMulticast = /^[0-9a-f]{2}/i.test(dstMac) && (parseInt(dstMac.slice(0, 2), 16) & 1) === 1;
  const vlanForLookup = vid ?? inIface?.vlan?.access ?? 1;
  const matched = !isBroadcast && !isMulticast ? lookupMac(sim, switchId, dstMac, vlanForLookup) : undefined;
  if (isBroadcast || isMulticast) {
    const ports = outPorts(sim, switchId, inName, vid, inIface);
    sim.emit('net.flood', {
      node: switchId, iface: inName, packet: packet.id,
      data: { packetId: packet.id, reason: isBroadcast ? 'broadcast' : 'multicast', scope: vid ? `VLAN ${vid}` : 'broadcast-domain', ports },
    });
    for (const port of ports) {
      const copy = clonePacket(packet, `${packet.id}-${port}`);
      copy.floodVisited = nextVisited;
      const pl = portLink(sim, switchId, port);
      if (!pl.link || !pl.if) continue;
      sim.transmit({
        packet: copy, fromNode: switchId, iface: pl.if.id, linkId: pl.link.id,
        onArrive: (s, node, iface) => deliver(copy, node, iface),
      });
    }
    return;
  }
  if (matched) {
    const out = matched.cells.port;
    if (out === inName) {
      ethFail('filtered-same-port');
      return;
    }
    const outState = stpPortState(sim, switchId, out);
    if (outState && outState !== 'Forwarding') {
      sim.emit('net.drop', {
        node: switchId, iface: out, link: portLink(sim, switchId, out).link?.id, packet: packet.id,
        data: { packetId: packet.id, reason: 'stp-port-not-forwarding', portState: outState },
      });
      return;
    }
    const pl = portLink(sim, switchId, out);
    if (!pl.link || !pl.if) { ethFail('no-such-port'); return; }
    const copy = clonePacket(packet, `${packet.id}-${out}`);
    copy.floodVisited = nextVisited;
    sim.transmit({
      packet: copy, fromNode: switchId, iface: pl.if.id, linkId: pl.link.id,
      onArrive: (s, node, iface) => deliver(copy, node, iface),
    });
    return;
  }
  // unknown unicast flood
  const ports = outPorts(sim, switchId, inName, vid, inIface);
  sim.emit('net.flood', {
    node: switchId, iface: inName, packet: packet.id,
    data: { packetId: packet.id, reason: 'unknown-unicast', scope: vid ? `VLAN ${vid}` : 'broadcast-domain', ports, destination: dstMac },
  });
  for (const port of ports) {
    const copy = clonePacket(packet, `${packet.id}-${port}`);
    copy.floodVisited = nextVisited;
    const pl = portLink(sim, switchId, port);
    if (!pl.link || !pl.if) continue;
    sim.transmit({
      packet: copy, fromNode: switchId, iface: pl.if.id, linkId: pl.link.id,
      onArrive: (s, node, iface) => deliver(copy, node, iface),
    });
  }
}

function portLink(sim: Sim, nodeId: string, port: string) {
  const found = sim.linkForIface(nodeId, port);
  if (!found) return { link: undefined, if: undefined };
  const side = found.link.a.node === nodeId ? found.link.a : found.link.b;
  return { link: found.link, if: sim.iface(nodeId, side.iface) };
}

function stpPortState(sim: Sim, switchId: string, port: string): string | undefined {
  const table = sim.state.nodes[switchId]?.tables['stp.port'];
  if (!table) return undefined;
  return table.rows.find((r) => r.id === `stp.port:${switchId}:${port}`)?.cells.state;
}

function outPorts(sim: Sim, switchId: string, inPort: string, vid: number | undefined, inIface: ReturnType<Sim['iface']>): string[] {
  const ports: string[] = [];
  for (const link of sim.linksOf(switchId)) {
    if (!link.up) continue;
    const side = link.a.node === switchId ? link.a : link.b;
    const iface = sim.iface(switchId, side.iface);
    if (!iface || !iface.up || iface.id === inPort) continue;
    const stpState = stpPortState(sim, switchId, iface.id);
    if (stpState && stpState !== 'Forwarding') continue;
    const v = iface.vlan;
    if (v?.mode === 'access') {
      if (vid !== undefined && v.access !== undefined && vid !== v.access) continue;
    } else if (v?.mode === 'trunk') {
      const allowed = v.allowed;
      if (vid !== undefined && allowed && allowed.length > 0 && !allowed.includes(vid) && v.native !== vid) continue;
    }
    ports.push(iface.id);
  }
  void inIface;
  return ports;
}

export function etherTypeOf(packet: Packet): number {
  return effectiveEtherType(packet);
}

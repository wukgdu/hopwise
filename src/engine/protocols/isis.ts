import type { Localized, Packet, Row } from '../types.ts';
import { makeEthFrame, layerFields } from './helpers.ts';
import { serializeFields, ipToInt, networkAddress, maskToPrefix } from '../packet.ts';
import type { Sim } from '../sim.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

function systemIdOf(sim: Sim, nodeId: string): string {
  const mac = sim.macOf(nodeId).replace(/:/g, '');
  return mac.padStart(12, '0');
}

function lspIdOf(sim: Sim, nodeId: string): string {
  const sys = systemIdOf(sim, nodeId); // 6 bytes hex = 12 chars
  return `${sys.slice(0, 2)}:${sys.slice(2, 4)}:${sys.slice(4, 6)}:${sys.slice(6, 8)}:${sys.slice(8, 10)}:${sys.slice(10, 12)}:00:00`;
}

/**
 * ISO 8473 Annex C Fletcher checksum generation (also used by IS-IS LSP, RFC 1142 §7.3.11).
 * `bytes` is the checksummed region with the 2-byte checksum field zeroed; `checksumOffset`
 * is the 0-based position of the checksum field inside `bytes`.
 */
function isoFletcherChecksum(bytes: number[], checksumOffset: number): number {
  let c0 = 0;
  let c1 = 0;
  for (const b of bytes) {
    c0 = (c0 + (b & 0xff)) % 255;
    c1 = (c1 + c0) % 255;
  }
  const L = bytes.length;
  const n = checksumOffset + 1; // 1-based octet position of first checksum byte
  const mod = (v: number) => ((v % 255) + 255) % 255;
  let x = mod((L - n) * c0 - c1);
  let y = mod(c1 - (L - n + 1) * c0);
  if (x === 0) x = 255;
  if (y === 0) y = 255;
  return ((x << 8) | y) & 0xffff;
}

function ipTo4(ip: string): number[] {
  const n = ipToInt(ip);
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

function buildIsisPacket(
  sim: Sim,
  fromNode: string,
  toNode: string,
  defKey: 'isis.p2p' | 'isis.lsp',
  values: Record<string, number | string>,
  extraPayload: number[],
): { packet: Packet; checksum: number } {
  const link = sim.linksOf(fromNode).find((l) => sim.peerOf(l, fromNode).node === toNode && l.up) ?? sim.linksOf(fromNode)[0];
  const side = link.a.node === fromNode ? link.a : link.b;
  const iface = sim.iface(fromNode, side.iface);
  const peer = sim.peerOf(link, fromNode);
  const peerIface = sim.iface(peer.node, peer.iface);
  const headerLen = defKey === 'isis.lsp' ? 27 : 20;
  const pduLength = headerLen + extraPayload.length;
  const vals: Record<string, number | string> = {
    'isis.discriminator': 0x83,
    'isis.lengthIndicator': headerLen,
    'isis.versionProtocolExt': 1,
    'isis.idLength': 6,
    'isis.version': 1,
    'isis.eco': 0,
    'isis.userEco': 0,
    ...values,
  };
  if (defKey === 'isis.p2p') vals['isis.p2p.pduLength'] = pduLength;
  else {
    vals['isis.lsp.pduLength'] = pduLength;
    vals['isis.lsp.checksum'] = 0;
  }
  let checksum = 0;
  if (defKey === 'isis.lsp') {
    const headerBytes = serializeFields('isis.lsp', vals);
    const all = [...headerBytes, ...extraPayload];
    // RFC 1142 §7.3.11 / ISO 8473 Annex C: checksum covers LSP fields after Remaining Lifetime
    // (starting at LSP ID/Source ID) to end; checksum field is zeroed while computing and sits at
    // LSP offset 24..25 (region offset 12..13).
    checksum = isoFletcherChecksum(all.slice(12), 12);
    vals['isis.lsp.checksum'] = checksum;
  }
  const packet = makeEthFrame(sim, {
    dstMac: peerIface ? sim.macOf(peer.node, peerIface.id) : 'ff:ff:ff:ff:ff:ff',
    srcMac: sim.macOf(fromNode, iface?.id ?? side.iface),
    etherType: 0x0000, // IS-IS is normally carried over IEEE 802.3 LLC (ISO-SAP 0xFE), simplified here for the teaching model
    inner: [{ defKey, values: vals, payloadBytes: extraPayload }],
  });
  return { packet, checksum };
}

function sendIsis(sim: Sim, fromNode: string, toNode: string, defKey: 'isis.p2p' | 'isis.lsp', values: Record<string, number | string>, extraPayload: number[] = []): void {
  const link = sim.linksOf(fromNode).find((l) => sim.peerOf(l, fromNode).node === toNode && l.up);
  if (!link) return;
  const side = link.a.node === fromNode ? link.a : link.b;
  const iface = sim.iface(fromNode, side.iface);
  if (!iface) return;
  const { packet } = buildIsisPacket(sim, fromNode, toNode, defKey, values, extraPayload);
  sim.emit('app.send', { node: fromNode, iface: iface.id, packet: packet.id, data: { action: 'isis.send', pduType: Number(values['isis.pduType']) } });
  sim.transmit({ packet, fromNode, iface: iface.id, linkId: link.id, onArrive: (s, n, i) => dispatchFrame(s, n, i, packet) });
}

export function handleIsisFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const isis = packet.layers.find((l) => l.proto === 'isis');
  if (!isis) return;
  const f = layerFields(isis);
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: {
      action: 'isis.recv',
      pduType: Number(f['isis.pduType']),
      discriminator: f['isis.discriminator'],
      lengthIndicator: f['isis.lengthIndicator'],
    },
  });
}

function upsertIsisNeighbor(sim: Sim, nodeId: string, peerSysId: string, ifaceId: string, reason: Localized) {
  const id = `isis.neighbor:${nodeId}:${peerSysId}`;
  const row: Row = {
    id,
    cells: { systemId: peerSysId, iface: ifaceId, level: 'L1', state: 'Up', holding: '30' },
    meta: { source: L('IS-IS P2P IIH', 'IS-IS P2P IIH'), rfc: 'RFC 1142 §9.7' },
  };
  const table = sim.table(nodeId, 'isis.neighbor');
  if (table.rows.some((r) => r.id === id)) sim.updateTableRow(nodeId, 'isis.neighbor', row, reason, 'RFC 1142 §9.7');
  else sim.emitTable(nodeId, 'isis.neighbor', row, reason, 'RFC 1142 §9.7');
}

function routerLinks(sim: Sim) {
  return Object.values(sim.state.links).filter((l) => l.up && sim.state.nodes[l.a.node]?.kind === 'router' && sim.state.nodes[l.b.node]?.kind === 'router');
}

function routerIfaceOnLink(sim: Sim, linkId: string, nodeId: string): string | undefined {
  const link = sim.link(linkId);
  return link.a.node === nodeId ? link.a.iface : link.b.iface;
}

function stubPrefixes(sim: Sim, nodeId: string, routerPeerIfaces: Set<string>): string[] {
  const out: string[] = [];
  for (const i of sim.node(nodeId).ifaces) {
    if (!i.ip || !i.mask || routerPeerIfaces.has(i.id)) continue;
    if (i.ip.includes(':')) continue;
    const prefix = `${networkAddress(i.ip, i.mask)}/${maskToPrefix(i.mask)}`;
    if (!out.includes(prefix)) out.push(prefix);
  }
  return out;
}

export const isisActions = {
  'isis.l1-converge'(sim: Sim, _args: any) {
    const routers = Object.values(sim.state.nodes).filter((n) => n.kind === 'router').map((n) => n.id);
    const links = routerLinks(sim);
    if (routers.length === 0) return;
    // Build router-peer interface set and directly connected stub prefixes per router
    const peerIfacesByNode = new Map<string, Set<string>>();
    for (const r of routers) peerIfacesByNode.set(r, new Set());
    for (const l of links) {
      peerIfacesByNode.get(l.a.node)?.add(l.a.iface);
      peerIfacesByNode.get(l.b.node)?.add(l.b.iface);
    }
    // 1) P2P IIH exchange on each link
    for (const [idx, l] of links.entries()) {
      const a = l.a.node, b = l.b.node;
      const aIfaceKey = routerIfaceOnLink(sim, l.id, a)!;
      const bIfaceKey = routerIfaceOnLink(sim, l.id, b)!;
      const aIf = sim.iface(a, aIfaceKey), bIf = sim.iface(b, bIfaceKey);
      const sysA = systemIdOf(sim, a), sysB = systemIdOf(sim, b);
      sim.at(idx * 80, () => {
        sendIsis(sim, a, b, 'isis.p2p', {
          'isis.pduType': 17,
          'isis.p2p.circuitType': 3,
          'isis.p2p.sourceId': sysA,
          'isis.p2p.holdingTime': 30,
          'isis.p2p.localCircuitId': 1,
        });
        sendIsis(sim, b, a, 'isis.p2p', {
          'isis.pduType': 17,
          'isis.p2p.circuitType': 3,
          'isis.p2p.sourceId': sysB,
          'isis.p2p.holdingTime': 30,
          'isis.p2p.localCircuitId': 1,
        });
      });
      sim.at(idx * 80 + 15, () => {
        upsertIsisNeighbor(sim, a, sysB, aIf?.id ?? aIfaceKey, L(`收到 ${b} 的 P2P IIH（System ID ${sysB}），Level 1 邻接建立`, `P2P IIH from ${b} (System ID ${sysB}) received; Level 1 adjacency up`));
        upsertIsisNeighbor(sim, b, sysA, bIf?.id ?? bIfaceKey, L(`收到 ${a} 的 P2P IIH（System ID ${sysA}），Level 1 邻接建立`, `P2P IIH from ${a} (System ID ${sysA}) received; Level 1 adjacency up`));
        sim.emit('proto.decision', {
          node: a, iface: aIf?.id,
          data: {
            kind: 'isis.adjacency',
            neighbor: b, neighborSystemId: sysB, level: 1,
            note: L(`IS-IS Level 1 邻接建立：${a} ↔ ${b}（P2P IIH Type 17，AllL1ISs=01-80-C2-00-00-14 用于 LAN）`, `IS-IS Level 1 adjacency up: ${a} ↔ ${b} (P2P IIH Type 17; AllL1ISs=01-80-C2-00-00-14 is used on LANs)`),
            rfc: 'RFC 1142 §9.7',
          },
        });
      });
      void aIf; void bIf;
    }
    // 2) Each router originates an L1 LSP (Type 18) and floods to neighbors; neighbor installs in LSDB
    routers.forEach((r, i) => {
      const iface = sim.node(r).ifaces.find((x) => x.ip && !x.ip.includes(':')) ?? sim.node(r).ifaces[0];
      const tlvPayload = iface?.ip ? [132, 4, ...ipTo4(iface.ip)] : [];
      const values = {
        'isis.pduType': 18,
        'isis.lsp.remainingLifetime': 1200,
        'isis.lsp.lspId': lspIdOf(sim, r),
        'isis.lsp.seq': 0x00000001,
        'isis.lsp.flags': 0x01,
      };
      const lspId = lspIdOf(sim, r);
      // compute checksum once for display table
      const probe = buildIsisPacket(sim, r, r, 'isis.lsp', values, tlvPayload);
      const checksumHex = '0x' + probe.checksum.toString(16).padStart(4, '0');
      sim.at(120 + i * 30, () => {
        sendIsis(sim, r, r, 'isis.lsp', values, tlvPayload);
        const firstLink = sim.linksOf(r).find((l) => l.up && sim.state.nodes[sim.peerOf(l, r).node]?.kind === 'router');
        if (!firstLink) return;
        const firstPeer = sim.peerOf(firstLink, r).node;
        // send to all router neighbors by temporarily overriding link selection: build each neighbor packet
        for (const l of links) {
          if (l.a.node !== r && l.b.node !== r) continue;
          const peerNode = sim.peerOf(l, r).node;
          const side = l.a.node === r ? l.a : l.b;
          const outIf = sim.iface(r, side.iface);
          if (!outIf) continue;
          const pktInfo = buildIsisPacket(sim, r, peerNode, 'isis.lsp', values, tlvPayload);
          const pkt = pktInfo.packet;
          sim.emit('app.send', { node: r, iface: outIf.id, packet: pkt.id, data: { action: 'isis.send', pduType: 18 } });
          sim.transmit({ packet: pkt, fromNode: r, iface: outIf.id, linkId: l.id, onArrive: (s, n, i) => dispatchFrame(s, n, i, pkt) });
          sim.at(25, () => {
            const rowId = `isis.lsdb:${peerNode}:${lspId}`;
            const row: Row = {
              id: rowId,
              cells: { lspId, seq: '0x00000001', lifetime: '1200', checksum: checksumHex, flags: '0x01', metric: String(l.cost ?? 10), source: r },
              meta: { source: L(`从 ${r} 泛洪收到 L1 LSP`, `L1 LSP flooded from ${r}`), rfc: 'RFC 1142 §9.8 / §9.14' },
            };
            const table = sim.table(peerNode, 'isis.lsdb');
            if (table.rows.some((x) => x.id === rowId)) sim.updateTableRow(peerNode, 'isis.lsdb', row, L('刷新 IS-IS LSDB', 'Refresh IS-IS LSDB'), 'RFC 1142 §9.8');
            else sim.emitTable(peerNode, 'isis.lsdb', row, L('写入 IS-IS LSDB', 'Install into IS-IS LSDB'), 'RFC 1142 §9.8');
          });
        }
        void firstPeer;
      });
    });
    const lastBase = 120 + Math.max(0, routers.length - 1) * 30 + 60;
    // 3) SPF over Level 1 router links; install stub-prefix routes
    sim.at(lastBase + 40, () => {
      const routerCosts = new Map<string, Map<string, { cost: number; iface: string; neighbor: string }>>();
      for (const r of routers) routerCosts.set(r, new Map());
      for (const l of links) {
        const cost = l.cost ?? 10;
        const aIf = sim.iface(l.a.node, l.a.iface), bIf = sim.iface(l.b.node, l.b.iface);
        routerCosts.get(l.a.node)?.set(l.b.node, { cost, iface: aIf?.id ?? l.a.iface, neighbor: l.b.node });
        routerCosts.get(l.b.node)?.set(l.a.node, { cost, iface: bIf?.id ?? l.b.iface, neighbor: l.a.node });
      }
      const stubs = new Map<string, string[]>();
      for (const r of routers) stubs.set(r, stubPrefixes(sim, r, peerIfacesByNode.get(r) ?? new Set()));
      for (const src of routers) {
        const dist = new Map<string, number>(routers.map((r) => [r, r === src ? 0 : Infinity]));
        const prev = new Map<string, string>();
        const visited = new Set<string>();
        for (let iter = 0; iter < routers.length; iter++) {
          let u: string | undefined; let best = Infinity;
          for (const r of routers) {
            const d = dist.get(r)!;
            if (!visited.has(r) && d < best) { best = d; u = r; }
          }
          if (!u || best === Infinity) break;
          visited.add(u);
          for (const [v, edge] of routerCosts.get(u) ?? []) {
            if (visited.has(v)) continue;
            const nd = best + edge.cost;
            if (nd < dist.get(v)!) { dist.set(v, nd); prev.set(v, u); }
          }
        }
        const added: Row[] = [];
        for (const dst of routers) {
          if (dst === src) continue;
          const d = dist.get(dst);
          if (!Number.isFinite(d)) continue;
          let cur = dst;
          while (prev.get(cur) !== src && prev.get(cur) !== undefined) cur = prev.get(cur)!;
          const firstHop = prev.get(cur);
          if (!firstHop) continue;
          const edge = routerCosts.get(src)?.get(firstHop);
          const targetIface = sim.iface(firstHop)?.ip ?? systemIdOf(sim, firstHop);
          for (const prefix of stubs.get(dst) ?? []) {
            const id = `route:${src}:${prefix}`;
            const row: Row = {
              id,
              cells: { prefix, nextHop: targetIface, iface: edge?.iface ?? sim.iface(src)?.id ?? '', metric: String(d), source: 'IS-IS L1' },
              meta: { source: L(`IS-IS SPF（经 ${firstHop} 到 ${dst}）`, `IS-IS SPF (via ${firstHop} to ${dst})`), rfc: 'RFC 1142 §7.2.6' },
            };
            added.push(row);
          }
        }
        const table = sim.table(src, 'route');
        for (const row of added) {
          const exists = table.rows.some((r) => r.id === row.id);
          if (exists) sim.updateTableRow(src, 'route', row, L('IS-IS SPF 更新路由', 'IS-IS SPF updates route'), 'RFC 1142 §7.2.6');
          else sim.emitTable(src, 'route', row, L('IS-IS SPF 安装路由', 'IS-IS SPF installs route'), 'RFC 1142 §7.2.6');
        }
        sim.emit('proto.decision', {
          node: src,
          data: {
            kind: 'isis.spf',
            roots: src,
            routes: added.map((r) => ({ prefix: r.cells.prefix, metric: r.cells.metric, nextHop: r.cells.nextHop })),
            note: L(`IS-IS Level 1 SPF：以 ${src} 为根计算最短路径树并安装 ${added.length} 条前缀路由（本示例链路度量 ${links[0]?.cost ?? 10}，最大链路度量 63）`, `IS-IS Level 1 SPF: shortest-path tree rooted at ${src}, installing ${added.length} prefix routes (sample link metric ${links[0]?.cost ?? 10}; MaxLinkMetric = 63)`),
            rfc: 'RFC 1142 §7.2.6',
          },
        });
      }
    });
  },
};

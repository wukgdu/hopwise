import type { Localized, Packet } from '../types.ts';
import {
  buildPacket, findLayer, findField, layerFields, setField, checksum16,
  serializeFields, ipToInt, recomputeIPv4Checksum, recomputeEthernetFcs,
} from '../packet.ts';
import type { Sim } from '../sim.ts';
import { makeEthFrame } from './helpers.ts';
import { resolveArp } from './arp.ts';
import { dispatchFrame } from './dispatch.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

interface DhcpSession {
  clientNode: string;
  serverNode: string;
  clientIface: string;
  serverIface: string;
  clientMac: string;
  serverIp: string;
  offeredIp: string;
  mask: string;
  gateway: string;
  dns: string;
  xid: number;
  leaseSeconds: number;
  relayNode?: string;
  relayIface?: string;
  clientLinkIface?: string;
}

const sessions = new WeakMap<Sim, DhcpSession>();

function getSession(sim: Sim): DhcpSession | undefined {
  return sessions.get(sim);
}

function padMac(mac: string): string {
  const parts = mac.split(':');
  while (parts.length < 16) parts.push('00');
  return parts.join(':');
}

function dhcpValues(session: DhcpSession, mode: 'discover' | 'offer' | 'request' | 'ack', giaddr = '0.0.0.0', hops = 0, ciaddr = '0.0.0.0', unicast = false): Record<string, number | string> {
  const msgType = mode === 'discover' ? 1 : mode === 'offer' ? 2 : mode === 'request' ? 3 : 5;
  const base: Record<string, number | string> = {
    'dhcp.op': mode === 'discover' || mode === 'request' ? 1 : 2,
    'dhcp.htype': 1, 'dhcp.hlen': 6, 'dhcp.hops': hops,
    'dhcp.xid': session.xid,
    'dhcp.secs': 0,
    'dhcp.flags': 0x8000,
    'dhcp.ciaddr': ciaddr,
    'dhcp.yiaddr': mode === 'offer' || mode === 'ack' ? session.offeredIp : '0.0.0.0',
    'dhcp.siaddr': mode === 'offer' || mode === 'ack' ? session.serverIp : '0.0.0.0',
    'dhcp.giaddr': giaddr,
    'dhcp.chaddr': padMac(session.clientMac),
    'dhcp.sname': '',
    'dhcp.file': '',
    'dhcp.cookie': 0x63825363,
    'dhcp.msgType': msgType,
  };
  if (mode === 'offer' || mode === 'ack') {
    base['dhcp.serverId'] = session.serverIp;
    base['dhcp.leaseTime'] = `0x${session.leaseSeconds.toString(16).padStart(8, '0')}`;
    base['dhcp.subnetMask'] = session.mask;
    base['dhcp.router'] = session.gateway;
    base['dhcp.dns'] = session.dns;
  }
  if (mode === 'request' || mode === 'discover') {
    base['dhcp.requestedIp'] = session.offeredIp;
  }
  if (mode === 'request') base['dhcp.serverId'] = session.serverIp;
  void unicast;
  return base;
}

function ipBytes(ip: string): number[] {
  const n = ipToInt(ip) >>> 0;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function uint32Bytes(n: number): number[] {
  const v = n >>> 0;
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function dhcpOptionBytes(session: DhcpSession, mode: 'discover' | 'offer' | 'request' | 'ack'): number[] {
  const msgType = mode === 'discover' ? 1 : mode === 'offer' ? 2 : mode === 'request' ? 3 : 5;
  const out: number[] = [];
  const tlv = (code: number, value: number[]) => out.push(code, value.length, ...value);
  tlv(53, [msgType]);
  if (mode === 'offer' || mode === 'ack') {
    tlv(54, ipBytes(session.serverIp));
    tlv(51, uint32Bytes(session.leaseSeconds));
    tlv(1, ipBytes(session.mask));
    tlv(3, ipBytes(session.gateway));
    tlv(6, ipBytes(session.dns));
  }
  if (mode === 'request' || mode === 'discover') tlv(50, ipBytes(session.offeredIp));
  if (mode === 'request') tlv(54, ipBytes(session.serverIp));
  out.push(255); // End option
  return out;
}

function buildDhcpFrame(sim: Sim, opts: {
  mode: 'discover' | 'offer' | 'request' | 'ack';
  srcIp: string; dstIp: string;
  dstMac: string; srcMac: string;
  giaddr?: string; hops?: number; ciaddr?: string;
}): Packet {
  const session = getSession(sim)!;
  const dhcpVals = dhcpValues(session, opts.mode, opts.giaddr ?? '0.0.0.0', opts.hops ?? 0, opts.ciaddr ?? '0.0.0.0');
  const optionBytes = dhcpOptionBytes(session, opts.mode);
  const dhcpLen = 240 + optionBytes.length;
  const isBootpReq = opts.mode === 'discover' || opts.mode === 'request';
  const srcPort = isBootpReq ? 68 : 67;
  const dstPort = isBootpReq ? 67 : 68;
  const packet = makeEthFrame(sim, {
    dstMac: opts.dstMac,
    srcMac: opts.srcMac,
    etherType: 0x0800,
    inner: [
      {
        defKey: 'ipv4',
        values: {
          'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.dscp': 0, 'ipv4.ecn': 0,
          'ipv4.totalLen': 20 + 8 + dhcpLen,
          'ipv4.id': sim.packetId('x').length & 0xffff,
          'ipv4.flags': 0, 'ipv4.fragOffset': 0,
          'ipv4.ttl': 64, 'ipv4.proto': 17,
          'ipv4.src': opts.srcIp, 'ipv4.dst': opts.dstIp,
          'ipv4.checksum': 0,
        },
      },
      {
        defKey: 'udp',
        values: {
          'udp.srcPort': srcPort, 'udp.dstPort': dstPort,
          'udp.length': 8 + dhcpLen,
          'udp.checksum': 0,
        },
      },
      { defKey: 'dhcp', values: dhcpVals, payloadBytes: optionBytes },
    ],
  });
  const ip = findLayer(packet, 'ipv4', 0)!;
  recomputeIPv4Checksum(ip);
  // UDP checksum over pseudo-header + UDP + DHCP fixed bytes + options
  const udp = findLayer(packet, 'udp', 0)!;
  const dhcpLayer = findLayer(packet, 'dhcp', 0)!;
  const udpFields = layerFields(udp);
  udpFields['udp.checksum'] = 0;
  const udpBytes = serializeFields('udp', udpFields);
  const dhcpBytes = [...serializeFields('dhcp', layerFields(dhcpLayer)), ...optionBytes];
  const src = ipToInt(opts.srcIp), dst = ipToInt(opts.dstIp);
  const pseudo = [
    (src >>> 24) & 255, (src >>> 16) & 255, (src >>> 8) & 255, src & 255,
    (dst >>> 24) & 255, (dst >>> 16) & 255, (dst >>> 8) & 255, dst & 255,
    0, 17,
    ((udpBytes.length + dhcpBytes.length) >> 8) & 255, (udpBytes.length + dhcpBytes.length) & 255,
  ];
  let csum = checksum16([...pseudo, ...udpBytes, ...dhcpBytes]);
  if (csum === 0) csum = 0xffff;
  setField(udp, 'udp.checksum', csum);
  recomputeEthernetFcs(packet);
  return packet;
}

function sendDhcpPacket(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  sim.emit('app.send', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'dhcp.send' } });
  sim.transmit({
    packet, fromNode: nodeId, iface: ifaceId,
    onArrive: (s, n, i) => dispatchFrame(s, n, i, packet),
  });
}

export function dhcpAction(sim: Sim, args: any): DhcpSession {
  const clientNode = String(args.client ?? args.from ?? 'PC-A');
  const serverNode = String(args.server ?? args.to ?? 'R1');
  const clientNodeObj = sim.node(clientNode);
  const serverNodeObj = sim.node(serverNode);
  const clientIface = sim.iface(clientNode, args.clientIface) ?? clientNodeObj.ifaces[0];
  const serverIface = sim.iface(serverNode, args.serverIface) ?? serverNodeObj.ifaces[0];
  const session: DhcpSession = {
    clientNode, serverNode,
    clientIface: clientIface.id,
    serverIface: serverIface.id,
    clientMac: sim.macOf(clientNode, clientIface.id),
    serverIp: serverIface.ip ?? '10.0.0.1',
    offeredIp: String(args.offeredIp ?? sim.param('dhcp.offeredIp', '10.0.0.50')),
    mask: String(args.mask ?? sim.param('dhcp.mask', '255.255.255.0')),
    gateway: String(args.gateway ?? sim.param('dhcp.gateway', '10.0.0.1')),
    dns: String(args.dns ?? sim.param('dhcp.dns', '10.0.0.1')),
    xid: Number(args.xid ?? 0x12345678),
    leaseSeconds: Number(args.leaseSeconds ?? sim.param('dhcp.leaseSeconds', 3600)),
    relayNode: args.relay ? String(args.relay) : undefined,
  };
  if (session.relayNode) {
    const relay = sim.node(session.relayNode);
    const relayIface = sim.iface(session.relayNode, args.relayIface) ?? relay.ifaces[0];
    session.relayIface = relayIface?.id;
    const towardClient = sim.linkForIface(session.relayNode, session.relayIface);
    session.clientLinkIface = towardClient ? sim.iface(session.relayNode, towardClient.peerIface.id)?.id ?? session.relayIface : session.relayIface;
    // actually keep the relay interface that faces the client: find link to client or link from client
    const directToClient = sim.linksOf(clientNode).find((l) => sim.peerOf(l, clientNode).node === session.relayNode);
    if (directToClient) {
      const side = directToClient.a.node === session.relayNode ? directToClient.a : directToClient.b;
      session.clientLinkIface = sim.iface(session.relayNode, side.iface)?.id;
    }
  }
  sessions.set(sim, session);
  return session;
}

export function handleDhcpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const session = getSession(sim);
  const udp = findLayer(packet, 'udp', 0);
  const dhcpLayer = findLayer(packet, 'dhcp', 0);
  const ip = findLayer(packet, 'ipv4', 0);
  if (!session || !udp || !dhcpLayer || !ip) return;
  const uf = layerFields(udp);
  const df = layerFields(dhcpLayer);
  const ipf = layerFields(ip);
  const dstPort = Number(uf['udp.dstPort']);
  const msgType = Number(df['dhcp.msgType']);
  const giaddr = String(df['dhcp.giaddr']);
  const hops = Number(df['dhcp.hops']);
  const relayed = session.relayNode === nodeId;

  // Relay handling
  if (relayed) {
    if (msgType === 1 || msgType === 3) {
      if (giaddr === '0.0.0.0') {
        const relayIface = sim.iface(nodeId, ifaceId);
        const relayIp = relayIface?.ip ?? '10.0.0.1';
        sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'dhcp.relay', msgType, giaddr: relayIp } });
        // forward unicast to server
        const serverIp = session.serverIp;
        resolveArp(sim, nodeId, serverIp, (dstMac, outIf) => {
          const fwd = buildDhcpFrame(sim, {
            mode: msgType === 1 ? 'discover' : 'request',
            srcIp: sim.ipOf(nodeId, outIf) ?? relayIp,
            dstIp: serverIp,
            dstMac,
            srcMac: sim.macOf(nodeId, outIf),
            giaddr: relayIp,
            hops: hops + 1,
          });
          sendDhcpPacket(sim, nodeId, outIf, fwd);
        });
        return;
      }
    }
    if (msgType === 2 || msgType === 5) {
      // forward server reply to client broadcast on client-facing interface
      const clientIface = sim.iface(nodeId, session.clientLinkIface) ?? sim.iface(nodeId, session.relayIface);
      const fwd = buildDhcpFrame(sim, {
        mode: msgType === 2 ? 'offer' : 'ack',
        srcIp: giaddr,
        dstIp: '255.255.255.255',
        dstMac: 'ff:ff:ff:ff:ff:ff',
        srcMac: sim.macOf(nodeId, clientIface!.id),
        giaddr,
        hops,
      });
      sendDhcpPacket(sim, nodeId, clientIface!.id, fwd);
      return;
    }
  }

  if (nodeId === session.serverNode && dstPort === 67) {
    if (msgType === 1) {
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'dhcp.discover', xid: df['dhcp.xid'] } });
      // Offer: broadcast to client; in relay scenario reply to relay giaddr unicast
      if (giaddr !== '0.0.0.0' && session.relayNode) {
        resolveArp(sim, nodeId, giaddr, (dstMac, outIf) => {
          const offer = buildDhcpFrame(sim, {
            mode: 'offer', srcIp: session.serverIp, dstIp: giaddr, dstMac,
            srcMac: sim.macOf(nodeId, outIf), giaddr, hops,
          });
          sendDhcpPacket(sim, nodeId, outIf, offer);
        });
      } else {
        const outIf = sim.iface(nodeId, ifaceId)?.id ?? session.serverIface;
        const offer = buildDhcpFrame(sim, {
          mode: 'offer', srcIp: session.serverIp, dstIp: '255.255.255.255',
          dstMac: 'ff:ff:ff:ff:ff:ff', srcMac: sim.macOf(nodeId, outIf),
        });
        sendDhcpPacket(sim, nodeId, outIf, offer);
      }
      return;
    }
    if (msgType === 3) {
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'dhcp.request', xid: df['dhcp.xid'] } });
      if (giaddr !== '0.0.0.0' && session.relayNode) {
        resolveArp(sim, nodeId, giaddr, (dstMac, outIf) => {
          const ack = buildDhcpFrame(sim, {
            mode: 'ack', srcIp: session.serverIp, dstIp: giaddr, dstMac,
            srcMac: sim.macOf(nodeId, outIf), giaddr, hops,
          });
          sendDhcpPacket(sim, nodeId, outIf, ack);
        });
      } else {
        const outIf = sim.iface(nodeId, ifaceId)?.id ?? session.serverIface;
        const ack = buildDhcpFrame(sim, {
          mode: 'ack', srcIp: session.serverIp, dstIp: '255.255.255.255',
          dstMac: 'ff:ff:ff:ff:ff:ff', srcMac: sim.macOf(nodeId, outIf),
        });
        sendDhcpPacket(sim, nodeId, outIf, ack);
      }
      return;
    }
  }

  if (nodeId === session.clientNode && dstPort === 68) {
    if (msgType === 2) {
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'dhcp.offer', offered: df['dhcp.yiaddr'] } });
      sim.emit('proto.decision', {
        node: nodeId,
        data: {
          kind: 'dhcp.offer',
          offered: df['dhcp.yiaddr'],
          serverId: df['dhcp.serverId'],
          note: L(`收到 OFFER ${df['dhcp.yiaddr']}，发送 REQUEST 选择该服务器`, `OFFER ${df['dhcp.yiaddr']} received; send REQUEST selecting server`),
          rfc: 'RFC 2131 §3.1',
        },
      });
      const req = buildDhcpFrame(sim, {
        mode: 'request', srcIp: '0.0.0.0', dstIp: '255.255.255.255',
        dstMac: 'ff:ff:ff:ff:ff:ff', srcMac: session.clientMac,
      });
      sendDhcpPacket(sim, nodeId, ifaceId, req);
      return;
    }
    if (msgType === 5) {
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'dhcp.ack', ip: df['dhcp.yiaddr'], mask: df['dhcp.subnetMask'] } });
      emitDhcpAcquired(sim, session);
      return;
    }
  }
}

function emitDhcpAcquired(sim: Sim, session: DhcpSession): void {
  sim.emit('explain.marker', {
    node: session.clientNode,
    data: {
      text: L(`DHCPACK：接口获得地址 ${session.offeredIp}/${session.mask}，网关 ${session.gateway}`, `DHCPACK: interface configured with ${session.offeredIp}/${session.mask}, gateway ${session.gateway}`),
    },
  });
  sim.emit('explain.marker', {
    node: session.clientNode,
    data: {
      nodeId: session.clientNode,
      ifaceUpdate: {
        ifaceId: session.clientIface,
        patch: { ip: session.offeredIp, mask: session.mask },
      },
    },
  });
}

export const dhcpActions = {
  'dhcp.dora'(sim: Sim, args: any) {
    const session = dhcpAction(sim, args);
    const discover = buildDhcpFrame(sim, {
      mode: 'discover', srcIp: '0.0.0.0', dstIp: '255.255.255.255',
      dstMac: 'ff:ff:ff:ff:ff:ff', srcMac: session.clientMac,
    });
    sendDhcpPacket(sim, session.clientNode, session.clientIface, discover);
  },
  'dhcp.renew'(sim: Sim, args: any) {
    let session = getSession(sim);
    if (!session) session = dhcpAction(sim, args);
    const iface = sim.iface(session.clientNode, session.clientIface);
    const ciaddr = iface?.ip ?? session.offeredIp;
    sim.timer(session.clientNode, 'DHCP T1 (Renewal)', Math.round(session.leaseSeconds * 500), () => {
      sim.emit('explain.marker', {
        node: session!.clientNode,
        data: { text: L(`T1 到期：向服务器 ${session!.serverIp} 单播 DHCPREQUEST 续租（ciaddr=${ciaddr}）`, `T1 expired: unicast DHCPREQUEST to ${session!.serverIp} to renew (ciaddr=${ciaddr})`) },
      });
      resolveArp(sim, session!.clientNode, session!.serverIp, (dstMac, outIf) => {
        const req = buildDhcpFrame(sim, {
          mode: 'request', srcIp: ciaddr, dstIp: session!.serverIp,
          dstMac, srcMac: session!.clientMac, ciaddr,
        });
        sendDhcpPacket(sim, session!.clientNode, outIf, req);
      });
    });
  },
};

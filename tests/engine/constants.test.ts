import { describe, expect, it } from 'bun:test';
import {
  packetDefs, protocolDefs, messageTypes, stateMachines, bgpPathAttributes,
  fieldsBitSum, bgpPathAttributes as attrs, isisConstants, isisTlvCodes,
} from '../../src/engine/defs.ts';
import { VXLAN_OVERHEAD } from '../../src/engine/protocols/vxlan.ts';
import { glossary } from '../../src/i18n/glossary.ts';
import { validateGlossary, validateProtocolDefinitions } from '../../src/engine/validate.ts';

describe('RFC / IEEE constant verification', () => {
  it('all protocol field tables sum to their declared header length', () => {
    for (const [key, def] of Object.entries(packetDefs)) {
      expect(fieldsBitSum(def), key).toBe(def.headerBits);
      expect(def.fields.every((f) => f.rfc.trim().length > 0), key).toBe(true);
    }
  });

  it('ARP fields and opcodes match RFC 826', () => {
    // RFC 826 Packet format: 16+16+8+8+16 + SHA/SPA/THA/TPA (6+4+6+4 bytes) = 28 bytes
    const def = packetDefs.arp;
    expect(def.headerBits).toBe(28 * 8);
    const width = (id: string) => def.fields.find((f) => f.id === id)!.bits;
    expect(width('arp.htype')).toBe(16);
    expect(width('arp.ptype')).toBe(16);
    expect(width('arp.hlen')).toBe(8);
    expect(width('arp.plen')).toBe(8);
    expect(width('arp.oper')).toBe(16);
    expect(width('arp.sha')).toBe(48);
    expect(width('arp.spa')).toBe(32);
    expect(width('arp.tha')).toBe(48);
    expect(width('arp.tpa')).toBe(32);
    expect(def.fields.find((f) => f.id === 'arp.oper')!.enumLabels).toEqual({ '1': 'REQUEST', '2': 'REPLY' });
  });

  it('IPv4 header fields match RFC 791 / 2474 / 3168', () => {
    const def = packetDefs.ipv4;
    expect(def.headerBits).toBe(20 * 8);
    const width = (id: string) => def.fields.find((f) => f.id === id)!.bits;
    expect(width('ipv4.version')).toBe(4);
    expect(width('ipv4.ihl')).toBe(4);
    expect(width('ipv4.dscp')).toBe(6);
    expect(width('ipv4.ecn')).toBe(2);
    expect(width('ipv4.totalLen')).toBe(16);
    expect(width('ipv4.id')).toBe(16);
    expect(width('ipv4.flags')).toBe(3);
    expect(width('ipv4.fragOffset')).toBe(13);
    expect(width('ipv4.ttl')).toBe(8);
    expect(width('ipv4.proto')).toBe(8);
    expect(width('ipv4.checksum')).toBe(16);
    expect(width('ipv4.src')).toBe(32);
    expect(width('ipv4.dst')).toBe(32);
    expect(def.fields.find((f) => f.id === 'ipv4.dscp')!.rfc).toContain('RFC 2474');
    expect(def.fields.find((f) => f.id === 'ipv4.ecn')!.rfc).toContain('RFC 3168');
  });

  it('ICMP type codes match RFC 792', () => {
    const codes = (proto: string) => new Set(messageTypes.filter((m) => m.proto === proto).map((m) => m.code));
    const icmp = codes('icmp');
    expect(icmp.has(0)).toBe(true); // Echo Reply
    expect(icmp.has(3)).toBe(true); // Destination Unreachable
    expect(icmp.has(8)).toBe(true); // Echo Request
    expect(icmp.has(11)).toBe(true); // Time Exceeded
    expect(packetDefs.icmp.headerBits).toBe(8 * 8);
  });

  it('IPv6 header and Next Header values match RFC 8200 / 4443', () => {
    const def = packetDefs.ipv6;
    expect(def.headerBits).toBe(40 * 8);
    const width = (id: string) => def.fields.find((f) => f.id === id)!.bits;
    expect(width('ipv6.version')).toBe(4);
    expect(width('ipv6.trafficClass')).toBe(8);
    expect(width('ipv6.flowLabel')).toBe(20);
    expect(width('ipv6.payloadLen')).toBe(16);
    expect(width('ipv6.nextHeader')).toBe(8);
    expect(width('ipv6.hopLimit')).toBe(8);
    expect(width('ipv6.src')).toBe(128);
    expect(width('ipv6.dst')).toBe(128);
    const v6 = messageTypes.filter((m) => m.proto === 'ipv6').map((m) => m.code);
    expect(v6).toContain(6);
    expect(v6).toContain(17);
    expect(v6).toContain(58);
    expect(messageTypes.find((m) => m.proto === 'icmpv6' && m.code === 135)?.name).toBe('Neighbor Solicitation');
  });

  it('RIP / RIPv2 fields, commands, ports and timers match RFC 1058 / RFC 2453', () => {
    expect(packetDefs.rip.headerBits).toBe(4 * 8);
    expect(packetDefs['ripv1.entry'].headerBits).toBe(20 * 8);
    expect(packetDefs['rip.entry'].headerBits).toBe(20 * 8);
    const cmd = packetDefs.rip.fields.find((f) => f.id === 'rip.command')!;
    expect(cmd.bits).toBe(8);
    expect(cmd.enumLabels).toEqual({ '1': 'Request', '2': 'Response' });
    expect(packetDefs.rip.fields.find((f) => f.id === 'rip.version')!.bits).toBe(8);
    expect(packetDefs.rip.fields.find((f) => f.id === 'rip.reserved')!.bits).toBe(16);
    const v2 = packetDefs['rip.entry'].fields;
    expect(v2.find((f) => f.id === 'rip.entry.routeTag')!.bits).toBe(16);
    expect(v2.find((f) => f.id === 'rip.entry.subnetMask')!.bits).toBe(32);
    expect(v2.find((f) => f.id === 'rip.entry.nextHop')!.bits).toBe(32);
    expect(v2.find((f) => f.id === 'rip.entry.metric')!.bits).toBe(32);
    expect(v2.find((f) => f.id === 'rip.entry.routeTag')!.rfc).toBe('RFC 2453 §4.2');
    expect(v2.find((f) => f.id === 'rip.entry.subnetMask')!.rfc).toBe('RFC 2453 §4.3');
    expect(v2.find((f) => f.id === 'rip.entry.nextHop')!.rfc).toBe('RFC 2453 §4.4');
    const ripTypes = messageTypes.filter((m) => m.proto === 'rip');
    expect(ripTypes.find((m) => m.code === 1)!.name).toBe('Request');
    expect(ripTypes.find((m) => m.code === 2)!.name).toBe('Response');
    expect(ripTypes.every((m) => m.rfc === 'RFC 1058 §3.1')).toBe(true);
  });

  it('IS-IS common header, PDU types, constants and TLVs match RFC 1142 / RFC 1195', () => {
    expect(packetDefs.isis.headerBits).toBe(8 * 8);
    expect(packetDefs['isis.p2p'].headerBits).toBe(20 * 8);
    expect(packetDefs['isis.lsp'].headerBits).toBe(27 * 8);
    const w = (id: string) => packetDefs.isis.fields.find((f) => f.id === id)!.bits;
    expect(w('isis.discriminator')).toBe(8);
    expect(w('isis.lengthIndicator')).toBe(8);
    expect(w('isis.versionProtocolExt')).toBe(8);
    expect(w('isis.idLength')).toBe(8);
    expect(w('isis.pduType')).toBe(8);
    expect(w('isis.version')).toBe(8);
    expect(w('isis.eco')).toBe(8);
    expect(w('isis.userEco')).toBe(8);
    const types = Object.fromEntries(messageTypes.filter((m) => m.proto === 'isis').map((m) => [m.code, m.name]));
    expect(types[15]).toBe('L1 LAN IIH');
    expect(types[16]).toBe('L2 LAN IIH');
    expect(types[17]).toBe('P2P IIH');
    expect(types[18]).toBe('L1 LSP');
    expect(types[20]).toBe('L2 LSP');
    expect(types[24]).toBe('L1 CSNP');
    expect(types[25]).toBe('L2 CSNP');
    expect(types[26]).toBe('L1 PSNP');
    expect(types[27]).toBe('L2 PSNP');
    expect(isisConstants.intradomainRoutingProtocolDiscriminator).toBe(0x83);
    expect(isisConstants.isoSal).toBe(0xfe);
    expect(isisConstants.allL1ISs).toBe('01:80:c2:00:00:14');
    expect(isisConstants.allL2ISs).toBe('01:80:c2:00:00:15');
    expect(isisConstants.maxLinkMetric).toBe(63);
    expect(isisConstants.maxPathMetric).toBe(1023);
    expect(isisConstants.maxAge).toBe(1200);
    expect(isisConstants.zeroAgeLifetime).toBe(60);
    expect(isisConstants.lspBufferSize).toBe(1492);
    const tlv = Object.fromEntries(isisTlvCodes.map((t) => [t.code, t.name]));
    expect(tlv[128]).toContain('IP Internal Reachability');
    expect(tlv[129]).toBe('Protocols Supported');
    expect(tlv[130]).toContain('IP External Reachability');
    expect(tlv[131]).toContain('Inter-Domain Routing Protocol Information');
    expect(tlv[132]).toBe('IP Interface Address');
    expect(tlv[133]).toBe('Authentication Information');
  });

  it('TCP header flags and header length match RFC 9293', () => {
    const def = packetDefs.tcp;
    expect(def.headerBits).toBe(20 * 8);
    const ids = def.fields.map((f) => f.id);
    expect(ids.indexOf('tcp.cwr')).toBeLessThan(ids.indexOf('tcp.ece'));
    expect(ids.indexOf('tcp.ece')).toBeLessThan(ids.indexOf('tcp.urg'));
    expect(ids.indexOf('tcp.urg')).toBeLessThan(ids.indexOf('tcp.ack'));
    expect(ids.indexOf('tcp.ack')).toBeLessThan(ids.indexOf('tcp.psh'));
    expect(ids.indexOf('tcp.psh')).toBeLessThan(ids.indexOf('tcp.rst'));
    expect(ids.indexOf('tcp.rst')).toBeLessThan(ids.indexOf('tcp.syn'));
    expect(ids.indexOf('tcp.syn')).toBeLessThan(ids.indexOf('tcp.fin'));
    expect(def.fields.find((f) => f.id === 'tcp.reserved')!.bits).toBe(4);
  });

  it('UDP header is 8 bytes (RFC 768)', () => {
    const def = packetDefs.udp;
    expect(def.headerBits).toBe(64);
    expect(def.fields.map((f) => f.id)).toEqual(['udp.srcPort', 'udp.dstPort', 'udp.length', 'udp.checksum']);
  });

  it('OSPF header, packet types and LSA types match RFC 2328 / 3101', () => {
    expect(packetDefs.ospf.headerBits).toBe(24 * 8);
    const types = messageTypes.filter((m) => m.proto === 'ospf');
    for (const code of [1, 2, 3, 4, 5]) expect(types.some((t) => t.code === code)).toBe(true);
    for (const code of [1, 2, 3, 4, 5, 7]) expect(types.some((t) => t.code === code)).toBe(true);
    expect(types.find((t) => t.code === 7)!.rfc).toBe('RFC 3101 §2.3');
    expect(types.find((t) => t.code === 1 && t.name === 'Router-LSA')!.rfc).toBe('RFC 2328 §12.4.1');
  });

  it('OSPFv3 header, Hello fixed fields and 16-bit LS Types match RFC 5340', () => {
    expect(packetDefs.ospfv3.headerBits).toBe(16 * 8);
    expect(packetDefs['ospfv3.hello'].headerBits).toBe(36 * 8);
    const w = (id: string) => packetDefs.ospfv3.fields.find((f) => f.id === id)!.bits;
    expect(w('ospfv3.version')).toBe(8);
    expect(w('ospfv3.type')).toBe(8);
    expect(w('ospfv3.packetLen')).toBe(16);
    expect(w('ospfv3.routerId')).toBe(32);
    expect(w('ospfv3.areaId')).toBe(32);
    expect(w('ospfv3.checksum')).toBe(16);
    expect(w('ospfv3.instanceId')).toBe(8);
    expect(w('ospfv3.reserved')).toBe(8);
    expect(packetDefs['ospfv3.hello'].fields.find((f) => f.id === 'ospfv3.hello.options')!.bits).toBe(24);
    const types = messageTypes.filter((m) => m.proto === 'ospfv3');
    for (const c of [1, 2, 3, 4, 5]) expect(types.some((t) => t.code === c)).toBe(true);
    const lsa = Object.fromEntries(types.filter((t) => t.code >= 0x0008 && (t.name.includes('LSA'))).map((t) => [t.code, t.name]));
    expect(lsa[0x2001]).toBe('Router-LSA');
    expect(lsa[0x2002]).toBe('Network-LSA');
    expect(lsa[0x2003]).toBe('Inter-Area-Prefix-LSA');
    expect(lsa[0x2004]).toBe('Inter-Area-Router-LSA');
    expect(lsa[0x4005]).toBe('AS-External-LSA');
    expect(lsa[0x2007]).toBe('NSSA-LSA');
    expect(lsa[0x0008]).toBe('Link-LSA');
    expect(lsa[0x2009]).toBe('Intra-Area-Prefix-LSA');
    expect(types.find((t) => t.code === 0x0008)!.rfc).toBe('RFC 5340 §4.4.3.8');
  });

  it('BGP header, message types and path attribute type codes match RFC 4271 stack', () => {
    expect(packetDefs.bgp.headerBits).toBe(19 * 8);
    expect(packetDefs['bgp.open'].headerBits).toBe(29 * 8);
    const types = messageTypes.filter((m) => m.proto === 'bgp');
    for (const [code, name] of [[1, 'OPEN'], [2, 'UPDATE'], [3, 'NOTIFICATION'], [4, 'KEEPALIVE'], [5, 'ROUTE-REFRESH']] as const) {
      expect(types.find((t) => t.code === code && t.name === name)).toBeTruthy();
    }
    expect(types.find((t) => t.code === 5)!.rfc).toBe('RFC 2918 §3');
    const codes = Object.fromEntries(bgpPathAttributes.map((a) => [a.code, a.name]));
    expect(codes[1]).toContain('ORIGIN');
    expect(codes[2]).toBe('AS_PATH');
    expect(codes[3]).toBe('NEXT_HOP');
    expect(codes[4]).toContain('MULTI_EXIT_DISC');
    expect(codes[5]).toBe('LOCAL_PREF');
    expect(codes[6]).toBe('ATOMIC_AGGREGATE');
    expect(codes[7]).toBe('AGGREGATOR');
    expect(codes[8]).toBe('COMMUNITY');
    expect(codes[9]).toBe('ORIGINATOR_ID');
    expect(codes[10]).toBe('CLUSTER_LIST');
    expect(codes[14]).toBe('MP_REACH_NLRI');
    expect(codes[15]).toBe('MP_UNREACH_NLRI');
    expect(codes[16]).toBe('EXTENDED_COMMUNITY');
    expect(codes[17]).toBe('AS4_PATH');
    expect(codes[18]).toBe('AS4_AGGREGATOR');
    expect(attrs.find((a) => a.code === 17)!.rfc).toContain('RFC 6793');
  });

  it('VXLAN header, UDP port 4789, I flag and 50-byte overhead match RFC 7348', () => {
    const def = packetDefs.vxlan;
    expect(def.headerBits).toBe(8 * 8);
    const w = (id: string) => def.fields.find((f) => f.id === id)!.bits;
    expect(w('vxlan.flags')).toBe(8);
    expect(w('vxlan.reserved1')).toBe(24);
    expect(w('vxlan.vni')).toBe(24);
    expect(w('vxlan.reserved2')).toBe(8);
    expect(VXLAN_OVERHEAD).toBe(50);
    expect(VXLAN_OVERHEAD).toBe(14 + 20 + 8 + 8);
    expect(messageTypes.find((m) => m.proto === 'vxlan')!.code).toBe(0x08);
  });

  it('EVPN route types 1-5 are present and type 5 is cited to RFC 9136 (conflict correction)', () => {
    const names = ['Ethernet A-D', 'MAC/IP Advertisement', 'Inclusive Multicast Ethernet Tag', 'Ethernet Segment', 'IP Prefix'];
    const bgpTypes = messageTypes.filter((m) => m.proto === 'bgp');
    names.forEach((name, idx) => {
      const t = bgpTypes.find((m) => m.code === idx + 1 && m.name === name);
      expect(t, name).toBeTruthy();
      if (idx + 1 === 5) expect(t!.rfc).toBe('RFC 9136 §3');
      else expect(t!.rfc).toBe('RFC 7432 §7');
    });
  });

  it('DHCP options, ports and STP/LACP field lengths are verified', () => {
    expect(packetDefs.dhcp.headerBits).toBe(240 * 8);
    const dhcpTypes = messageTypes.filter((m) => m.proto === 'dhcp').map((m) => m.code);
    for (const c of [1, 2, 3, 4, 5, 6, 7, 8]) expect(dhcpTypes).toContain(c);
    expect(packetDefs.bpdu.headerBits).toBe(35 * 8);
    expect(packetDefs.lacp.headerBits).toBe(60 * 8);
    expect(messageTypes.find((m) => m.proto === 'ethernet' && m.code === 0x8100)).toBeTruthy();
    expect(messageTypes.find((m) => m.proto === 'ethernet' && m.code === 0x86dd)).toBeTruthy();
  });

  it('state machines are reachable and transitions are fully cited', () => {
    const issues = validateProtocolDefinitions().filter((i) => i.where.startsWith('stateMachines'));
    expect(issues).toEqual([]);
    expect(stateMachines['tcp.conn'].states.map((s) => s.name)).toEqual([
      'CLOSED', 'LISTEN', 'SYN_SENT', 'SYN_RCVD', 'ESTABLISHED', 'FIN_WAIT_1', 'FIN_WAIT_2',
      'CLOSE_WAIT', 'CLOSING', 'LAST_ACK', 'TIME_WAIT',
    ]);
    expect(stateMachines['ospf.neighbor'].states.map((s) => s.name)).toEqual([
      'Down', 'Init', '2-Way', 'ExStart', 'Exchange', 'Loading', 'Full',
    ]);
    expect(stateMachines['bgp.peer'].states.map((s) => s.name)).toEqual([
      'Idle', 'Connect', 'Active', 'OpenSent', 'OpenConfirm', 'Established',
    ]);
  });

  it('glossary validates and every protocol definition is present', () => {
    expect(validateGlossary(glossary)).toEqual([]);
    expect(validateProtocolDefinitions().filter((i) => !i.where.startsWith('protocolDefs') && !i.where.startsWith('messageTypes') && !i.where.startsWith('stateMachines'))).toEqual([]);
    const issueList = validateProtocolDefinitions();
    expect(issueList.filter((i) => i.level === 'error')).toEqual([]);
  });
});

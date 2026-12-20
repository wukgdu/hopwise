import { describe, expect, it } from 'bun:test';
import { loadScenario } from '../../src/content/catalog.ts';
import { Sim, runScenario } from '../../src/engine/sim.ts';
import { stateAt, eventsForStep } from '../../src/engine/timeline.ts';
import { buildPacket, findField, findLayer, layerFields, packetContentBytes, serializeFields, crc32, verifyTransportChecksum, checksum16, parseIPv6 } from '../../src/engine/packet.ts';
import { fragmentIPv4Packet, handleIpv4Frame } from '../../src/engine/protocols/ipv4.ts';
import { handleUdpFrame } from '../../src/engine/protocols/udp.ts';
import { setField } from '../../src/engine/packet.ts';
import { VXLAN_OVERHEAD } from '../../src/engine/protocols/vxlan.ts';
import { initialCongestionWindow, getSession as getTcpSession, sendTcpSegment, handleTcpFrame } from '../../src/engine/protocols/tcp.ts';

async function tlOf(chapter: any, id: string, opts: any = {}) {
  const s = await loadScenario(chapter, id);
  if (!s) throw new Error(`missing scenario ${id}`);
  return { s, tl: runScenario(s, opts) };
}

function packetFieldsFromEvents(tl: any, fieldId: string) {
  const out: Array<{ value: any; t: number; node?: string }> = [];
  for (const ev of tl.events) {
    const pkt = ev.data?.packet;
    if (!pkt) continue;
    const f = findField(pkt, fieldId);
    if (f) out.push({ value: f.field.value, t: ev.t, node: ev.node });
  }
  return out;
}

describe('L2 protocols', () => {
  it('Ethernet: learns source MAC, floods unknown unicast, forwards known unicast, ages entries', async () => {
    const { tl } = await tlOf('l2.ethernet', 'ethernet.mac-flood');
    const floods = tl.events.filter((e) => e.kind === 'net.flood');
    expect(floods.length).toBeGreaterThanOrEqual(2);
    expect(floods[0].data.reason).toBe('unknown-unicast');
    expect(floods[1].data.reason).toBe('broadcast');
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.S1.tables.mac!.rows.length).toBe(0); // aged after 301s
    const mid = stateAt(tl, 50);
    expect(mid.nodes.S1.tables.mac!.rows.some((r) => r.cells.mac === '00:aa:00:00:00:01' && r.cells.port === 'p1')).toBe(true);
    const learning = stateAt(tl, 130);
    expect(learning.nodes.S1.tables.mac!.rows.length).toBeGreaterThanOrEqual(2);
  });

  it('VLAN: tags on access ingress, carries tag on trunk, drops disallowed VID, isolates broadcast', async () => {
    const { tl } = await tlOf('l2.vlan', 'vlan.access-trunk');
    expect(packetFieldsFromEvents(tl, 'vlan.vid').some((x) => x.value === 10)).toBe(true);
    expect(tl.events.some((e) => e.kind === 'net.drop' && e.data.reason === 'vlan-not-allowed' && e.data.vid === 30)).toBe(true);
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'vlan.access-tag')).toBe(true);
    const iso = await tlOf('l2.vlan', 'vlan.isolation');
    const flood = iso.tl.events.find((e) => e.kind === 'net.flood')!;
    expect(flood.data.ports).toEqual(['p2']);
    expect(flood.data.blockedPorts).toEqual(['p3']);
  });

  it('STP: elects lowest bridge ID root, blocks alternate port, reconverges after link down', async () => {
    const { tl } = await tlOf('l2.stp', 'stp.root-election');
    const final = stateAt(tl, 1000);
    const sw1ports = final.nodes.SW1.tables['stp.port']!.rows;
    const sw2ports = final.nodes.SW2.tables['stp.port']!.rows;
    const sw3ports = final.nodes.SW3.tables['stp.port']!.rows;
    expect(sw1ports.every((r) => r.cells.role === 'Designated')).toBe(true);
    expect([...sw2ports, ...sw3ports].some((r) => r.cells.role === 'Root')).toBe(true);
    expect([...sw2ports, ...sw3ports].some((r) => r.cells.role === 'Alternate' && r.cells.state === 'Discarding')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'net.link' && e.data.up === false && e.data.linkId === 'L23')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'proto.timer' && e.data.timer === 'STP Hello' && e.data.durationMs === 2000)).toBe(true);
  });

  it('STP: RSTP BPDU flags set Proposal, Designated role, Learning and Forwarding bits', async () => {
    const { tl } = await tlOf('l2.stp', 'stp.root-election');
    const bpduPkt = tl.events.find((e) => e.data?.packet && findLayer(e.data.packet, 'bpdu'))!.data.packet;
    const flags = Number(layerFields(findLayer(bpduPkt, 'bpdu', 0)!)['bpdu.flags']);
    expect(flags & 0x02).toBe(0x02); // Proposal
    expect(flags & 0x0c).toBe(0x0c); // Role = Designated (11)
    expect(flags & 0x10).toBe(0x10); // Learning
    expect(flags & 0x20).toBe(0x20); // Forwarding
  });

  it('STP: Dijkstra from root visits each switch once (chain uses 2-hop path cost)', async () => {
    const base = (await loadScenario('l2.stp', 'stp.root-election'))!;
    const sc: any = structuredClone(base);
    sc.id = 'stp.chain-test';
    sc.topology = {
      nodes: [
        { id: 'SW1', kind: 'switch', label: 'SW1', x: 0, y: 0, bridgePriority: 4096, ifaces: [{ id: 'p1', name: 'p1', mtu: 1500 }, { id: 'p2', name: 'p2', mtu: 1500 }] },
        { id: 'SW2', kind: 'switch', label: 'SW2', x: 100, y: 0, bridgePriority: 32768, ifaces: [{ id: 'p1', name: 'p1', mtu: 1500 }, { id: 'p2', name: 'p2', mtu: 1500 }] },
        { id: 'SW3', kind: 'switch', label: 'SW3', x: 200, y: 0, bridgePriority: 32768, ifaces: [{ id: 'p1', name: 'p1', mtu: 1500 }, { id: 'p2', name: 'p2', mtu: 1500 }] },
      ],
      links: [
        { id: 'L12', a: { node: 'SW1', iface: 'p1' }, b: { node: 'SW2', iface: 'p1' }, delayMs: 10, cost: 19 },
        { id: 'L23', a: { node: 'SW2', iface: 'p2' }, b: { node: 'SW3', iface: 'p1' }, delayMs: 10, cost: 19 },
      ],
    };
    sc.faults = [];
    sc.script = [{ at: 'start', action: 'stp.converge', args: {} }];
    sc.steps = [];
    const tl = runScenario(sc);
    const final = stateAt(tl, tl.duration);
    const sw3p1 = final.nodes.SW3.tables['stp.port']!.rows.find((r) => r.id === 'stp.port:SW3:p1')!;
    expect(sw3p1.cells.role).toBe('Root');
    expect(sw3p1.cells.cost).toBe('38');
    expect(sw3p1.cells.state).toBe('Forwarding');
    const sw2p2 = final.nodes.SW2.tables['stp.port']!.rows.find((r) => r.id === 'stp.port:SW2:p2')!;
    expect(sw2p2.cells.role).toBe('Designated');
    expect(sw2p2.cells.state).toBe('Forwarding');
  });

  it('STP: flood loop guard terminates broadcast in a three-switch loop even without STP blocking', async () => {
    const base = (await loadScenario('l2.stp', 'stp.root-election'))!;
    const sc: any = structuredClone(base);
    sc.id = 'stp.flood-loop-guard-test';
    sc.faults = [];
    sc.steps = [];
    // No stp.converge: no STP port table exists, so without guard a broadcast would loop forever.
    sc.script = [{ at: 'start', action: 'ethernet.broadcast', args: { from: 'H1' } }];
    const tl = runScenario(sc);
    expect(tl.events.length).toBeLessThan(200);
    expect(tl.events.some((e) => e.kind === 'net.drop' && e.data.reason === 'flood-loop-guard')).toBe(true);
  });

  it('STP: flood loop guard also terminates unknown-unicast flooding in a loop', async () => {
    const base = (await loadScenario('l2.stp', 'stp.root-election'))!;
    const sc: any = structuredClone(base);
    sc.id = 'stp.unknown-unicast-loop-guard-test';
    sc.faults = [];
    sc.steps = [];
    sc.script = [{ at: 'start', action: 'ethernet.unknown-unicast', args: { from: 'H1', to: 'SW1' } }];
    const tl = runScenario(sc);
    expect(tl.events.length).toBeLessThan(200);
    expect(tl.events.some((e) => e.kind === 'net.drop' && e.data.reason === 'flood-loop-guard')).toBe(true);
  });

  it('STP: blocks data frames on Discarding/Blocking ports and floods only via forwarding ports', async () => {
    const base = (await loadScenario('l2.stp', 'stp.root-election'))!;
    const sc: any = structuredClone(base);
    sc.id = 'stp.blocking-test';
    sc.faults = [];
    sc.script = [
      { at: 'start', action: 'stp.converge', args: {} },
      { at: 100, action: 'ethernet.broadcast', args: { from: 'H1' } },
    ];
    sc.steps = [];
    const tl = runScenario(sc);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.SW3.tables['stp.port']!.rows.find((r) => r.id === 'stp.port:SW3:p2')!.cells.state).toBe('Discarding');
    const blockedTx = tl.events.filter((e) => e.kind === 'net.tx' && e.node === 'SW3' && e.iface === 'p2' && e.t >= 100);
    expect(blockedTx.length).toBe(0);
    expect(tl.events.some((e) => e.kind === 'net.drop' && e.node === 'SW3' && e.data.reason === 'stp-port-not-forwarding')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'app.recv' && e.data.action === 'stp.bpdu')).toBe(true);
  });

  it('LACP: two passive sides do not send LACPDUs or aggregate', async () => {
    const sc = (await loadScenario('l2.lacp', 'lacp.negotiate'))!;
    const tl = runScenario(sc, { params: { 'lacp.mode': 'passive' } });
    const lacpSends = tl.events.filter((e) => e.kind === 'app.send' && e.data?.action === 'lacp.send');
    expect(lacpSends.length).toBe(0);
    expect(tl.events.some((e) => e.kind === 'proto.state' && e.data.to === 'Forwarding' && String(e.data.machine).startsWith('lacp.port:'))).toBe(false);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.SW1.tables['lacp.port']!.rows.every((r) => r.cells.mode === 'passive' && r.cells.state === 'Detached')).toBe(true);
  });

  it('LACP: negotiates two member links, reports active/passive, removes member', async () => {
    const { tl } = await tlOf('l2.lacp', 'lacp.negotiate');
    expect(tl.events.some((e) => e.kind === 'proto.state' && e.node === 'SW1' && e.data.to === 'Forwarding')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'lacp.hash')).toBe(true);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.SW1.tables['lacp.port']!.rows.find((r) => r.id === 'lacp.port:SW1:p2')!.cells.state).toBe('Detached');
    expect(tl.events.some((e) => e.kind === 'net.link' && e.data.linkId === 'L2' && e.data.up === false)).toBe(true);
    const lacpPacket = tl.events.find((e) => e.data?.packet && findLayer(e.data.packet, 'lacp'))!.data.packet;
    expect(findField(lacpPacket, 'lacp.subtype')!.field.value).toBe(1);
    expect(findField(lacpPacket, 'lacp.version')!.field.value).toBe(1);
    expect(findLayer(lacpPacket, 'lacp')!.bitOffset).toBe(14 * 8);
  });
});

describe('ARP / IPv4 / ICMP / IPv6 / DHCP / UDP', () => {
  it('ARP: broadcasts request with OPER=1, learns, unicasts OPER=2 reply, caches and ages', async () => {
    const { tl } = await tlOf('l3.arp', 'arp.request-reply');
    const opers = packetFieldsFromEvents(tl, 'arp.oper').map((x) => x.value);
    expect(opers).toContain(1);
    expect(opers).toContain(2);
    const req = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'arp.oper')?.field.value === 1)!.data.packet;
    expect(findField(req, 'eth.dst')!.field.value).toBe('ff:ff:ff:ff:ff:ff');
    expect(findField(req, 'arp.tha')!.field.value).toBe('00:00:00:00:00:00');
    const mid = stateAt(tl, 100);
    expect(mid.nodes['PC-A'].tables.arp!.rows.find((r) => r.cells.ip === '10.0.0.2')!.cells.mac).toBe('00:bb:00:00:00:02');
    expect(mid.nodes['PC-B'].tables.arp!.rows.find((r) => r.cells.ip === '10.0.0.1')!.cells.mac).toBe('00:aa:00:00:00:01');
    expect(tl.events.some((e) => e.kind === 'table.age')).toBe(true);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes['PC-A'].tables.arp!.rows.length).toBe(0);
  });

  it('ARP gateway: resolves gateway MAC rather than remote host MAC', async () => {
    const { tl } = await tlOf('l3.arp', 'arp.gateway');
    const requests = tl.events
      .filter((e) => e.kind === 'net.tx' && e.data?.packet && findField(e.data.packet, 'arp.oper')?.field.value === 1 && findField(e.data.packet, 'eth.src')?.field.value === '00:aa:00:00:00:01')
      .map((e) => findField(e.data.packet, 'arp.tpa')!.field.value);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests).toContain('10.0.0.1');
    expect(requests).not.toContain('10.0.1.2');
    const mid = stateAt(tl, 300);
    expect(mid.nodes['PC-A'].tables.arp!.rows.find((r) => r.cells.ip === '10.0.0.1')!.cells.mac).toBe('00:11:00:00:00:01');
  });

  it('ARP gratuitous and proxy ARP', async () => {
    const { tl } = await tlOf('l3.arp', 'arp.gratuitous-proxy');
    const grat = tl.events.find((e) => e.kind === 'app.send' && e.data.action === 'arp.gratuitous');
    expect(grat).toBeTruthy();
    const pkt = tl.events.find((e) => e.kind === 'net.tx' && e.data?.packet && findField(e.data.packet, 'arp.spa')?.field.value === '10.0.0.2' && findField(e.data.packet, 'arp.tpa')?.field.value === '10.0.0.2')!.data.packet;
    expect(findField(pkt, 'arp.oper')!.field.value).toBe(1);
    expect(findField(pkt, 'arp.tha')!.field.value).toBe('00:aa:00:00:00:01');
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'arp.proxy')).toBe(true);
    const proxied = tl.events.find((e) => e.kind === 'proto.decision' && e.data.kind === 'arp.proxy')!;
    expect(proxied.data.winner).toBe('00:aa:00:00:00:01');
  });

  it('Ethernet/VLAN frames keep payload, declared lengths and Ethernet FCS consistent', async () => {
    for (const [ch, id] of [
      ['l2.ethernet', 'ethernet.mac-flood'],
      ['l2.vlan', 'vlan.access-trunk'],
      ['l2.vlan', 'vlan.isolation'],
    ] as const) {
      const sc = (await loadScenario(ch, id))!;
      const tl = runScenario(sc);
      const seen = new Set<string>();
      for (const ev of tl.events) {
        const p = ev.data?.packet;
        if (!p || seen.has(p.id)) continue;
        seen.add(p.id);
        const eth = findLayer(p, 'ethernet', 0);
        if (!eth) continue;
        const f = layerFields(eth);
        const expectedFcs = '0x' + crc32(packetContentBytes(eth)).toString(16).padStart(8, '0');
        expect(String(f['eth.fcs']).toLowerCase()).toBe(expectedFcs);
        for (const l of p.layers) {
          if (l.proto === 'ipv4') expect(Number(layerFields(l)['ipv4.totalLen'])).toBe(packetContentBytes(l).length);
          if (l.proto === 'udp') expect(Number(layerFields(l)['udp.length'])).toBe(packetContentBytes(l).length);
        }
      }
    }
  });

  it('Ethernet FCS is recomputed after checksum writes and IPv6 forwarding; VXLAN UDP checksum is valid', async () => {
    for (const [ch, id] of [
      ['l3.ipv6', 'ipv6.nd'],
      ['l3.ipv6', 'ipv6.forward'],
      ['rt.bgp', 'bgp.update-select'],
      ['rt.bgp', 'bgp.withdraw'],
      ['rt.rip', 'rip.v1-basic'],
      ['rt.rip', 'rip.v2-update'],
      ['dc.vxlan', 'vxlan.encap-learning'],
      ['dc.evpn', 'evpn.mac-ip-learning'],
    ] as const) {
      const sc = (await loadScenario(ch, id))!;
      const tl = runScenario(sc);
      const seen = new Set<string>();
      for (const ev of tl.events) {
        const p = ev.data?.packet;
        if (!p || seen.has(p.id)) continue;
        seen.add(p.id);
        const eth = findLayer(p, 'ethernet', 0);
        if (!eth || !findField(p, 'eth.fcs')) continue;
        const expected = '0x' + crc32(packetContentBytes(eth)).toString(16).padStart(8, '0');
        expect(String(layerFields(eth)['eth.fcs']).toLowerCase()).toBe(expected);
      }
    }
    // VXLAN outer UDP checksum covers UDP header + VXLAN + inner frame and payload.
    const vx = runScenario((await loadScenario('dc.vxlan', 'vxlan.encap-learning'))!);
    const vxPkt = vx.events.find((e) => e.data?.packet && findLayer(e.data.packet, 'vxlan', 0))!.data.packet;
    const vxUdp = findLayer(vxPkt, 'udp', 0)!;
    const vxIp = findLayer(vxPkt, 'ipv4', 0)!;
    expect(verifyTransportChecksum(vxUdp, String(layerFields(vxIp)['ipv4.src']), String(layerFields(vxIp)['ipv4.dst']), 17)).toBe(true);
  });

  it('IPv4: per-hop TTL decrement and checksum recomputation, LPM, fragmentation', async () => {
    const { tl } = await tlOf('l3.ipv4', 'ipv4.hop-by-hop');
    const ttls = packetFieldsFromEvents(tl, 'ipv4.ttl').map((x) => x.value);
    expect(ttls).toContain(64);
    expect(ttls).toContain(63);
    expect(ttls).toContain(62);
    const checksums = new Set(packetFieldsFromEvents(tl, 'ipv4.checksum').map((x) => x.value));
    expect(checksums.size).toBeGreaterThanOrEqual(3);
    const lpm = await tlOf('l3.ipv4', 'ipv4.lpm');
    const matches = lpm.tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ipv4.route').map((e) => [e.data.destination, e.data.matchedPrefix, e.data.nextHop]);
    expect(matches).toContainEqual(['10.1.2.9', '10.1.2.0/24', '10.0.0.2']);
    expect(matches).toContainEqual(['10.1.5.9', '10.1.0.0/16', '10.0.0.3']);
    expect(matches).toContainEqual(['10.9.9.9', '10.0.0.0/8', '10.0.0.4']);
    expect(matches).toContainEqual(['8.8.8.8', '0.0.0.0/0', '10.0.0.5']);
    const frag = await tlOf('l3.ipv4', 'ipv4.fragment');
    const fragDecisions = frag.tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ipv4.fragment');
    expect(fragDecisions.length).toBeGreaterThanOrEqual(2);
    expect(fragDecisions[0].data.offsetBytes).toBe(0);
    expect(fragDecisions[0].data.mf).toBe(true);
    expect(fragDecisions[1].data.offsetBytes % 8).toBe(0);
    expect(fragDecisions.some((e) => e.data.mf === false)).toBe(true);
    // Real fragmentation: truncated payload bytes per fragment, UDP header only in first fragment
    const fragPackets = new Map<string, any>();
    for (const ev of frag.tl.events) {
      const pkt = ev.data?.packet;
      if (pkt && /-f\d+$/.test(pkt.id) && !fragPackets.has(pkt.id)) fragPackets.set(pkt.id, pkt);
    }
    const fp = [...fragPackets.values()].sort((a, b) => a.id.localeCompare(b.id));
    expect(fp.length).toBe(3);
    expect(fp.map((p) => findLayer(p, 'ipv4', 0)!.bitLength / 8)).toEqual([596, 596, 136]);
    expect(fp.map((p) => p.layers.map((l: any) => l.proto))).toEqual([
      ['ethernet', 'ipv4', 'udp'],
      ['ethernet', 'ipv4'],
      ['ethernet', 'ipv4'],
    ]);
    expect(findLayer(fp[0], 'udp', 0)!.payloadBytes!.length).toBe(568);
    expect(findLayer(fp[1], 'ipv4', 0)!.payloadBytes!.length).toBe(576);
    expect(findLayer(fp[2], 'ipv4', 0)!.payloadBytes!.length).toBe(116);
    const reassembledEv = frag.tl.events.find((e) => e.kind === 'proto.decision' && e.data.kind === 'ipv4.reassemble');
    expect(reassembledEv?.data.fragments).toBe(3);
    expect(reassembledEv?.data.totalBytes).toBe(1268);
    const udpRecv = frag.tl.events.filter((e) => e.kind === 'app.recv' && e.data.action === 'udp.recv');
    expect(udpRecv.length).toBe(1);
    expect(udpRecv[0].node).toBe('PC-B');
    const reassembled = frag.tl.events.find((e) => e.data?.packet?.id === reassembledEv!.packet)?.data.packet;
    expect(reassembled).toBeTruthy();
    expect(findLayer(reassembled, 'udp', 0)!.payloadBytes!.length).toBe(1260);
    expect(findLayer(reassembled, 'ipv4', 0)!.bitLength).toBe((20 + 8 + 1260) * 8);
  });

  it('IPv4 DF with packet larger than MTU drops and returns ICMP Fragmentation Needed 3/4 with MTU', async () => {
    const base = (await loadScenario('l3.ipv4', 'ipv4.fragment'))!;
    const sim = new Sim(base);
    sim.run();
    const before = sim.events.length;
    const srcIp = '10.0.0.2';
    const pkt = buildPacket('df-test', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:11:00:00:00:01', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 628, 'ipv4.id': 77, 'ipv4.flags': 2, 'ipv4.fragOffset': 0, 'ipv4.ttl': 30, 'ipv4.proto': 17, 'ipv4.src': srcIp, 'ipv4.dst': '10.0.2.2' } },
      { defKey: 'udp', values: { 'udp.srcPort': 50000, 'udp.dstPort': 9, 'udp.length': 608, 'udp.checksum': 0 }, payloadBytes: new Array(600).fill(0x41) },
    ]);
    const frags = fragmentIPv4Packet(sim, pkt, 600, 'R1');
    expect(frags).toEqual([]);
    const drop = sim.events.slice(before).find((e) => e.kind === 'net.drop' && e.data?.reason === 'mtu-df');
    expect(drop).toBeTruthy();
    const icmpEv = sim.events.slice(before).find((e) => e.data?.packet && findField(e.data.packet, 'icmp.type')?.field.value === 3);
    expect(icmpEv).toBeTruthy();
    const icmp = icmpEv!.data.packet;
    expect(findField(icmp, 'icmp.code')!.field.value).toBe(4);
    expect(findField(icmp, 'icmp.rest')!.field.value).toBe(600);
    expect(findField(icmp, 'ipv4.dst')!.field.value).toBe(srcIp);
  });

  it('ICMP: ping Echo 8/0, traceroute Time Exceeded 11, unreachable Type 3', async () => {
    const ping = await tlOf('l3.icmp', 'icmp.ping');
    const icmpTypes = packetFieldsFromEvents(ping.tl, 'icmp.type').map((x) => x.value);
    expect(icmpTypes).toContain(8);
    expect(icmpTypes).toContain(0);
    const reqEv = ping.tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'icmp.type')?.field.value === 8 && findLayer(e.data.packet, 'icmp'));
    const repEv = ping.tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'icmp.type')?.field.value === 0 && findLayer(e.data.packet, 'icmp'));
    const reqIcmp = findLayer(reqEv!.data.packet, 'icmp', 0)!;
    const repIcmp = findLayer(repEv!.data.packet, 'icmp', 0)!;
    expect(reqIcmp.payloadBytes!.length).toBeGreaterThan(0);
    expect(repIcmp.payloadBytes).toEqual(reqIcmp.payloadBytes);
    const tr = await tlOf('l3.icmp', 'icmp.traceroute');
    expect(tr.tl.events.some((e) => e.kind === 'app.recv' && e.data.action === 'traceroute.time-exceeded')).toBe(true);
    expect(packetFieldsFromEvents(tr.tl, 'icmp.type').map((x) => x.value)).toContain(11);
    const timeEx = tr.tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'icmp.type')?.field.value === 11 && findLayer(e.data.packet, 'icmp'))!.data.packet;
    const timeExIcmp = findLayer(timeEx, 'icmp', 0)!;
    expect(timeExIcmp.payloadBytes!.length).toBeGreaterThanOrEqual(28); // original IPv4 header (20) + first 8 bytes
    expect(timeExIcmp.payloadBytes![0]).toBe(0x45);
    const un = await tlOf('l3.icmp', 'icmp.unreachable');
    expect(packetFieldsFromEvents(un.tl, 'icmp.type').map((x) => x.value)).toContain(3);
    expect(packetFieldsFromEvents(un.tl, 'icmp.code').map((x) => x.value)).toContain(3);
  });

  it('receive path drops IPv4/TCP/UDP packets with invalid checksums', async () => {
    const base = (await loadScenario('l3.ipv4', 'ipv4.hop-by-hop'))!;
    const sim = new Sim(base);
    const ipPkt = buildPacket('bad-ip', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:11:00:00:00:01', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 20, 'ipv4.id': 1, 'ipv4.flags': 0, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': '10.0.0.1', 'ipv4.dst': '10.0.0.2' } },
    ]);
    setField(findLayer(ipPkt, 'ipv4', 0)!, 'ipv4.checksum', 0x1234);
    let before = sim.events.length;
    handleIpv4Frame(sim, 'R1', 'eth1', ipPkt);
    expect(sim.events.slice(before).some((e) => e.kind === 'net.drop' && e.data.reason === 'bad-ipv4-checksum')).toBe(true);

    const udpPkt = buildPacket('bad-udp', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:11:00:00:00:01', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 32, 'ipv4.id': 2, 'ipv4.flags': 0, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': '10.0.0.1', 'ipv4.dst': '10.0.0.2' } },
      { defKey: 'udp', values: { 'udp.srcPort': 50000, 'udp.dstPort': 9, 'udp.length': 12, 'udp.checksum': 0 }, payloadBytes: [1, 2, 3, 4] },
    ]);
    setField(findLayer(udpPkt, 'udp', 0)!, 'udp.checksum', 0x1234);
    before = sim.events.length;
    handleUdpFrame(sim, 'PC-A', 'eth0', udpPkt);
    expect(sim.events.slice(before).some((e) => e.kind === 'net.drop' && e.data.reason === 'bad-udp-checksum')).toBe(true);

    const tcpPkt = buildPacket('bad-tcp', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:11:00:00:00:01', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 40, 'ipv4.id': 3, 'ipv4.flags': 0, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 6, 'ipv4.src': '10.0.0.1', 'ipv4.dst': '10.0.0.2' } },
      { defKey: 'tcp', values: { 'tcp.srcPort': 40000, 'tcp.dstPort': 80, 'tcp.seq': 1, 'tcp.ackNum': 0, 'tcp.dataOffset': 5, 'tcp.reserved': 0, 'tcp.cwr': 0, 'tcp.ece': 0, 'tcp.urg': 0, 'tcp.ack': 0, 'tcp.psh': 0, 'tcp.rst': 0, 'tcp.syn': 1, 'tcp.fin': 0, 'tcp.window': 65535, 'tcp.checksum': 0, 'tcp.urgent': 0 } },
    ]);
    setField(findLayer(tcpPkt, 'tcp', 0)!, 'tcp.checksum', 0x1234);
    before = sim.events.length;
    handleTcpFrame(sim, 'PC-A', 'eth0', tcpPkt);
    expect(sim.events.slice(before).some((e) => e.kind === 'net.drop' && e.data.reason === 'bad-tcp-checksum')).toBe(true);
  });

  it('IPv6: ND NS/NA, SLAAC address generation, hop limit decrement', async () => {
    const nd = await tlOf('l3.ipv6', 'ipv6.nd');
    const icmp6Types = packetFieldsFromEvents(nd.tl, 'icmpv6.type').map((x) => x.value);
    expect(icmp6Types).toContain(135);
    expect(icmp6Types).toContain(136);
    const ndState = stateAt(nd.tl, nd.tl.duration);
    expect(ndState.nodes['PC-A'].tables['ipv6.neighbor']!.rows.some((r) => r.cells.ipv6 === '2001:db8:1::20' && r.cells.mac === '00:bb:00:00:00:02')).toBe(true);
    const slaac = await tlOf('l3.ipv6', 'ipv6.slaac');
    const slaacFinal = stateAt(slaac.tl, slaac.tl.duration);
    const addr = slaacFinal.nodes['PC-A'].ifaces[0].ip ?? '';
    expect(addr.startsWith('2001:db8:1::')).toBe(true);
    expect(addr.length).toBeGreaterThan(10);
    const fwd = await tlOf('l3.ipv6', 'ipv6.forward');
    const hops = fwd.tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ipv6.forward');
    expect(hops.length).toBeGreaterThanOrEqual(1);
    expect(hops[0].data.hopLimitBefore - hops[0].data.hopLimitAfter).toBe(1);
    expect(fwd.tl.events.some((e) => e.kind === 'app.recv' && e.data.action === 'ping6.echo-reply')).toBe(true);
  });

  it('DHCP: DORA exchanges all 4 message types and renew at T1; relay sets giaddr', async () => {
    const dora = await tlOf('l3.dhcp', 'dhcp.dora');
    const types = packetFieldsFromEvents(dora.tl, 'dhcp.msgType').map((x) => x.value);
    expect(types).toContain(1);
    expect(types).toContain(2);
    expect(types).toContain(3);
    expect(types).toContain(5);
    expect(dora.tl.events.some((e) => e.kind === 'proto.timer' && e.data.timer === 'DHCP T1 (Renewal)')).toBe(true);
    const mid = stateAt(dora.tl, 600);
    expect(mid.nodes['PC-A'].ifaces[0].ip).toBe('10.0.0.50');
    expect(mid.nodes['PC-A'].ifaces[0].mask).toBe('255.255.255.0');
    const offerEv = dora.tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'dhcp.msgType')?.field.value === 2 && findLayer(e.data.packet, 'dhcp'));
    expect(offerEv).toBeTruthy();
    const offerPkt = offerEv!.data.packet;
    const ipL = findLayer(offerPkt, 'ipv4', 0)!;
    const udpL = findLayer(offerPkt, 'udp', 0)!;
    const dhcpL = findLayer(offerPkt, 'dhcp', 0)!;
    expect(Number(layerFields(udpL)['udp.length'])).toBe(packetContentBytes(udpL).length);
    expect(Number(layerFields(ipL)['ipv4.totalLen'])).toBe(packetContentBytes(ipL).length);
    expect(layerFields(udpL)['udp.length']).toBe(8 + 240 + dhcpL.payloadBytes!.length);
    const opts = dhcpL.payloadBytes!;
    expect(opts.slice(0, 3)).toEqual([53, 1, 2]);
    expect(opts[opts.length - 1]).toBe(255);
    // Offer carries options 53, 54, 51, 1, 3, 6
    expect(opts).toEqual(expect.arrayContaining([54, 4, 51, 4, 1, 4, 3, 4, 6, 4]));
    const relay = await tlOf('l3.dhcp', 'dhcp.relay');
    const giaddrs = packetFieldsFromEvents(relay.tl, 'dhcp.giaddr').map((x) => x.value);
    expect(giaddrs).toContain('10.0.0.1');
    expect(relay.tl.events.some((e) => e.kind === 'app.recv' && e.data.action === 'dhcp.relay')).toBe(true);
    expect(packetFieldsFromEvents(relay.tl, 'udp.dstPort').map((x) => x.value)).toEqual(expect.arrayContaining([67, 68]));
  });

  it('UDP: port demultiplexing and non-zero computed checksum', async () => {
    const { tl } = await tlOf('l4.udp', 'udp.ports-checksum');
    const dstPorts = packetFieldsFromEvents(tl, 'udp.dstPort').map((x) => x.value);
    expect(dstPorts).toContain(53);
    expect(dstPorts).toContain(161);
    const csums = packetFieldsFromEvents(tl, 'udp.checksum').map((x) => x.value);
    expect(csums.some((c) => Number(c) !== 0)).toBe(true);
    const recv = tl.events.filter((e) => e.kind === 'app.recv' && e.data.action === 'udp.recv');
    expect(recv.map((e) => e.data.dstPort)).toEqual(expect.arrayContaining([53, 161]));
  });
});

describe('scenario robustness under parameter/fault variants', () => {
  it('keeps all step binds resolvable when proxy ARP is disabled or TTL=1 expires before fragmentation', async () => {
    const arp = (await loadScenario('l3.arp', 'arp.gratuitous-proxy'))!;
    const arpOff = runScenario(arp, { params: { 'arp.proxy': false } });
    expect(arpOff.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'arp.proxy' && e.data.proxied === false)).toBe(true);
    for (const step of arp.steps) expect(eventsForStep(arpOff, step.bind), step.id).toBeTruthy();

    const frag = (await loadScenario('l3.ipv4', 'ipv4.fragment'))!;
    const ttl1 = runScenario(frag, { params: { 'ipv4.ttl': 1 } });
    expect(ttl1.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'ipv4.ttl-expired')).toBe(true);
    for (const step of frag.steps) expect(eventsForStep(ttl1, step.bind), step.id).toBeTruthy();

    const mtu400 = runScenario(frag, { faultOverrides: { 'fault.mtu400': true } });
    const fragDecisions = mtu400.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ipv4.fragment');
    expect(fragDecisions[0].data.payloadBytes).toBe(376);
    expect(fragDecisions[0].data.mtu).toBe(400);
    for (const step of frag.steps) expect(eventsForStep(mtu400, step.bind), step.id).toBeTruthy();
  });
});

describe('TCP', () => {
  it('three-way handshake sequence/ack numbers, FSM states and data ACKs', async () => {
    const { tl } = await tlOf('l4.tcp', 'tcp.handshake-data');
    const states = tl.events.filter((e) => e.kind === 'proto.state').map((e) => [e.node, e.data.from, e.data.to]);
    expect(states).toContainEqual(['PC-B', 'CLOSED', 'LISTEN']);
    expect(states).toContainEqual(['PC-A', 'CLOSED', 'SYN_SENT']);
    expect(states).toContainEqual(['PC-B', 'LISTEN', 'SYN_RCVD']);
    expect(states).toContainEqual(['PC-A', 'SYN_SENT', 'ESTABLISHED']);
    expect(states).toContainEqual(['PC-B', 'SYN_RCVD', 'ESTABLISHED']);
    const synPackets = tl.events.filter((e) => e.kind === 'net.tx' && e.data?.packet && findField(e.data.packet, 'tcp.syn')?.field.value === 1 && findField(e.data.packet, 'tcp.ack')?.field.value === 0);
    expect(synPackets.length).toBe(1);
    const syn = synPackets[0].data.packet;
    expect(findField(syn, 'tcp.seq')!.field.value).toBe(1000);
    const synack = tl.events.find((e) => e.kind === 'net.tx' && e.data?.packet && findField(e.data.packet, 'tcp.syn')?.field.value === 1 && findField(e.data.packet, 'tcp.ack')?.field.value === 1)!.data.packet;
    expect(findField(synack, 'tcp.seq')!.field.value).toBe(5000);
    expect(findField(synack, 'tcp.ackNum')!.field.value).toBe(1001);
    const dataAck = tl.events.filter((e) => e.kind === 'app.recv' && e.data.action === 'tcp.data');
    expect(dataAck.length).toBe(2);
    expect(dataAck[0].data.bytes).toBe(100);
    const final = stateAt(tl, 250);
    expect(final.nodes['PC-A'].tables['tcp.conn']!.rows[0].cells.state).toBe('ESTABLISHED');
    expect(final.nodes['PC-A'].tables['tcp.conn']!.rows[0].cells.ack).toBe(String(5001));
  });

  it('teardown reaches TIME_WAIT and waits 2×MSL (240000ms by default)', async () => {
    const { tl } = await tlOf('l4.tcp', 'tcp.teardown');
    const states = tl.events.filter((e) => e.kind === 'proto.state').map((e) => [e.data.from, e.data.to]);
    expect(states).toContainEqual(['ESTABLISHED', 'FIN_WAIT_1']);
    expect(states).toContainEqual(['ESTABLISHED', 'CLOSE_WAIT']);
    expect(states).toContainEqual(['FIN_WAIT_1', 'FIN_WAIT_2']);
    expect(states).toContainEqual(['CLOSE_WAIT', 'LAST_ACK']);
    expect(states).toContainEqual(['FIN_WAIT_2', 'TIME_WAIT']);
    expect(states).toContainEqual(['LAST_ACK', 'CLOSED']);
    expect(states).toContainEqual(['TIME_WAIT', 'CLOSED']);
    const twTimer = tl.events.find((e) => e.kind === 'proto.timer' && e.data.timer === 'TIME_WAIT (2×MSL)' && e.data.phase === 'start');
    expect(twTimer!.data.durationMs).toBe(240000); // MSL=2min per RFC 9293 §3.4.2
    const closedAt = tl.events.find((e) => e.kind === 'proto.state' && e.node === 'PC-A' && e.data.to === 'CLOSED' && e.t > 1000);
    expect(closedAt!.t).toBeGreaterThanOrEqual(240000);
  });

  it('TCP CLOSING transitions to TIME_WAIT when the ACK for local FIN arrives', async () => {
    const sc = (await loadScenario('l4.tcp', 'tcp.handshake-data'))!;
    const sim = new Sim(sc);
    sim.run();
    const session = getTcpSession(sim)!;
    expect(session).toBeTruthy();
    session.clientState = 'CLOSING';
    session.clientSeq = 2000;
    const packetId = sendTcpSegment(sim, session, false, { flags: { ack: true }, seq: session.serverSeq, ack: 2000 });
    const tx = sim.events.find((e) => e.kind === 'net.tx' && e.packet === packetId);
    expect(tx).toBeTruthy();
    const before = sim.events.length;
    handleTcpFrame(sim, session.clientNode, sim.node(session.clientNode).ifaces[0].id, tx!.data.packet);
    expect(session.clientState).toBe('TIME_WAIT');
    const newEvents = sim.events.slice(before);
    expect(newEvents.some((e) => e.kind === 'proto.state' && e.data.from === 'CLOSING' && e.data.to === 'TIME_WAIT')).toBe(true);
    expect(newEvents.some((e) => e.kind === 'proto.timer' && e.data.timer === 'TIME_WAIT (2×MSL)' && e.data.phase === 'start')).toBe(true);
  });

  it('TCP RTO retransmissions use exponential backoff', async () => {
    const base = (await loadScenario('l4.tcp', 'tcp.retransmit'))!;
    const sc: any = structuredClone(base);
    sc.id = 'tcp.rto-backoff-test';
    sc.faults = [];
    sc.steps = [];
    sc.script = [
      { at: 'start', action: 'tcp.handshake', args: { client: 'PC-A', server: 'PC-B', clientPort: 40000, serverPort: 80 } },
      { at: 100, action: 'link.down', args: { link: 'L-AB' } },
      { at: 200, action: 'tcp.retransmit', args: { bytes: 100, dropFirst: true } },
    ];
    const tl = runScenario(sc);
    const expiries = tl.events.filter((e) => e.kind === 'proto.timer' && e.data.timer === 'TCP Retransmission' && e.data.phase === 'expire');
    expect(expiries.map((e) => e.data.durationMs)).toEqual([300, 600, 1200, 2400]);
    const retrans = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'tcp.retransmit');
    expect(retrans.map((e) => e.data.rtoMs)).toEqual([300, 600, 1200, 2400]);
    expect(retrans.map((e) => e.data.attempt)).toEqual([1, 2, 3, 4]);
  });

  it('retransmission uses same seq after RTO and then receives ACK', async () => {
    const { tl } = await tlOf('l4.tcp', 'tcp.retransmit');
    const dataPkts = tl.events.filter((e) => e.kind === 'net.tx' && e.data?.packet && findField(e.data.packet, 'tcp.srcPort')?.field.value === 40000 && findField(e.data.packet, 'tcp.psh')?.field.value === 1);
    expect(dataPkts.length).toBeGreaterThanOrEqual(2);
    expect(findField(dataPkts[0].data.packet, 'tcp.seq')!.field.value).toBe(1001);
    expect(findField(dataPkts[1].data.packet, 'tcp.seq')!.field.value).toBe(1001);
    expect(tl.events.some((e) => e.kind === 'proto.timer' && e.data.timer === 'TCP Retransmission' && e.data.phase === 'expire')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'net.drop' && e.data.reason === 'loss')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'app.recv' && e.data.action === 'tcp.data')).toBe(true);
  });

  it('TCP data receiver sends the ACK and a received ACK cancels pending RTO retransmissions', async () => {
    const { tl } = await tlOf('l4.tcp', 'tcp.retransmit');
    const serverAck = tl.events.find((e) => e.kind === 'net.tx' && e.node === 'PC-B' && e.data?.packet
      && Number(findField(e.data.packet, 'tcp.ack')?.field.value) === 1
      && Number(findField(e.data.packet, 'tcp.ackNum')?.field.value) === 1101
      && findField(e.data.packet, 'ipv4.src')?.field.value === '10.0.0.2'
      && findField(e.data.packet, 'ipv4.dst')?.field.value === '10.0.0.1');
    expect(serverAck).toBeTruthy();
    expect(serverAck!.t).toBe(520);
    const clientAckRecv = tl.events.find((e) => e.kind === 'app.recv' && e.node === 'PC-A' && e.data?.action === 'tcp.recv' && e.t === 540);
    expect(clientAckRecv).toBeTruthy();
    // The retransmit at 500 succeeds; its ACK at 540 cancels the later 1100/2300/4700 backoff attempts.
    const retrans = tl.events.filter((e) => e.kind === 'proto.decision' && e.data?.kind === 'tcp.retransmit');
    expect(retrans.map((e) => e.t)).toEqual([500]);
  });

  it('TCP initial congestion window follows RFC 5681 §3.1 SMSS boundaries', () => {
    expect(initialCongestionWindow(1000)).toBe(4000);
    expect(initialCongestionWindow(1095)).toBe(4380);
    expect(initialCongestionWindow(1096)).toBe(3288);
    expect(initialCongestionWindow(1460)).toBe(4380);
    expect(initialCongestionWindow(2190)).toBe(6570);
    expect(initialCongestionWindow(2191)).toBe(4382);
  });

  it('congestion control emits IW, slow start, avoidance, fast retransmit and recovery', async () => {
    const { tl } = await tlOf('l4.tcp', 'tcp.congestion');
    const phases = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'tcp.congestion').map((e) => e.data.phase);
    expect(phases).toContain('initial');
    expect(phases).toContain('slow-start');
    expect(phases).toContain('congestion-avoidance');
    expect(phases).toContain('fast-retransmit');
    expect(phases).toContain('fast-recovery');
    const initial = tl.events.find((e) => e.data?.kind === 'tcp.congestion' && e.data.phase === 'initial')!;
    expect(initial.data.mss).toBe(1460);
    expect(initial.data.cwndMss).toBe(3); // 4380 bytes / 1460
  });

  it('RST aborts connection without FIN handshake', async () => {
    const { tl } = await tlOf('l4.tcp', 'tcp.rst');
    const states = tl.events.filter((e) => e.kind === 'proto.state').map((e) => [e.node, e.data.from, e.data.to]);
    expect(states).toContainEqual(['PC-A', 'ESTABLISHED', 'CLOSED']);
    expect(states).toContainEqual(['PC-B', 'ESTABLISHED', 'CLOSED']);
    expect(states.some(([, from, to]) => from === 'FIN_WAIT_1' || to === 'FIN_WAIT_1')).toBe(false);
    const rst = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'tcp.rst')?.field.value === 1);
    expect(rst).toBeTruthy();
  });
});

describe('Routing protocols', () => {
  it('OSPF neighbor reaches Full through Init/2-Way/ExStart/Exchange/Loading', async () => {
    const { tl } = await tlOf('rt.ospf', 'ospf.neighbor');
    const seq = tl.events.filter((e) => e.kind === 'proto.state' && e.node === 'R1').map((e) => e.data.to);
    expect(seq).toEqual(expect.arrayContaining(['Init', '2-Way', 'ExStart', 'Exchange', 'Loading', 'Full']));
    expect(seq.indexOf('Init')).toBeLessThan(seq.indexOf('2-Way'));
    expect(seq.indexOf('2-Way')).toBeLessThan(seq.indexOf('ExStart'));
    expect(seq.indexOf('ExStart')).toBeLessThan(seq.indexOf('Exchange'));
    expect(seq.indexOf('Exchange')).toBeLessThan(seq.indexOf('Loading'));
    expect(seq.indexOf('Loading')).toBeLessThan(seq.indexOf('Full'));
    const hello = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'ospf.type')?.field.value === 1)!.data.packet;
    expect(findField(hello, 'ospf.version')!.field.value).toBe(2);
    expect(findField(hello, 'ospf.hello.helloInterval')!.field.value).toBe(10);
    expect(findField(hello, 'ospf.hello.deadInterval')!.field.value).toBe(40);
    expect(findLayer(hello, 'ospf')!.bitOffset).toBe((14 + 20) * 8);
    const final = stateAt(tl, 100);
    expect(final.nodes.R1.tables['ospf.neighbor']!.rows[0].cells.state).toBe('Full');
  });

  it('OSPF DR/BDR election is non-preemptive and uses priority then Router ID', async () => {
    const { tl } = await tlOf('rt.ospf', 'ospf.dr-election');
    const elections = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ospf.dr-election');
    expect(elections.length).toBe(2);
    expect(elections[0].data.winner).toBe('2.2.2.2');
    expect(elections[0].data.bdr).toBe('3.3.3.3');
    expect(elections[1].data.nonPreemptive).toBe(true);
    expect(elections[1].data.winner).toBe('2.2.2.2'); // R1 priority raised to 200, no preemption
  });

  it('OSPF packets derive Packet Length/checksum from serialized bytes and Hello carries neighbor Router IDs', async () => {
    const { tl } = await tlOf('rt.ospf', 'ospf.neighbor');
    const seen = new Set<string>();
    let neighborHellos = 0;
    for (const ev of tl.events) {
      const p = ev.data?.packet;
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      const ospf = findLayer(p, 'ospf', 0);
      if (!ospf) continue;
      const bytes = packetContentBytes(ospf);
      expect(Number(layerFields(ospf)['ospf.packetLen'])).toBe(bytes.length);
      expect(checksum16(bytes)).toBe(0);
      const ip = findLayer(p, 'ipv4', 0)!;
      expect(Number(layerFields(ip)['ipv4.totalLen'])).toBe(packetContentBytes(ip).length);
      if (Number(layerFields(ospf)['ospf.type']) === 1 && ospf.payloadBytes?.length) {
        neighborHellos++;
        expect(bytes.length).toBe(48);
        expect(ospf.payloadBytes).toHaveLength(4);
        expect(ospf.payloadBytes).toEqual(Array(4).fill(Number(ospf.payloadBytes[0])));
      }
    }
    expect(neighborHellos).toBeGreaterThan(0);
  });

  it('OSPF LSA flooding, SPF route installation and convergence withdrawal', async () => {
    const { tl } = await tlOf('rt.ospf', 'ospf.flood-spf');
    const lsdb = stateAt(tl, tl.duration).nodes.R2.tables['ospf.lsdb']!.rows;
    expect(lsdb.some((r) => r.cells.advRouter === '1.1.1.1')).toBe(true);
    const route = stateAt(tl, tl.duration).nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '10.0.0.0/24');
    expect(route!.cells.nextHop).toBe('10.0.1.1');
    expect(route!.cells.metric).toBe('10');
    expect(route!.cells.source).toBe('OSPF');
    const spfSteps = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ospf.spf-step');
    expect(spfSteps.length).toBeGreaterThan(0);
    const conv = await tlOf('rt.ospf', 'ospf.converge');
    const removed = conv.tl.events.filter((e) => e.kind === 'table.remove' && e.data.reason?.zh?.includes('SPF'));
    expect(removed.some((e) => e.node === 'R2' && e.table?.rowId === 'route:R2:10.0.3.0/24')).toBe(true);
    expect(conv.tl.events.some((e) => e.kind === 'net.link' && e.data.up === false)).toBe(true);
    const convFinal = stateAt(conv.tl, conv.tl.duration);
    expect(convFinal.nodes.R2.tables['ospf.neighbor']!.rows.find((r) => r.cells.routerId === '3.3.3.3')!.cells.state).toBe('Down');
    expect(convFinal.nodes.R2.tables['ospf.neighbor']!.rows.find((r) => r.cells.routerId === '1.1.1.1')!.cells.state).toBe('Full');
  });

  it('OSPF DR election uses the segment interface priority and does not mix subnets', async () => {
    const sc: any = {
      id: 'ospf.dr-segment-test', chapter: 'rt.ospf',
      title: { zh: 'DR 分网段', en: 'DR per segment' }, summary: { zh: '测试', en: 'Test' }, difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'R1', kind: 'router', label: 'R1', x: 0, y: 0, routerId: '1.1.1.1', ifaces: [
            { id: 'eth0', name: 'eth0', mac: '00:01:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500, ospf: { area: '0.0.0.0', priority: 1 } },
            { id: 'eth1', name: 'eth1', mac: '00:01:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500, ospf: { area: '0.0.0.0', priority: 100 } },
          ] },
          { id: 'R2', kind: 'router', label: 'R2', x: 100, y: 0, routerId: '2.2.2.2', ifaces: [
            { id: 'eth0', name: 'eth0', mac: '00:02:00:00:00:01', ip: '10.0.1.2', mask: '255.255.255.0', mtu: 1500, ospf: { area: '0.0.0.0', priority: 50 } },
          ] },
          { id: 'R3', kind: 'router', label: 'R3', x: 200, y: 0, routerId: '3.3.3.3', ifaces: [
            { id: 'eth0', name: 'eth0', mac: '00:03:00:00:00:01', ip: '10.0.2.1', mask: '255.255.255.0', mtu: 1500, ospf: { area: '0.0.0.0', priority: 200 } },
          ] },
          { id: 'R4', kind: 'router', label: 'R4', x: 300, y: 0, routerId: '4.4.4.4', ifaces: [
            { id: 'eth0', name: 'eth0', mac: '00:04:00:00:00:01', ip: '10.0.2.2', mask: '255.255.255.0', mtu: 1500, ospf: { area: '0.0.0.0', priority: 10 } },
          ] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth1' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 5 },
          { id: 'L34', a: { node: 'R3', iface: 'eth0' }, b: { node: 'R4', iface: 'eth0' }, delayMs: 5 },
        ],
      },
      params: [], faults: [],
      script: [{ at: 'start', action: 'ospf.dr', args: { routers: ['R1', 'R2', 'R3', 'R4'], force: true } }],
      steps: [], rfcRefs: ['RFC 2328 §9.4'],
    };
    const tl = runScenario(sc);
    const elections = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ospf.dr-election');
    expect(elections.length).toBe(2);
    const segA = elections.find((e) => e.data.candidates.some((c: any) => c.router === 'R1'))!;
    const segB = elections.find((e) => e.data.candidates.some((c: any) => c.router === 'R3'))!;
    // Segments must not be mixed; R1's eth1 (priority 100) on segA beats R2 (50), R3 (200) beats R4 (10) on segB
    expect(segA.data.candidates.map((c: any) => c.router).sort()).toEqual(['R1', 'R2']);
    expect(segA.data.candidates.find((c: any) => c.router === 'R1').priority).toBe(100);
    expect(segA.data.winner).toBe('1.1.1.1');
    expect(segB.data.candidates.map((c: any) => c.router).sort()).toEqual(['R3', 'R4']);
    expect(segB.data.winner).toBe('3.3.3.3');
  });

  it('OSPF SPF uses the outgoing interface cost in each direction', async () => {
    const sc: any = {
      id: 'ospf.directional-cost-test', chapter: 'rt.ospf',
      title: { zh: 'OSPF 方向开销', en: 'OSPF directional cost' }, summary: { zh: '测试', en: 'Test' }, difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'R1', kind: 'router', label: 'R1', x: 100, y: 100, routerId: '1.1.1.1', ifaces: [
            { id: 'eth0', name: 'eth0', mac: '00:01:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500, cost: 10 },
            { id: 'eth1', name: 'eth1', mac: '00:01:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500, cost: 10 },
          ], init: { routes: [
            { prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' },
            { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' },
          ] } },
          { id: 'R2', kind: 'router', label: 'R2', x: 300, y: 100, routerId: '2.2.2.2', ifaces: [
            { id: 'eth0', name: 'eth0', mac: '00:02:00:00:00:01', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500, cost: 100 },
            { id: 'eth1', name: 'eth1', mac: '00:02:00:00:00:02', ip: '10.0.2.1', mask: '255.255.255.0', mtu: 1500, cost: 10 },
          ], init: { routes: [
            { prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' },
            { prefix: '10.0.2.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' },
          ] } },
        ],
        links: [{ id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 10, cost: 5 }],
      },
      params: [], faults: [], script: [{ at: 'start', action: 'ospf.spf', args: {} }], steps: [], rfcRefs: ['RFC 2328 §16.1'],
    };
    const tl = runScenario(sc);
    const final = stateAt(tl, tl.duration);
    // R2's outgoing interface toward R1 has cost 100; R1's outbound cost is 10.
    expect(final.nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '10.0.1.0/24')!.cells.metric).toBe('100');
    expect(final.nodes.R1.tables.route!.rows.find((r) => r.cells.prefix === '10.0.2.0/24')!.cells.metric).toBe('10');
  });

  it('OSPFv3 packets derive Packet Length/checksum from serialized bytes and Hello carries neighbor Router IDs', async () => {
    const { tl } = await tlOf('rt.ospfv3', 'ospf.v3-neighbor');
    const v6Bytes = (ip: string) => {
      const v = parseIPv6(ip);
      const out: number[] = [];
      for (let i = 15; i >= 0; i--) out.push(Number((v >> BigInt(i * 8)) & 0xffn));
      return out;
    };
    const seen = new Set<string>();
    let neighborHellos = 0;
    for (const ev of tl.events) {
      const p = ev.data?.packet;
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      const ospf = findLayer(p, 'ospfv3', 0);
      if (!ospf) continue;
      const f = layerFields(ospf);
      const bytes = packetContentBytes(ospf);
      expect(Number(f['ospfv3.packetLen'])).toBe(bytes.length);
      const ip6 = findLayer(p, 'ipv6', 0)!;
      const ip6f = layerFields(ip6);
      expect(Number(ip6f['ipv6.payloadLen'])).toBe(bytes.length);
      const len = Number(f['ospfv3.packetLen']);
      const pseudo = [
        ...v6Bytes(String(ip6f['ipv6.src'])), ...v6Bytes(String(ip6f['ipv6.dst'])),
        (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255,
        0, 0, 0, 89,
      ];
      expect(checksum16([...pseudo, ...bytes])).toBe(0);
      if (Number(f['ospfv3.type']) === 1 && ospf.payloadBytes?.length) {
        neighborHellos++;
        expect(bytes.length).toBe(40);
        expect(ospf.payloadBytes).toHaveLength(4);
        expect(ospf.payloadBytes).toEqual(Array(4).fill(Number(ospf.payloadBytes[0])));
      }
    }
    expect(neighborHellos).toBeGreaterThan(0);
  });

  it('OSPFv3: IPv6 Next Header 89, version 3, 16-byte header, neighbor reaches Full and LSA types installed', async () => {
    const { tl } = await tlOf('rt.ospfv3', 'ospf.v3-neighbor');
    const hello = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'ospfv3.type')?.field.value === 1)!.data.packet;
    expect(findField(hello, 'ipv6.nextHeader')!.field.value).toBe(89);
    expect(findField(hello, 'ospfv3.version')!.field.value).toBe(3);
    expect(findField(hello, 'ospfv3.hello.helloInterval')!.field.value).toBe(10);
    expect(findField(hello, 'ospfv3.hello.deadInterval')!.field.value).toBe(40);
    expect(findLayer(hello, 'ospfv3')!.bitOffset).toBe((14 + 40) * 8);
    const states = tl.events.filter((e) => e.kind === 'proto.state' && e.node === 'R1').map((e) => e.data.to);
    expect(states).toEqual(expect.arrayContaining(['Init', '2-Way', 'ExStart', 'Exchange', 'Loading', 'Full']));
    const lsdb = stateAt(tl, tl.duration).nodes.R1.tables['ospf.lsdb']!.rows;
    expect(lsdb.some((r) => r.cells.type === '0x2001 Router-LSA')).toBe(true);
    expect(lsdb.some((r) => r.cells.type === '0x0008 Link-LSA')).toBe(true);
  });

  it('routeLookup ignores IPv6 prefixes for IPv4 lookups and matches IPv6 prefixes', async () => {
    const sc = (await loadScenario('rt.ospfv3', 'ospf.v3-flood-spf'))!;
    const sim = new Sim(sc);
    sim.run();
    // IPv6 prefixes in the RIB must not throw when looking up an IPv4 destination
    expect(() => sim.routeLookup('R1', '10.0.0.1')).not.toThrow();
    const v4 = sim.routeLookup('R1', '10.0.0.1');
    expect(v4).toBeUndefined();
    // IPv6 lookup matches the longest IPv6 prefix and returns the link-local next hop
    const v6 = sim.routeLookup('R1', '2001:db8:3::10');
    expect(v6?.row?.cells.prefix).toBe('2001:db8:3::/64');
    expect(v6?.nextHop).toBe('fe80::2');
    // Mixed table: an IPv4 default route still works even with IPv6 prefixes present
    const r1 = sim.state.nodes.R1;
    r1.tables.route!.rows.push({ id: 'route:R1:0.0.0.0/0', cells: { prefix: '0.0.0.0/0', nextHop: '10.0.0.1', iface: 'eth0', metric: '0', source: 'static' } });
    const v4default = sim.routeLookup('R1', '198.51.100.1');
    expect(v4default?.row?.cells.prefix).toBe('0.0.0.0/0');
    expect(v4default?.nextHop).toBe('10.0.0.1');
  });

  it('OSPFv3 master/slave compares Router IDs numerically (10.0.0.10 > 10.0.0.9)', async () => {
    const base = (await loadScenario('rt.ospfv3', 'ospf.v3-neighbor'))!;
    const sc: any = structuredClone(base);
    sc.id = 'ospf.v3-master-test';
    sc.topology.nodes.find((n: any) => n.id === 'R1').routerId = '10.0.0.9';
    sc.topology.nodes.find((n: any) => n.id === 'R2').routerId = '10.0.0.10';
    sc.steps = [];
    const tl = runScenario(sc);
    const decision = tl.events.find((e) => e.kind === 'proto.decision' && e.data.kind === 'ospfv3.master-slave');
    expect(decision?.data.master).toBe('10.0.0.10');
  });

  it('OSPFv3 falls back to derived link-local addresses on IPv4-only interfaces', async () => {
    const base = (await loadScenario('rt.ospfv3', 'ospf.v3-neighbor'))!;
    const sc: any = structuredClone(base);
    sc.id = 'ospf.v3-ipv4-addr-test';
    sc.steps = [];
    for (const n of sc.topology.nodes) {
      for (const i of n.ifaces) i.ip = i.id === 'eth0' ? `10.0.0.${n.id === 'R1' ? 1 : 2}` : i.ip;
    }
    let tl: any;
    expect(() => { tl = runScenario(sc); }).not.toThrow();
    const hello = tl.events.find((e: any) => e.data?.packet && findLayer(e.data.packet, 'ipv6') && findField(e.data.packet, 'ospfv3.type'));
    expect(hello).toBeTruthy();
    const ipv6Layer = findLayer(hello.data.packet, 'ipv6', 0)!;
    expect(String(layerFields(ipv6Layer)['ipv6.src'])).toMatch(/^fe80:/);
    expect(String(layerFields(ipv6Layer)['ipv6.dst'])).toBe('ff02::5');
    expect(tl.events.some((e: any) => e.kind === 'app.recv' && e.data.action === 'ospfv3.recv')).toBe(true);
  });

  it('OSPFv3 DR/BDR election: priority then Router ID, non-preemptive', async () => {
    const { tl } = await tlOf('rt.ospfv3', 'ospf.v3-dr');
    const decisions = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ospfv3.dr-election');
    expect(decisions.length).toBe(2);
    expect(decisions[0].data.winner).toBe('2.2.2.2');
    expect(decisions[0].data.bdr).toBe('3.3.3.3');
    // Raising R1 priority to 200 does not preempt the existing DR
    expect(decisions[1].data.winner).toBe('2.2.2.2');
    expect(decisions[1].data.nonPreemptive).toBe(true);
    const nbrs = stateAt(tl, tl.duration).nodes.R1.tables['ospf.neighbor']!.rows;
    expect(nbrs.every((r) => r.cells.dr === '2.2.2.2')).toBe(true);
  });

  it('OSPFv3 flooding and IPv6 SPF: 0x2001/0x0008/0x2009, Link-LSA scope, IPv6 routes', async () => {
    const { tl } = await tlOf('rt.ospfv3', 'ospf.v3-flood-spf');
    const final = stateAt(tl, tl.duration);
    const r2Lsdb = final.nodes.R2.tables['ospf.lsdb']!.rows;
    expect(r2Lsdb.some((r) => r.id === 'ospf.lsdb:R1:0x2001:1.1.1.1')).toBe(true);
    expect(r2Lsdb.some((r) => r.id === 'ospf.lsdb:R1:0x2009:2001:db8:1::/64')).toBe(true);
    expect(r2Lsdb.some((r) => r.id === 'ospf.lsdb:R1:0x0008:eth0')).toBe(true);
    expect(r2Lsdb.some((r) => r.id === 'ospf.lsdb:R1:0x0008:eth1')).toBe(false);
    const r3Lsdb = final.nodes.R3.tables['ospf.lsdb']!.rows;
    expect(r3Lsdb.some((r) => r.id.startsWith('ospf.lsdb:R1:0x0008:'))).toBe(false);
    expect(r3Lsdb.some((r) => r.id === 'ospf.lsdb:R2:0x0008:eth1')).toBe(true);
    expect(r3Lsdb.some((r) => r.id === 'ospf.lsdb:R2:0x0008:eth0')).toBe(false);
    const r2Routes = final.nodes.R2.tables['route']!.rows;
    const toH1 = r2Routes.find((r) => r.cells.prefix === '2001:db8:1::/64')!;
    expect(toH1.cells.nextHop).toBe('fe80::1');
    expect(toH1.cells.metric).toBe('10');
    expect(toH1.cells.source).toBe('OSPFv3');
    const r1Routes = final.nodes.R1.tables['route']!.rows;
    const toH2 = r1Routes.find((r) => r.cells.prefix === '2001:db8:3::/64')!;
    expect(toH2.cells.nextHop).toBe('fe80::2');
    expect(toH2.cells.metric).toBe('30');
    expect(tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'ospfv3.route-install').length).toBe(3);
  });

  it('OSPFv3 reconvergence: dead timer, reflood and withdraw unreachable IPv6 routes', async () => {
    const { tl } = await tlOf('rt.ospfv3', 'ospf.v3-converge');
    expect(tl.events.some((e) => e.kind === 'net.link' && e.data.up === false)).toBe(true);
    expect(tl.events.some((e) => e.kind === 'proto.timer' && e.data.timer === 'OSPFv3 Dead')).toBe(true);
    const removed = tl.events.filter((e) => e.kind === 'table.remove' && e.data.reason?.zh?.includes('SPF'));
    expect(removed.some((e) => e.node === 'R2' && e.table?.rowId === 'route:R2:2001:db8:3::/64')).toBe(true);
    expect(removed.some((e) => e.node === 'R1' && e.table?.rowId === 'route:R1:2001:db8:3::/64')).toBe(true);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.R2.tables['route']!.rows.some((r) => r.cells.prefix === '2001:db8:3::/64')).toBe(false);
    expect(final.nodes.R2.tables['ospf.neighbor']!.rows.find((r) => r.cells.routerId === '3.3.3.3')!.cells.state).toBe('Down');
  });

  it('BGP session reaches Established with OPEN fields and Hold Time 90', async () => {
    const { tl } = await tlOf('rt.bgp', 'bgp.session');
    const states = tl.events.filter((e) => e.kind === 'proto.state' && e.node === 'R1').map((e) => e.data.to);
    expect(states).toEqual(['Connect', 'OpenSent', 'OpenConfirm', 'Established']);
    const open = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'bgp.open.version'))!.data.packet;
    expect(findField(open, 'bgp.open.version')!.field.value).toBe(4);
    expect(findField(open, 'bgp.open.holdTime')!.field.value).toBe(90);
    expect(findField(open, 'bgp.open.myAs')!.field.value).toBe(65001);
    expect(findField(open, 'bgp.marker')!.field.value).toBe('0xffffffffffffffffffffffffffffffff');
    const ka = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'bgp.keepalive' in {} ? 'x' : 'bgp.type')?.field.value === 4)!.data.packet;
    expect(findField(ka, 'bgp.length')!.field.value).toBe(19);
    const final = stateAt(tl, 60);
    expect(final.nodes.R1.tables['bgp.peer']!.rows[0].cells.state).toBe('Established');
    expect(tl.events.some((e) => e.kind === 'proto.timer' && e.data.timer === 'BGP Keepalive')).toBe(true);
  });

  it('BGP UPDATE installs Adj-RIB-In and Loc-RIB with AS_PATH prepend for eBGP', async () => {
    const { tl } = await tlOf('rt.bgp', 'bgp.update-select');
    const final = stateAt(tl, tl.duration);
    const adj = final.nodes.R2.tables['bgp.adjRibIn']!.rows.find((r) => r.cells.prefix === '203.0.113.0/24')!;
    expect(adj.cells.asPath).toBe('65001');
    expect(adj.cells.peer).toBe('10.0.0.1');
    const loc = final.nodes.R2.tables['bgp.locRib']!.rows.find((r) => r.cells.prefix === '203.0.113.0/24')!;
    expect(loc.cells.nextHop).toBe('10.0.0.1');
  });

  it('BGP best-path follows RFC 4271 order and policy changes the result', async () => {
    const { tl } = await tlOf('rt.bgp', 'bgp.best-path');
    const steps = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'bgp.best-path-step');
    const rules = steps.map((e) => e.data.rule);
    expect(rules.slice(0, 5)).toEqual(['local-pref', 'as-path-length', 'origin', 'med', 'ebgp-over-ibgp']);
    // local-pref eliminates 10.0.0.3
    expect(steps[0].data.eliminated.map((x: any) => x.id)).toContain('10.0.0.3');
    // as-path eliminates 10.0.0.2
    expect(steps[1].data.eliminated.map((x: any) => x.id)).toContain('10.0.0.2');
    // ebgp-over-ibgp eliminates 10.0.0.5
    expect(steps[4].data.eliminated.map((x: any) => x.id)).toContain('10.0.0.5');
    const results = tl.events.filter((e) => e.kind === 'proto.decision' && e.data.kind === 'bgp.best-path-result');
    expect(results[0].data.winner).toBe('10.0.0.4');
    expect(results[1].data.winner).toBe('10.0.0.5');
    const final = stateAt(tl, tl.duration).nodes.R1.tables['bgp.locRib']!.rows.find((r) => r.cells.prefix === '203.0.113.0/24')!;
    expect(final.meta?.attrs?.peerIp).toBe('10.0.0.5');
  });

  it('BGP route reflection rejects CLUSTER_LIST loops and compares MED per neighbor AS group', async () => {
    const makeSc = (script: any[]) => ({
      id: 'bgp.med-cluster-test', chapter: 'rt.bgp',
      title: { zh: '测试', en: 'Test' }, summary: { zh: '测试', en: 'Test' }, difficulty: 'standard',
      topology: {
        nodes: [{ id: 'R1', kind: 'router', label: 'R1', x: 0, y: 0, asn: 65000, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:01:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }] }],
        links: [],
      },
      params: [{ id: 'bgp.routeReflector', label: { zh: 'RR', en: 'RR' }, kind: 'select', options: [{ value: 'R1', label: { zh: 'R1', en: 'R1' } }], default: 'R1', affects: { zh: 'RR', en: 'RR' } }], faults: [], script, steps: [], rfcRefs: ['RFC 4271 §9.1.2.2', 'RFC 4456 §8'],
    });
    // CLUSTER_LIST loop: RR R1 with clusterId 1.1.1.1 ignores route already carrying its cluster ID
    const loopTl = runScenario(makeSc([
      { at: 'start', action: 'bgp.seed', args: { router: 'R1', prefix: '203.0.113.0/24', routes: [{ peerIp: '10.0.0.2', remoteAs: 65001, neighborAs: 65001, ebgp: false, asPath: [65001], localPref: 100, med: 1, origin: 'IGP', nextHop: '10.0.0.2', bgpId: '2.2.2.2', clusterList: ['1.1.1.1'] }] } },
      { at: 50, action: 'bgp.select', args: { router: 'R1', prefix: '203.0.113.0/24' } },
    ]) as any);
    const loopSimState = stateAt(loopTl, loopTl.duration);
    expect(loopSimState.nodes.R1.tables['bgp.locRib']?.rows ?? []).toHaveLength(0);
    expect(loopTl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'bgp.best-path-step' && e.data.rule === 'eligibility' && e.data.eliminated?.some((x: any) => x.id === '10.0.0.2'))).toBe(true);
    // MED is compared only within same neighboring AS: AS65001 med20 loses to med10, AS65002 med5 is not eliminated at MED step
    const medTl = runScenario(makeSc([
      { at: 'start', action: 'bgp.seed', args: { router: 'R1', prefix: '203.0.113.0/24', routes: [
        { peerIp: '10.0.0.2', remoteAs: 65001, neighborAs: 65001, ebgp: true, asPath: [65001], localPref: 100, med: 20, origin: 'IGP', nextHop: '10.0.0.2', igpCost: 5, bgpId: '2.2.2.2' },
        { peerIp: '10.0.0.3', remoteAs: 65001, neighborAs: 65001, ebgp: true, asPath: [65001], localPref: 100, med: 10, origin: 'IGP', nextHop: '10.0.0.3', igpCost: 5, bgpId: '3.3.3.3' },
        { peerIp: '10.0.0.4', remoteAs: 65002, neighborAs: 65002, ebgp: true, asPath: [65002], localPref: 100, med: 5, origin: 'IGP', nextHop: '10.0.0.4', igpCost: 5, bgpId: '4.4.4.4' },
      ] } },
      { at: 50, action: 'bgp.select', args: { router: 'R1', prefix: '203.0.113.0/24' } },
    ]) as any);
    const medStep = medTl.events.find((e) => e.kind === 'proto.decision' && e.data.kind === 'bgp.best-path-step' && e.data.rule === 'med');
    expect(medStep).toBeTruthy();
    expect(medStep!.data.eliminated.map((x: any) => x.id)).toContain('10.0.0.2');
    expect(medStep!.data.eliminated.map((x: any) => x.id)).not.toContain('10.0.0.4');
    expect(medStep!.data.remaining).toContain('10.0.0.3');
    expect(medStep!.data.remaining).toContain('10.0.0.4');
  });

  it('BGP IBGP split horizon blocks re-advertisement; RR reflects with originator/cluster', async () => {
    const split = await tlOf('rt.bgp', 'bgp.ibgp-split');
    expect(split.tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'bgp.advertise-blocked' && e.data.peer === '10.0.2.2')).toBe(true);
    expect(stateAt(split.tl, split.tl.duration).nodes.R4.tables['bgp.locRib']?.rows.length ?? 0).toBe(0);
    const rr = await tlOf('rt.bgp', 'bgp.reflect');
    const advertised = rr.tl.events.find((e) => e.kind === 'proto.decision' && e.data.kind === 'bgp.advertise' && e.data.peer === '10.0.2.2');
    expect(advertised).toBeTruthy();
    expect(advertised!.data.reflected).toBe(true);
    expect(advertised!.data.originatorId).toBe('3.3.3.3');
    expect(advertised!.data.clusterList).toEqual(['2.2.2.2']);
    const r4 = stateAt(rr.tl, rr.tl.duration).nodes.R4.tables['bgp.adjRibIn']!.rows;
    expect(r4.some((r) => r.cells.prefix === '198.51.100.0/24')).toBe(true);
  });

  it('BGP withdraw removes route and NOTIFICATION returns session to Idle', async () => {
    const { tl } = await tlOf('rt.bgp', 'bgp.withdraw');
    expect(tl.events.some((e) => e.kind === 'table.remove' && e.node === 'R2' && e.table?.kind === 'bgp.adjRibIn')).toBe(true);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.R2.tables['bgp.locRib']?.rows.find((r) => r.cells.prefix === '203.0.113.0/24')).toBeUndefined();
    expect(final.nodes.R2.tables['bgp.peer']!.rows[0].cells.state).toBe('Idle');
    const notif = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'bgp.notif.errorCode') && findField(e.data.packet, 'bgp.notif.errorCode')!.field.value === 6);
    expect(notif).toBeTruthy();
  });

  it('BGP UPDATE length matches serialized bytes and omits LOCAL_PREF toward eBGP', async () => {
    const { tl } = await tlOf('rt.bgp', 'bgp.update-select');
    const isUpdateWithAttrs = (pkt: any) => {
      const l = pkt ? findLayer(pkt, 'bgp', 0) : undefined;
      return !!l && Number(layerFields(l)['bgp.type']) === 2 && Number(layerFields(l)['bgp.update.pathAttrLen']) > 0;
    };
    const upd = tl.events.find((e) => e.kind === 'net.tx' && isUpdateWithAttrs(e.data?.packet));
    expect(upd).toBeTruthy();
    const pkt = upd!.data.packet;
    const bgp = findLayer(pkt, 'bgp', 0)!;
    const f = layerFields(bgp);
    const bytes = packetContentBytes(bgp);
    expect(bytes.length).toBe(Number(f['bgp.length']));
    expect(Number(f['bgp.update.withdrawnLen'])).toBe(0);
    expect(Number(f['bgp.update.pathAttrLen'])).toBe(bytes.length - 23 - 4); // /24 NLRI = 4 bytes
    expect(String(f['bgp.update.pathAttrs'])).not.toContain('LOCAL_PREF');
    // Withdrawal length uses encoded prefix bytes (/24 => 4), no path attributes or NLRI
    const wd = await tlOf('rt.bgp', 'bgp.withdraw');
    const withdrawEv = wd.tl.events.find((e) => e.kind === 'net.tx' && e.data?.packet && Number(layerFields(findLayer(e.data.packet, 'bgp', 0)!)['bgp.update.withdrawnLen']) === 4);
    expect(withdrawEv).toBeTruthy();
    const wBgp = findLayer(withdrawEv!.data.packet, 'bgp', 0)!;
    const wf = layerFields(wBgp);
    const wBytes = packetContentBytes(wBgp);
    expect(Number(wf['bgp.length'])).toBe(27);
    expect(wBytes.length).toBe(27);
    expect(Number(wf['bgp.update.pathAttrLen'])).toBe(0);
    // iBGP update carries LOCAL_PREF and keeps declared length equal to actual bytes
    const rr = await tlOf('rt.bgp', 'bgp.reflect');
    const ibgpUpdate = rr.tl.events.find((e) => {
      if (e.kind !== 'net.tx' || !e.data?.packet) return false;
      const bgpLayer = findLayer(e.data.packet, 'bgp', 0);
      if (!bgpLayer) return false;
      const lf = layerFields(bgpLayer);
      return Number(lf['bgp.type']) === 2 && Number(lf['bgp.update.pathAttrLen']) > 0 && String(lf['bgp.update.pathAttrs']).includes('LOCAL_PREF');
    });
    expect(ibgpUpdate).toBeTruthy();
    const iBgp = findLayer(ibgpUpdate!.data.packet, 'bgp', 0)!;
    expect(packetContentBytes(iBgp).length).toBe(Number(layerFields(iBgp)['bgp.length']));
  });

  it('BGP withdrawal propagates downstream and removes Adj-RIB-Out entries', async () => {
    const macFor = (ip: string) => `02:00:${ip.split('.').slice(1).map((x) => x.padStart(2, '0')).join(':')}:01`;
    const router = (id: string, x: number, asn: number, rid: string, ifaces: Array<{ id: string; ip: string }>, peers: Array<{ peer: string; remoteAs: number }>) => ({
      id, kind: 'router' as const, label: id, x, y: 200, asn, routerId: rid,
      ifaces: ifaces.map((i) => ({ ...i, name: i.id, mac: macFor(i.ip), mask: '255.255.255.0', mtu: 1500 })),
      init: { arp: peers.map((p) => ({ ip: p.peer, mac: macFor(p.peer) })), bgpPeers: peers },
    });
    const sc: any = {
      id: 'bgp.withdraw-chain-test', chapter: 'rt.bgp',
      title: { zh: 'BGP 撤销传播', en: 'BGP withdrawal propagation' },
      summary: { zh: '测试', en: 'Test' }, difficulty: 'standard',
      topology: {
        nodes: [
          router('R1', 100, 65001, '1.1.1.1', [{ id: 'eth0', ip: '10.0.0.1' }], [{ peer: '10.0.0.2', remoteAs: 65002 }]),
          router('R2', 300, 65002, '2.2.2.2', [{ id: 'eth0', ip: '10.0.0.2' }, { id: 'eth1', ip: '10.0.1.1' }], [{ peer: '10.0.0.1', remoteAs: 65001 }, { peer: '10.0.1.2', remoteAs: 65003 }]),
          router('R3', 500, 65003, '3.3.3.3', [{ id: 'eth0', ip: '10.0.1.2' }], [{ peer: '10.0.1.1', remoteAs: 65002 }]),
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 10 },
        ],
      },
      params: [], faults: [],
      script: [
        { at: 'start', action: 'bgp.session', args: {} },
        { at: 200, action: 'bgp.update', args: { from: 'R1', to: 'R2', prefix: '203.0.113.0/24', nextHop: '10.0.0.1', asPath: [], localPref: 100, origin: 'IGP' } },
        { at: 400, action: 'bgp.withdraw', args: { from: 'R1', to: 'R2', prefix: '203.0.113.0/24' } },
      ],
      steps: [], rfcRefs: ['RFC 4271 §9.2'],
    };
    const tl = runScenario(sc);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.R3.tables['bgp.locRib']?.rows.some((r) => r.cells.prefix === '203.0.113.0/24') ?? false).toBe(false);
    expect(final.nodes.R3.tables['bgp.adjRibIn']?.rows.some((r) => r.cells.prefix === '203.0.113.0/24')).toBe(false);
    expect(final.nodes.R2.tables['bgp.locRib']?.rows.some((r) => r.cells.prefix === '203.0.113.0/24') ?? false).toBe(false);
    expect(final.nodes.R2.tables['bgp.adjRibOut']?.rows.some((r) => r.cells.prefix === '203.0.113.0/24') ?? false).toBe(false);
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.node === 'R2' && e.data.kind === 'bgp.withdraw-advertise' && e.data.peer === '10.0.1.2')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'table.remove' && e.node === 'R2' && e.table?.kind === 'bgp.adjRibOut')).toBe(true);
  });
});

describe('RIP / RIPv2 / IS-IS (optional extensions)', () => {
  it('RIP: preserves static/OSPF routes, compares metric/AD, and applies split horizon', async () => {
    const base = (await loadScenario('rt.rip', 'rip.v1-basic'))!;
    // 1) static route must not be overwritten by RIP; 2) better metric from same RIP wins, worse ignored
    const sc: any = structuredClone(base);
    sc.id = 'rip.route-selection-test';
    sc.faults = [];
    sc.steps = [];
    sc.topology.nodes.find((n: any) => n.id === 'R2').init = {
      routes: [
        { prefix: '192.168.1.0/24', nextHop: '10.0.0.99', iface: 'eth0', metric: 5, source: 'static' },
        { prefix: '172.16.0.0/24', nextHop: '10.0.0.50', iface: 'eth0', metric: 2, source: 'RIP v1' },
      ],
    };
    sc.script = [
      { at: 'start', action: 'rip.v1-send', args: { from: 'R1', to: 'R2', command: 2, entries: [
        { ip: '192.168.1.0', metric: 1 },
        { ip: '172.16.0.0', metric: 5 },
      ] } },
      { at: 50, action: 'rip.v1-send', args: { from: 'R1', to: 'R2', command: 2, entries: [
        { ip: '172.16.0.0', metric: 1 },
      ] } },
    ];
    const tl = runScenario(sc);
    const mid = stateAt(tl, 30);
    expect(mid.nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '192.168.1.0/24')!.cells.source).toBe('static');
    expect(mid.nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '172.16.0.0/24')!.cells.metric).toBe('2');
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '172.16.0.0/24')!.cells.metric).toBe('2'); // incoming 1+1=2 equals existing metric 2 -> same next hop? iface differs; keep existing
    // Split horizon: R2 learned 10.10.0.0/23 from R1 on eth0; advertising back toward R1 omits it (no poison reverse)
    const v2 = (await loadScenario('rt.rip', 'rip.v2-update'))!;
    const sc2: any = structuredClone(v2);
    sc2.id = 'rip.split-horizon-test';
    sc2.faults = [];
    sc2.steps = [];
    sc2.script = [
      { at: 'start', action: 'rip.v2-send', args: { from: 'R1', to: 'R2', command: 2, entries: [{ ip: '10.10.0.0', mask: '255.255.254.0', routeTag: 100, nextHop: '0.0.0.0', metric: 1 }] } },
      { at: 100, action: 'rip.v2-send', args: { from: 'R2', to: 'R1', command: 2, entries: [{ ip: '10.10.0.0', mask: '255.255.254.0', routeTag: 100, nextHop: '0.0.0.0', metric: 2 }] } },
    ];
    const tl2 = runScenario(sc2);
    const back = tl2.events.find((e) => e.kind === 'net.tx' && e.node === 'R2' && e.data?.packet && findLayer(e.data.packet, 'rip'));
    expect(back).toBeTruthy();
    const backPacket = back!.data.packet;
    expect(backPacket.layers.some((l: any) => l.defKey === 'rip.entry' || l.defKey === 'ripv1.entry')).toBe(false);
  });

  it('RIPv1: UDP 520, 4-byte header, 20-byte entry, metric +1, timers 30/180/120 and metric=16 withdraw', async () => {
    const { tl } = await tlOf('rt.rip', 'rip.v1-basic');
    const pkt = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'rip.version'))!.data.packet;
    expect(findField(pkt, 'udp.dstPort')!.field.value).toBe(520);
    expect(findField(pkt, 'rip.version')!.field.value).toBe(1);
    expect(findField(pkt, 'rip.command')!.field.value).toBe(2);
    expect(findField(pkt, 'ripv1.entry.afi')!.field.value).toBe(2);
    expect(findField(pkt, 'ripv1.entry.metric')!.field.value).toBe(1);
    expect(findLayer(pkt, 'rip')!.bitOffset).toBe((14 + 20 + 8) * 8);
    const timers = tl.events.filter((e) => e.kind === 'proto.timer' && e.data.timer?.startsWith('RIP ')).map((e) => [e.data.timer, e.data.durationMs]);
    expect(timers).toContainEqual(['RIP Update', 30000]);
    expect(timers).toContainEqual(['RIP Timeout', 180000]);
    expect(timers).toContainEqual(['RIP Garbage Collection', 120000]);
    const mid = stateAt(tl, 300);
    expect(mid.nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '192.168.1.0/24')!.cells.metric).toBe('2');
    expect(mid.nodes.R3.tables.route!.rows.find((r) => r.cells.prefix === '192.168.1.0/24')!.cells.metric).toBe('3');
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.R2.tables.route!.rows.some((r) => r.cells.prefix === '192.168.1.0/24')).toBe(false);
    expect(final.nodes.R3.tables.route!.rows.some((r) => r.cells.prefix === '192.168.1.0/24')).toBe(false);
  });

  it('RIPv2: multicast 224.0.0.9, Route Tag/Mask/Next Hop, classless /23, poison reverse', async () => {
    const { tl } = await tlOf('rt.rip', 'rip.v2-update');
    const pkt = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'rip.version')?.field.value === 2)!.data.packet;
    expect(findField(pkt, 'ipv4.dst')!.field.value).toBe('224.0.0.9');
    expect(findField(pkt, 'eth.dst')!.field.value).toBe('01:00:5e:00:00:09');
    expect(findField(pkt, 'rip.entry.subnetMask')!.field.value).toBe('255.255.254.0');
    expect(findField(pkt, 'rip.entry.routeTag')!.field.value).toBe(100);
    expect(findField(pkt, 'rip.entry.nextHop')!.field.value).toBe('0.0.0.0');
    expect(packetFieldsFromEvents(tl, 'rip.entry.metric').map((x) => x.value)).toContain(16);
    const mid = stateAt(tl, 300);
    expect(mid.nodes.R2.tables.route!.rows.find((r) => r.cells.prefix === '10.10.0.0/23')!.cells.metric).toBe('2');
    expect(mid.nodes.R3.tables.route!.rows.find((r) => r.cells.prefix === '10.10.0.0/23')!.cells.metric).toBe('3');
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'rip.poison-reverse')).toBe(true);
  });

  it('IS-IS: P2P IIH, L1 LSP, LSDB, SPF routes and header constants', async () => {
    const { tl } = await tlOf('rt.isis', 'isis.l1-convergence');
    const iih = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'isis.pduType')?.field.value === 17)!.data.packet;
    expect(findField(iih, 'isis.discriminator')!.field.value).toBe(0x83);
    expect(findField(iih, 'isis.version')!.field.value).toBe(1);
    expect(findField(iih, 'isis.lengthIndicator')!.field.value).toBe(20);
    expect(findField(iih, 'isis.p2p.circuitType')!.field.value).toBe(3);
    const lsp = tl.events.find((e) => e.data?.packet && findField(e.data.packet, 'isis.pduType')?.field.value === 18)!.data.packet;
    expect(findField(lsp, 'isis.lengthIndicator')!.field.value).toBe(27);
    expect(findField(lsp, 'isis.lsp.remainingLifetime')!.field.value).toBe(1200);
    expect(Number(findField(lsp, 'isis.lsp.checksum')!.field.value)).toBeGreaterThan(0);
    // ISO 8473 checksum verification: processing from Source ID to end including checksum bytes yields C0=C1=0 mod 255
    const lspLayer = findLayer(lsp, 'isis', 0)!;
    const lspF = layerFields(lspLayer);
    const lspAll = [...serializeFields('isis.lsp', lspF), ...(lspLayer.payloadBytes ?? [])].slice(12);
    let v0 = 0;
    let v1 = 0;
    for (const b of lspAll) { v0 = (v0 + b) % 255; v1 = (v1 + v0) % 255; }
    expect(v0).toBe(0);
    expect(v1).toBe(0);
    const mid = stateAt(tl, 160);
    expect(mid.nodes.R1.tables['isis.neighbor']!.rows.some((r) => r.cells.systemId === '000000000022' && r.cells.state === 'Up')).toBe(true);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.R2.tables['isis.lsdb']!.rows.some((r) => r.cells.lspId === '00:00:00:00:00:11:00:00')).toBe(true);
    expect(final.nodes.R1.tables.route!.rows.find((r) => r.cells.prefix === '172.16.3.0/24')!.cells.metric).toBe('20');
    expect(final.nodes.R3.tables.route!.rows.find((r) => r.cells.prefix === '172.16.1.0/24')!.cells.metric).toBe('20');
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'isis.spf')).toBe(true);
  });
});

describe('Datacenter protocols', () => {
  it('VXLAN: nested encapsulation order, 24-bit VNI, UDP 4789, overhead 50, decap/learn', async () => {
    const { tl } = await tlOf('dc.vxlan', 'vxlan.encap-learning');
    const vxEvent = tl.events.find((e) => e.data?.packet && findLayer(e.data.packet, 'vxlan'));
    expect(vxEvent).toBeTruthy();
    const pkt = vxEvent!.data.packet;
    expect(pkt.layers.map((l: any) => l.proto)).toEqual(['ethernet', 'ipv4', 'udp', 'vxlan', 'ethernet', 'ipv4', 'icmp']);
    expect(findField(pkt, 'udp.dstPort')!.field.value).toBe(4789);
    expect(findField(pkt, 'vxlan.vni')!.field.value).toBe(100);
    expect(findField(pkt, 'vxlan.flags')!.field.value).toBe(0x08);
    expect(VXLAN_OVERHEAD).toBe(50);
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'vxlan.encapsulate' && e.data.overheadBytes === 50)).toBe(true);
    const final = stateAt(tl, tl.duration);
    expect(final.nodes.VTEP2.tables['vxlan.vtep']!.rows.some((r) => r.cells.mac === '00:aa:00:00:00:01' && r.cells.vtep === '192.168.1.1')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'net.flood' && e.data.scope === 'VNI 100')).toBe(true);
    expect(tl.events.some((e) => e.kind === 'net.drop' && e.data.reason === 'vxlan-mtu-exceeded')).toBe(true);
  });

  it('EVPN: Type 2 advertisement, control-plane learning, known unicast, migration sequence', async () => {
    const { tl } = await tlOf('dc.evpn', 'evpn.mac-ip-learning');
    const final = stateAt(tl, tl.duration);
    const vtep3Rib = final.nodes.VTEP3.tables['evpn.rib']!.rows;
    expect(vtep3Rib.some((r) => r.cells.type.startsWith('2') && r.cells.prefix === '00:aa:00:00:00:01/10.1.0.1')).toBe(true);
    // after migration, VTEP3 forwarding points to VTEP2
    const fwd = final.nodes.VTEP3.tables['vxlan.vtep']!.rows.find((r) => r.cells.mac === '00:aa:00:00:00:01')!;
    expect(fwd.cells.vtep).toBe('192.168.1.2');
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'evpn.known-unicast' && e.data.known === true)).toBe(true);
    expect(tl.events.some((e) => e.kind === 'proto.decision' && e.data.kind === 'evpn.mac-learn' && e.data.vtep === '192.168.1.1')).toBe(true);
    // Type 5 is documented as RFC 9136 not RFC 7432
    const typeStep = tl.events.find((e) => e.kind === 'proto.decision' && e.data.kind === 'evpn.route-type');
    expect(typeStep).toBeTruthy();
  });
});

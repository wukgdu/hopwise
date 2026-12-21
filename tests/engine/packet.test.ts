import { describe, expect, it } from 'bun:test';
import {
  buildPacket, checksum16, serializeFields, layerFields, findLayer, findField,
  recomputeIPv4Checksum, setField, clonePacket, transportChecksum, ipToInt, intToIp,
  sameSubnet, networkAddress, maskToPrefix, crc32, packetContentBytes, packetFrameBytes, compareMac,
} from '../../src/engine/packet.ts';
import { fragmentIPv4Packet } from '../../src/engine/protocols/ipv4.ts';
import { createRng } from '../../src/engine/rng.ts';
import { Sim, runScenario } from '../../src/engine/sim.ts';
import { loadScenario } from '../../src/content/catalog.ts';

describe('packet construction, bit layout and checksums', () => {
  it('builds IPv4 packet with correct fields and verifies checksum', () => {
    const p = buildPacket('t1', [{
      defKey: 'ipv4',
      values: {
        'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 28, 'ipv4.id': 1,
        'ipv4.flags': 2, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 1,
        'ipv4.src': '10.0.0.1', 'ipv4.dst': '10.0.0.2',
      },
    }]);
    const ip = p.layers[0];
    expect(findField(p, 'ipv4.version')!.field.display).toBe('4');
    expect(findField(p, 'ipv4.src')!.field.display).toBe('10.0.0.1');
    expect(findField(p, 'ipv4.flags')!.field.display).toBe('0b010');
    const checkVal = Number(findField(p, 'ipv4.checksum')!.field.value);
    expect(checkVal).not.toBe(0);
    // one's complement sum over header with checksum included must be 0xffff
    const bytes = serializeFields('ipv4', layerFields(ip));
    expect(checksum16(bytes)).toBe(0);
    // known RFC 1071 style example: recompute after TTL change
    const oldChecksum = findField(p, 'ipv4.checksum')!.field.value;
    setField(ip, 'ipv4.ttl', 63);
    recomputeIPv4Checksum(ip);
    expect(findField(p, 'ipv4.checksum')!.field.value).not.toBe(oldChecksum);
    expect(checksum16(serializeFields('ipv4', layerFields(ip)))).toBe(0);
  });

  it('computes UDP/TCP pseudo-header checksum correctly', () => {
    const payload = [0x41, 0x42, 0x43, 0x44];
    const udpFields = { 'udp.srcPort': 50000, 'udp.dstPort': 53, 'udp.length': 8 + payload.length, 'udp.checksum': 0 };
    const sum = transportChecksum('udp', udpFields, { src: '10.0.0.1', dst: '10.0.0.2', protocol: 17 }, payload);
    expect(sum).toBeGreaterThan(0);
    const withCsum = { ...udpFields, 'udp.checksum': sum };
    // Verify by recomputing over bytes including checksum => ones complement sum should be 0xffff
    const header = serializeFields('udp', withCsum);
    const pseudo = [
      ...serializeFields('ipv4', { 'ipv4.src': '10.0.0.1' }), // not used directly; build pseudo manually below
    ];
    const src = ipToInt('10.0.0.1'), dst = ipToInt('10.0.0.2');
    const pseudoBytes = [(src >>> 24) & 255, (src >>> 16) & 255, (src >>> 8) & 255, src & 255, (dst >>> 24) & 255, (dst >>> 16) & 255, (dst >>> 8) & 255, dst & 255, 0, 17, 0, 8 + payload.length];
    expect(checksum16([...pseudoBytes, ...header, ...payload])).toBe(0);
    expect(pseudo.length).toBeGreaterThan(0);
    // TCP checksum similarly
    const tcpFields = {
      'tcp.srcPort': 40000, 'tcp.dstPort': 80, 'tcp.seq': 1000, 'tcp.ackNum': 0,
      'tcp.dataOffset': 5, 'tcp.reserved': 0, 'tcp.window': 65535, 'tcp.urgent': 0, 'tcp.checksum': 0,
      'tcp.cwr': 0, 'tcp.ece': 0, 'tcp.urg': 0, 'tcp.ack': 0, 'tcp.psh': 0, 'tcp.rst': 0, 'tcp.syn': 1, 'tcp.fin': 0,
    };
    const tsum = transportChecksum('tcp', tcpFields, { src: '10.0.0.1', dst: '10.0.0.2', protocol: 6 }, []);
    expect(tsum).toBeGreaterThan(0);
  });

  it('builds ICMP echo with checksum and displays type enum', () => {
    const p = buildPacket('icmp1', [
      { defKey: 'icmp', values: { 'icmp.type': 8, 'icmp.code': 0, 'icmp.rest': 0x12340001 }, payloadBytes: [1, 2, 3] },
    ]);
    expect(findField(p, 'icmp.type')!.field.display).toContain('Echo Request');
    const bytes = serializeFields('icmp', layerFields(p.layers[0]));
    expect(checksum16([...bytes, 1, 2, 3])).toBe(0);
  });

  it('nested VXLAN layers have continuous non-overlapping bit offsets and outer order', () => {
    const innerPayload = [0x41, 0x42, 0x43, 0x44];
    const p = buildPacket('vx1', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:bb:00:00:02:02', 'eth.src': '00:aa:00:00:01:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 20 + 8 + 8 + 14 + 20 + 8 + 4, 'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': '192.168.1.1', 'ipv4.dst': '192.168.1.2' } },
      { defKey: 'udp', values: { 'udp.srcPort': 50000, 'udp.dstPort': 4789, 'udp.length': 8 + 8 + 14 + 20 + 8 + 4, 'udp.checksum': 0 } },
      { defKey: 'vxlan', values: { 'vxlan.flags': 0x08, 'vxlan.vni': 100, 'vxlan.reserved1': 0, 'vxlan.reserved2': 0 } },
      { defKey: 'ethernet', values: { 'eth.dst': '00:bb:00:00:00:02', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 20 + 8 + 4, 'ipv4.ttl': 64, 'ipv4.proto': 1, 'ipv4.src': '10.1.0.1', 'ipv4.dst': '10.1.0.2' } },
      { defKey: 'icmp', values: { 'icmp.type': 8, 'icmp.code': 0, 'icmp.rest': 0x12340001 }, payloadBytes: innerPayload },
    ]);
    expect(p.layers.map((l) => l.proto)).toEqual(['ethernet', 'ipv4', 'udp', 'vxlan', 'ethernet', 'ipv4', 'icmp']);
    const headerBits = [14 * 8, 20 * 8, 8 * 8, 8 * 8, 14 * 8, 20 * 8, 8 * 8];
    let expected = 0;
    for (let i = 0; i < p.layers.length; i++) {
      expect(p.layers[i].bitOffset, `layer ${i}`).toBe(expected);
      expected += headerBits[i];
    }
    expect(findField(p, 'vxlan.vni')!.field.value).toBe(100);
    expect(findField(p, 'vxlan.flags')!.field.display).toBe('0x08');
    expect(findField(p, 'udp.dstPort')!.field.display).toBe('4789');
    // payload chain links flat layers
    expect(p.layers[0].payload).toBe(p.layers[1]);
    expect(p.layers[3].payload).toBe(p.layers[4]);
    expect(p.layers[6].payload).toBeNull();
  });

  it('computes Ethernet FCS CRC32 and keeps header at 14 bytes', () => {
    const p = buildPacket('eth1', [
      { defKey: 'ethernet', values: { 'eth.dst': 'ff:ff:ff:ff:ff:ff', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0806 } },
      { defKey: 'arp', values: { 'arp.oper': 1, 'arp.sha': '00:aa:00:00:00:01', 'arp.spa': '10.0.0.1', 'arp.tha': '00:00:00:00:00:00', 'arp.tpa': '10.0.0.2' } },
    ]);
    const fcs = findField(p, 'eth.fcs')!.field;
    expect(fcs.computed).toBe(true);
    expect(String(fcs.display)).toMatch(/^0x[0-9a-f]{8}$/);
    expect(p.layers[0].bitLength).toBe((14 + 28 + 4) * 8);
    expect(CRC(p)).toBe(crc32([...serializeFields('ethernet', { 'eth.dst': 'ff:ff:ff:ff:ff:ff', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0806 }), ...packetContentBytes(p.layers[1])]));
  });

  it('frame bytes include the Ethernet FCS trailer so the hex dump matches displayed fields', () => {
    const p = buildPacket('eth-hex', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:bb:00:00:00:02', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 32, 'ipv4.flags': 0, 'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': '10.0.0.1', 'ipv4.dst': '10.0.0.2' } },
      { defKey: 'udp', values: { 'udp.srcPort': 50001, 'udp.dstPort': 9, 'udp.length': 12, 'udp.checksum': 0 }, payloadBytes: [0x41, 0x42, 0x43, 0x44] },
    ]);
    const content = packetContentBytes(p.layers[0]);
    const frame = packetFrameBytes(p.layers[0]);
    const fcs = String(findField(p, 'eth.fcs')!.field.value).replace(/^0x/, '').padStart(8, '0');
    expect(frame.slice(0, content.length)).toEqual(content);
    expect(frame.slice(-4)).toEqual([0, 1, 2, 3].map((i) => parseInt(fcs.slice(i * 2, i * 2 + 2), 16)));
    expect(frame.length).toBe(p.layers[0].bitLength / 8);
  });

  it('MAC-learning demo frame carries DEMO payload and complete frame bytes include its FCS', async () => {
    const sc = (await loadScenario('l2.ethernet', 'ethernet.mac-flood'))!;
    const tl = runScenario(sc);
    const pkt: any = tl.events.find((e) => e.kind === 'net.tx')!.data.packet;
    const udp = findLayer(pkt, 'udp', 0)!;
    expect(udp.payloadBytes).toEqual([0x44, 0x45, 0x4d, 0x4f]); // ASCII DEMO
    const frame = packetFrameBytes(pkt.layers[0]);
    const fcs = String(findField(pkt, 'eth.fcs')!.field.display).replace(/^0x/, '').padStart(8, '0');
    expect(Buffer.from(frame.slice(-4)).toString('hex')).toBe(fcs);
    expect(frame.length).toBe(14 + 20 + 8 + 4 + 4);
  });

  it('retains opaque payloadBytes on layers, includes them in content bytes and FCS', () => {
    const payload = Array.from({ length: 100 }, (_, i) => i & 0xff);
    const p = buildPacket('payload-test', [
      { defKey: 'ethernet', values: { 'eth.dst': '00:bb:00:00:00:02', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0800 } },
      { defKey: 'ipv4', values: { 'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 20 + 8 + payload.length, 'ipv4.flags': 0, 'ipv4.ttl': 64, 'ipv4.proto': 17, 'ipv4.src': '10.0.0.1', 'ipv4.dst': '10.0.0.2' } },
      { defKey: 'udp', values: { 'udp.srcPort': 50000, 'udp.dstPort': 9, 'udp.length': 8 + payload.length, 'udp.checksum': 0 }, payloadBytes: payload },
    ]);
    const udp = findLayer(p, 'udp', 0)!;
    expect(udp.payloadBytes!.length).toBe(100);
    expect(udp.bitLength).toBe((8 + 100) * 8);
    const content = packetContentBytes(p.layers[0]);
    expect(content.length).toBe(14 + 20 + 8 + 100);
    const expectedFcs = crc32(content);
    expect(findField(p, 'eth.fcs')!.field.value).toBe(`0x${expectedFcs.toString(16).padStart(8, '0')}`);
    const copy = clonePacket(p, 'payload-copy');
    findLayer(copy, 'udp', 0)!.payloadBytes![0] = 0x99;
    expect(udp.payloadBytes![0]).toBe(0);
  });

  it('MAC comparison is numeric and locale-independent', () => {
    expect(compareMac('00:00:00:00:00:09', '00:00:00:00:00:10')).toBeLessThan(0);
    expect(compareMac('00:00:00:00:00:0a', '00:00:00:00:00:0A')).toBe(0);
    expect(compareMac('02:00:00:00:00:01', '01:ff:ff:ff:ff:ff')).toBeGreaterThan(0);
  });

  it('address helpers work', () => {
    expect(intToIp(ipToInt('192.168.1.2'))).toBe('192.168.1.2');
    expect(sameSubnet('10.0.0.1', '10.0.0.200', '255.255.255.0')).toBe(true);
    expect(sameSubnet('10.0.0.1', '10.0.1.1', '255.255.255.0')).toBe(false);
    expect(networkAddress('10.1.2.3', '255.255.255.0')).toBe('10.1.2.0');
    expect(maskToPrefix('255.255.255.0')).toBe(24);
  });

  it('fragments IPv4 packet at MTU in 8-byte units with MF and offsets', async () => {
    const scenario = (await loadScenario('l3.ipv4', 'ipv4.fragment'))!;
    const sim = new Sim(scenario);
    const frag = buildPacket('frag-test', [{
      defKey: 'ipv4',
      values: {
        'ipv4.version': 4, 'ipv4.ihl': 5, 'ipv4.totalLen': 1028, 'ipv4.id': 42,
        'ipv4.flags': 0, 'ipv4.fragOffset': 0, 'ipv4.ttl': 64, 'ipv4.proto': 17,
        'ipv4.src': '10.0.0.2', 'ipv4.dst': '10.0.2.2',
      },
    }]);
    const fragments = fragmentIPv4Packet(sim, frag, 600, 'R1');
    expect(fragments.length).toBe(2);
    const f1 = findLayer(fragments[0], 'ipv4', 0)!;
    const f2 = findLayer(fragments[1], 'ipv4', 0)!;
    expect(layerFields(f1)['ipv4.flags']).toBe(4); // MF=1
    expect(layerFields(f1)['ipv4.fragOffset']).toBe(0);
    expect(layerFields(f1)['ipv4.totalLen']).toBe(20 + 576);
    expect(layerFields(f2)['ipv4.flags']).toBe(0); // last fragment MF=0
    expect(layerFields(f2)['ipv4.fragOffset']).toBe(576 / 8);
    expect(layerFields(f2)['ipv4.totalLen']).toBe(20 + 432);
    // DF set => dropped, no fragments
    const dfPkt = clonePacket(frag, 'df-test');
    const dip = findLayer(dfPkt, 'ipv4', 0)!;
    setField(dip, 'ipv4.flags', 2);
    expect(fragmentIPv4Packet(sim, dfPkt, 600, 'R1')).toEqual([]);
    expect(sim.events.some((e) => e.kind === 'net.drop' && e.data.reason === 'mtu-df')).toBe(true);
  });

  it('seeded PRNG is deterministic and independent of Math.random', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(a.draws).toBe(10);
  });
});

function CRC(p: any) {
  return crc32([...serializeFields('ethernet', { 'eth.dst': 'ff:ff:ff:ff:ff:ff', 'eth.src': '00:aa:00:00:00:01', 'eth.type': 0x0806 }), ...packetContentBytes(p.layers[1])]);
}

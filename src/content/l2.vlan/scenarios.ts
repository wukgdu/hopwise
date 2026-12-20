import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l2.vlan',
    title: L('VLAN（IEEE 802.1Q）', 'VLAN (IEEE 802.1Q)'),
    summary: L('802.1Q 标签结构、access/trunk、native VLAN 与广播域隔离', '802.1Q tag format, access/trunk, native VLAN and broadcast isolation'),
  },
  scenarios: [
    defineScenario({
      id: 'vlan.access-trunk',
      chapter: 'l2.vlan',
      title: L('Access 打标签与 Trunk 透传', 'Access tagging and trunk transport'),
      summary: L('展示 access 端口给无标签帧打上 VLAN 10 标签、跨交换机转发并在出口剥离标签。', 'Show an access port tagging an untagged frame with VLAN 10, trunking it and stripping on egress.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 180, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.10.0.1', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 720, y: 180, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.10.0.2', mask: '255.255.255.0', mtu: 1500 }] },
          {
            id: 'S1', kind: 'switch', label: 'S1', x: 320, y: 180,
            ifaces: [
              { id: 'p1', name: 'p1', mtu: 1500, vlan: { mode: 'access', access: 10 } },
              { id: 'p2', name: 'p2', mtu: 1500, vlan: { mode: 'trunk', allowed: [10, 20], native: 1 } },
            ],
          },
          {
            id: 'S2', kind: 'switch', label: 'S2', x: 520, y: 180,
            ifaces: [
              { id: 'p1', name: 'p1', mtu: 1500, vlan: { mode: 'trunk', allowed: [10, 20], native: 1 } },
              { id: 'p2', name: 'p2', mtu: 1500, vlan: { mode: 'access', access: 10 } },
            ],
          },
        ],
        links: [
          { id: 'L-A', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'S1', iface: 'p1' }, delayMs: 10 },
          { id: 'L-T', a: { node: 'S1', iface: 'p2' }, b: { node: 'S2', iface: 'p1' }, delayMs: 10 },
          { id: 'L-B', a: { node: 'S2', iface: 'p2' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 10 },
        ],
      },
      params: [
        { id: 'vlan.native', label: L('Native VLAN', 'Native VLAN'), kind: 'number', min: 1, max: 4094, step: 1, default: 1, affects: L('Trunk 上不带标签传输的 VLAN；两端不一致会导致 VLAN 泄漏/不通。', 'VLAN carried untagged on trunks; mismatches cause leakage or outages.') },
      ],
      faults: [
        { id: 'fault.native.mismatch', label: L('S2 Native VLAN 改为 20', 'Set S2 native VLAN to 20'), kind: 'param', target: 'vlan.native', value: 20, description: L('模拟两端 native VLAN 不匹配。', 'Simulate native VLAN mismatch between switches.') },
      ],
      script: [
        { at: 'start', action: 'vlan.access-tag', args: { host: 'PC-A', switch: 'S1', vid: 10, dstIp: '10.10.0.2' } },
        { at: 150, action: 'vlan.cross-switch', args: { sw1: 'S1', sw2: 'S2', vid: 10, srcHost: 'PC-A', dstHost: 'PC-B' } },
        { at: 300, action: 'vlan.trunk', args: { switch: 'S1', to: 'S2', vid: 20, allowed: [10, 20], native: 1 } },
        { at: 450, action: 'vlan.trunk', args: { switch: 'S1', to: 'S2', vid: 30, allowed: [10, 20], native: 1 } },
      ],
      steps: [
        {
          id: 'vlan.tag-format', title: L('802.1Q 标签结构', '802.1Q tag structure'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: '802.1Q 标签 4 字节：[[field:vlan.tpid|TPID]]=0x8100、[[field:vlan.pcp|PCP]]（3 位优先级）、[[field:vlan.dei|DEI]]（1 位）和 [[field:vlan.vid|VID]]（12 位，合法 1–4094）。目的/源 MAC 之后插入标签。',
            en: 'The 4-byte 802.1Q tag has [[field:vlan.tpid|TPID]]=0x8100, [[field:vlan.pcp|PCP]] (3-bit priority), [[field:vlan.dei|DEI]] (1 bit) and [[field:vlan.vid|VID]] (12 bits, legal 1–4094). It is inserted after the source MAC.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'link', id: 'L-A' }, { type: 'field', id: 'vlan.vid' }, { type: 'field', id: 'vlan.tpid' }],
          drawer: 'inspector',
          notes: { zh: '出处：IEEE 802.1Q（标签格式）。', en: 'Source: IEEE 802.1Q (tag format).' },
        },
        {
          id: 'vlan.access-ingress', title: L('Access 端口打标签', 'Access port tagging'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: 'PC-A 发出的是无标签帧。S1 的 p1 是 access 端口且属于 VLAN 10，因此交换机在内部打上 VID=10 标签后再查表转发。',
            en: 'PC-A sends an untagged frame. S1 port p1 is an access port in VLAN 10, so the switch adds an internal VID=10 tag before forwarding.',
          },
          focus: [{ type: 'node', id: 'S1' }, { type: 'field', id: 'vlan.vid' }, { type: 'row', table: 'mac', id: 'mac:S1:00:aa:00:00:00:01:10' }],
          drawer: 'tables',
        },
        {
          id: 'vlan.trunk-forward', title: L('Trunk 携带标签透传', 'Trunk transports tagged frame'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: 'S1 到 S2 的 p2 为 trunk 端口，允许 VLAN 10/20。VID 10 在允许列表中且不是 native VLAN，所以帧携带 802.1Q 标签通过 trunk。VID 30 不在允许列表，会被丢弃。',
            en: 'S1 p2 toward S2 is a trunk allowing VLAN 10/20. VID 10 is allowed and not the native VLAN, so the frame crosses the trunk with its 802.1Q tag. VID 30 is not allowed and is dropped.',
          },
          focus: [{ type: 'link', id: 'L-T' }, { type: 'field', id: 'vlan.vid' }, { type: 'node', id: 'S1' }],
          drawer: 'inspector',
        },
        {
          id: 'vlan.native', title: L('Native VLAN 不带标签', 'Native VLAN is untagged'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          body: {
            zh: '当 VID 等于 trunk 的 [[term:vlan.native|native VLAN]] 时，出端口剥离标签；本场景 native VLAN 为 1，而当前帧 VID=10，因此仍带标签。',
            en: 'When VID equals the trunk\'s [[term:vlan.native|native VLAN]], egress strips the tag; here native VLAN is 1 while the frame has VID=10, so it remains tagged.',
          },
          focus: [{ type: 'field', id: 'vlan.vid' }, { type: 'field', id: 'vlan.pcp' }],
          drawer: 'inspector',
        },
        {
          id: 'vlan.strip', title: L('出口剥离标签', 'Egress tag stripping'),
          bind: { eventKind: 'proto.decision', occurrence: 4 },
          body: {
            zh: 'S2 从 trunk 收到 VID=10 的帧，查表后从 access 端口 p2 发往 PC-B；因为 p2 属于 VLAN 10，出站时剥离 802.1Q 标签，主机看到普通以太网帧。',
            en: 'S2 receives the VID=10 frame from the trunk, looks up the destination and sends it out access port p2 toward PC-B; since p2 is VLAN 10, the 802.1Q tag is stripped so the host sees a normal Ethernet frame.',
          },
          focus: [{ type: 'node', id: 'S2' }, { type: 'link', id: 'L-B' }, { type: 'node', id: 'PC-B' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['IEEE 802.1Q'],
    }),
    defineScenario({
      id: 'vlan.isolation',
      chapter: 'l2.vlan',
      title: L('VLAN 广播域隔离', 'VLAN broadcast domain isolation'),
      summary: L('同一交换机上不同 VLAN 的主机不能通过二层广播互通。', 'Hosts in different VLANs on one switch cannot communicate via L2 broadcast.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 120, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.10.0.1', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 100, y: 300, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.10.0.2', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'PC-C', kind: 'host', label: 'PC-C', x: 100, y: 480, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:cc:00:00:00:03', ip: '10.20.0.1', mask: '255.255.255.0', mtu: 1500 }] },
          {
            id: 'S1', kind: 'switch', label: 'S1', x: 440, y: 300,
            ifaces: [
              { id: 'p1', name: 'p1', mtu: 1500, vlan: { mode: 'access', access: 10 } },
              { id: 'p2', name: 'p2', mtu: 1500, vlan: { mode: 'access', access: 10 } },
              { id: 'p3', name: 'p3', mtu: 1500, vlan: { mode: 'access', access: 20 } },
            ],
          },
        ],
        links: [
          { id: 'L-A', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'S1', iface: 'p1' }, delayMs: 10 },
          { id: 'L-B', a: { node: 'PC-B', iface: 'eth0' }, b: { node: 'S1', iface: 'p2' }, delayMs: 10 },
          { id: 'L-C', a: { node: 'PC-C', iface: 'eth0' }, b: { node: 'S1', iface: 'p3' }, delayMs: 10 },
        ],
      },
      params: [],
      faults: [
        { id: 'fault.vlan.p3', label: L('把 PC-C 划入 VLAN 10', 'Move PC-C to VLAN 10'), kind: 'param', target: 'vlan.demo', value: 10, description: L('演示参数变更触发重新仿真（本场景用于验证故障注入入口）。', 'Demonstrate parameter change re-simulation (used to verify fault injection entry).') },
      ],
      script: [
        { at: 'start', action: 'vlan.isolate', args: { switch: 'S1', vid: 10, srcMac: '00:aa:00:00:00:01' } },
      ],
      steps: [
        {
          id: 'vlan.iso-flood', title: L('广播只在 VLAN 10 内泛洪', 'Broadcast floods only inside VLAN 10'),
          bind: { eventKind: 'net.flood', occurrence: 1 },
          body: {
            zh: 'PC-A 在 VLAN 10 内发送广播，S1 只向 VLAN 10 成员端口（p1 入、p2 出）泛洪；VLAN 20 的 p3 被阻断，因此 PC-C 收不到该广播。',
            en: 'PC-A broadcasts inside VLAN 10. S1 floods only to VLAN 10 member ports (p1 ingress, p2 egress); p3 in VLAN 20 is blocked, so PC-C never sees the broadcast.',
          },
          focus: [{ type: 'node', id: 'S1' }, { type: 'link', id: 'L-B' }, { type: 'link', id: 'L-C' }, { type: 'field', id: 'eth.dst' }],
          drawer: 'inspector',
        },
        {
          id: 'vlan.iso-decision', title: L('隔离边界', 'Isolation boundary'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: 'VLAN 是二层隔离边界：不同 VLAN 之间必须经过三层设备（路由器或三层交换机）转发，不能靠二层广播直接互通。',
            en: 'A VLAN is an L2 isolation boundary: different VLANs require an L3 device (router or L3 switch) to communicate; L2 broadcast cannot cross.',
          },
          focus: [{ type: 'node', id: 'PC-C' }, { type: 'field', id: 'vlan.vid' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['IEEE 802.1Q'],
    }),
  ],
};

import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'dc.evpn',
    title: L('EVPN', 'EVPN'),
    summary: L('BGP EVPN 控制平面、路由类型 1–5（类型 5 出自 RFC 9136）、MAC/IP 广告、已知单播与主机迁移（RFC 7432）', 'BGP EVPN control plane, route types 1–5 (type 5 from RFC 9136), MAC/IP advertisement, known unicast and host mobility (RFC 7432)'),
  },
  scenarios: [
    defineScenario({
      id: 'evpn.mac-ip-learning',
      chapter: 'dc.evpn',
      title: L('EVPN MAC/IP 广告与已知单播', 'EVPN MAC/IP advertisement and known unicast'),
      summary: L('VTEP1 通过 BGP EVPN Type 2 路由通告本地 MAC/IP；VTEP3 控制平面学习并安装转发表，直接单播封装而无需泛洪；演示主机迁移更新。', 'VTEP1 advertises local MAC/IP via BGP EVPN Type 2; VTEP3 learns via control plane and installs forwarding, unicasts directly without flooding; demonstrates host migration.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          { id: 'VTEP1', kind: 'vtep', label: 'VTEP1', x: 140, y: 140, ifaces: [{ id: 'vx0', name: 'vx0', mac: '00:aa:00:00:01:01', ip: '192.168.1.1', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'VTEP2', kind: 'vtep', label: 'VTEP2', x: 140, y: 400, ifaces: [{ id: 'vx0', name: 'vx0', mac: '00:aa:00:00:02:02', ip: '192.168.1.2', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'VTEP3', kind: 'vtep', label: 'VTEP3', x: 600, y: 260, ifaces: [{ id: 'vx0', name: 'vx0', mac: '00:aa:00:00:03:03', ip: '192.168.1.3', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'S1', kind: 'switch', label: 'S1', x: 380, y: 260, ifaces: [{ id: 'p1', name: 'p1', mtu: 1500 }, { id: 'p2', name: 'p2', mtu: 1500 }, { id: 'p3', name: 'p3', mtu: 1500 }] },
        ],
        links: [
          { id: 'L1', a: { node: 'VTEP1', iface: 'vx0' }, b: { node: 'S1', iface: 'p1' }, delayMs: 20 },
          { id: 'L2', a: { node: 'VTEP2', iface: 'vx0' }, b: { node: 'S1', iface: 'p2' }, delayMs: 20 },
          { id: 'L3', a: { node: 'VTEP3', iface: 'vx0' }, b: { node: 'S1', iface: 'p3' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'evpn.vni', label: L('VNI', 'VNI'), kind: 'number', min: 1, max: 16777215, step: 1, default: 100, affects: L('EVPN 实例对应的 VXLAN VNI。', 'VXLAN VNI for the EVPN instance.') },
      ],
      faults: [
        { id: 'fault.l3.down', label: L('断开 VTEP3–S1', 'Bring VTEP3–S1 down'), kind: 'link-down', target: 'L3', description: L('远端 VTEP 不可达。', 'Remote VTEP unreachable.') },
        { id: 'fault.l2.down', label: L('断开 VTEP2–S1', 'Bring VTEP2–S1 down'), kind: 'link-down', target: 'L2', description: L('主机迁移目标不可达。', 'Migration target unreachable.') },
      ],
      script: [
        { at: 'start', action: 'evpn.advertise', args: { fromVtep: 'VTEP1', toVtep: 'VTEP3', vni: 100, mac: '00:aa:00:00:00:01', ip: '10.1.0.1', routeType: 2, seq: 1 } },
        { at: 250, action: 'evpn.unicast', args: { fromVtep: 'VTEP3', toVtep: 'VTEP1', vni: 100, innerSrcMac: '00:cc:00:00:00:03', innerDstMac: '00:aa:00:00:00:01', innerSrcIp: '10.1.0.2', innerDstIp: '10.1.0.1' } },
        { at: 500, action: 'evpn.migrate', args: { oldVtep: 'VTEP1', newVtep: 'VTEP2', peerVtep: 'VTEP3', vni: 100, mac: '00:aa:00:00:00:01', ip: '10.1.0.1', seq: 2 } },
      ],
      steps: [
        {
          id: 'evpn.types', title: L('EVPN 路由类型 1–5', 'EVPN route types 1–5'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: 'EVPN 使用 BGP MP_REACH_NLRI（AFI=25 L2VPN，SAFI=70 EVPN，RFC 7432 §5/§7）。路由类型：1 Ethernet A-D、2 MAC/IP Advertisement、3 Inclusive Multicast Ethernet Tag、4 Ethernet Segment 由 RFC 7432 §7 定义；类型 5 IP Prefix 实际由 RFC 9136 §3 定义（需求文档把它列在 RFC 7432 下，属于出处错误，以 RFC 为准修正）。',
            en: 'EVPN uses BGP MP_REACH_NLRI (AFI=25 L2VPN, SAFI=70 EVPN, RFC 7432 §5/§7). Route types 1 Ethernet A-D, 2 MAC/IP Advertisement, 3 Inclusive Multicast Ethernet Tag, 4 Ethernet Segment are defined in RFC 7432 §7; type 5 IP Prefix is actually defined in RFC 9136 §3 (the requirements list it under RFC 7432 — a citation error corrected here per RFC).',
          },
          focus: [{ type: 'node', id: 'VTEP1' }, { type: 'row', table: 'evpn.rib', id: 'evpn.rib:VTEP1:2:00:aa:00:00:00:01/10.1.0.1:100' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 7432 §7 仅定义类型 1–4；RFC 9136 §3 定义类型 5（IP Prefix）。', en: 'Sources: RFC 7432 §7 defines types 1–4 only; RFC 9136 §3 defines type 5 (IP Prefix).' },
        },
        {
          id: 'evpn.advertise', title: L('Type 2 MAC/IP Advertisement', 'Type 2 MAC/IP Advertisement'),
          bind: { eventKind: 'table.insert', occurrence: 2 },
          body: {
            zh: 'VTEP1 为本地主机 00:aa:00:00:00:01 / 10.1.0.1 产生 Type 2 路由并通过 BGP EVPN UPDATE 发给 VTEP3（[[term:evpn.mac-ip|MAC/IP Advertisement]]）。',
            en: 'VTEP1 originates a Type 2 route for local host 00:aa:00:00:00:01 / 10.1.0.1 and sends it via BGP EVPN UPDATE to VTEP3 ([[term:evpn.mac-ip|MAC/IP Advertisement]]).',
          },
          focus: [{ type: 'node', id: 'VTEP3' }, { type: 'row', table: 'evpn.rib', id: 'evpn.rib:VTEP3:2:00:aa:00:00:00:01/10.1.0.1:100' }],
          drawer: 'tables',
        },
        {
          id: 'evpn.learn', title: L('控制平面学习替代泛洪', 'Control-plane learning replaces flooding'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: 'VTEP3 收到 Type 2 路由后直接安装转发表项“00:aa:00:00:00:01 → 远端 VTEP1”（[[term:evpn.control-plane|EVPN 控制平面]]学习），无需像数据平面泛洪学习那样先发广播帧再反向学习。',
            en: 'On receiving the Type 2 route VTEP3 directly installs "00:aa:00:00:00:01 → remote VTEP1" ([[term:evpn.control-plane|EVPN control-plane]] learning), without the data-plane flood-then-learn cycle.',
          },
          focus: [{ type: 'row', table: 'vxlan.vtep', id: 'vxlan.vtep:VTEP3:00:aa:00:00:00:01:100' }, { type: 'node', id: 'VTEP3' }],
          drawer: 'tables',
        },
        {
          id: 'evpn.unicast', title: L('已知单播：直接 VXLAN 封装', 'Known unicast: direct VXLAN encapsulation'),
          bind: { eventKind: 'proto.decision', occurrence: 4 },
          body: {
            zh: 'VTEP3 要发往 00:aa:00:00:00:01 时，VTEP 表命中远端 VTEP1，直接单播 VXLAN 封装（外层目的 IP 192.168.1.1），不产生 [[term:vxlan.overlay|overlay]] 泛洪。',
            en: 'When VTEP3 sends to 00:aa:00:00:00:01, its VTEP table hits remote VTEP1 and it directly unicast-encapsulates VXLAN (outer destination IP 192.168.1.1) with no [[term:vxlan.overlay|overlay]] flooding.',
          },
          focus: [{ type: 'node', id: 'VTEP3' }, { type: 'field', id: 'vxlan.vni' }, { type: 'field', id: 'udp.dstPort' }],
          drawer: 'inspector',
        },
        {
          id: 'evpn.migrate', title: L('主机迁移与序列号', 'Host mobility and sequence number'),
          bind: { eventKind: 'proto.decision', occurrence: 12 },
          body: {
            zh: '主机迁移到 VTEP2：VTEP1 撤销旧路由，VTEP2 以更大的 MAC Mobility 序列号 2 重新通告 Type 2（RFC 7432 §7.7 MAC Mobility Extended Community）。VTEP3 比较序列号更大后把转发表更新为指向 VTEP2。',
            en: 'The host moves to VTEP2: VTEP1 withdraws its old route and VTEP2 re-advertises Type 2 with a higher MAC Mobility sequence number 2 (RFC 7432 §7.7 MAC Mobility Extended Community). VTEP3 sees the higher sequence and updates forwarding to VTEP2.',
          },
          focus: [{ type: 'row', table: 'evpn.rib', id: 'evpn.rib:VTEP3:2:00:aa:00:00:00:01/10.1.0.1:100' }, { type: 'node', id: 'VTEP2' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 7432 §7.2（MAC/IP Advertisement）、§7.7（MAC Mobility）；类型 5 见 RFC 9136 §3；VPN 基础参考 RFC 4364。', en: 'Sources: RFC 7432 §7.2 (MAC/IP Advertisement), §7.7 (MAC Mobility); type 5 in RFC 9136 §3; VPN foundations in RFC 4364.' },
        },
      ],
      rfcRefs: ['RFC 7432 §5', 'RFC 7432 §7', 'RFC 7432 §7.2', 'RFC 7432 §7.7', 'RFC 9136 §3', 'RFC 4364'],
    }),
  ],
};

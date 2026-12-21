import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'dc.vxlan',
    title: L('VXLAN', 'VXLAN'),
    summary: L('8 字节 VXLAN 头部、UDP 4789、50 字节封装开销、数据平面学习、头端复制/组播泛洪与 MTU（RFC 7348）', '8-byte VXLAN header, UDP 4789, 50-byte overhead, data-plane learning, head-end replication/multicast flooding and MTU (RFC 7348)'),
  },
  scenarios: [
    defineScenario({
      id: 'vxlan.encap-learning',
      chapter: 'dc.vxlan',
      title: L('VXLAN 封装、泛洪学习与 MTU', 'VXLAN encapsulation, flood learning and MTU'),
      summary: L('VTEP1 将内层以太网帧封装进外层 Eth/IPv4/UDP(4789)/VXLAN 发往 VTEP2；展示已知单播、未知单播/广播头端复制与 MTU 超限丢包。', 'VTEP1 encapsulates an inner Ethernet frame in outer Eth/IPv4/UDP(4789)/VXLAN to VTEP2; shows known unicast, unknown/broadcast head-end replication and MTU drop.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'VTEP1', kind: 'vtep', label: 'VTEP1', x: 140, y: 220, ifaces: [{ id: 'vx0', name: 'vx0', mac: '00:aa:00:00:01:01', ip: '192.168.1.1', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'VTEP2', kind: 'vtep', label: 'VTEP2', x: 580, y: 220, ifaces: [{ id: 'vx0', name: 'vx0', mac: '00:bb:00:00:02:02', ip: '192.168.1.2', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [{ id: 'L12', a: { node: 'VTEP1', iface: 'vx0' }, b: { node: 'VTEP2', iface: 'vx0' }, delayMs: 20, mtu: 1500 }],
      },
      params: [
        { id: 'vxlan.vni', label: L('VNI', 'VNI'), kind: 'number', min: 1, max: 16777215, step: 1, default: 100, affects: L('24 位 VXLAN Network Identifier。', '24-bit VXLAN Network Identifier.') },
        { id: 'vxlan.pathMtu', label: L('路径 MTU（字节）', 'Path MTU (bytes)'), kind: 'number', min: 576, max: 9000, step: 1, default: 1500, affects: L('underlay 路径 MTU，用于判断封装后是否超限。', 'Underlay path MTU used to check post-encapsulation size.') },
      ],
      faults: [
        { id: 'fault.mtu1200', label: L('Underlay MTU 改为 1200', 'Set underlay MTU to 1200'), kind: 'mtu', target: 'L12', value: 1200, description: L('观察 VXLAN MTU 超限。', 'Observe VXLAN MTU exceed.') },
        { id: 'fault.link.down', label: L('断开 VTEP1–VTEP2', 'Bring VTEP1–VTEP2 down'), kind: 'link-down', target: 'L12', description: L('Underlay 故障。', 'Underlay failure.') },
      ],
      script: [
        { at: 'start', action: 'vxlan.unicast', args: { fromVtep: 'VTEP1', toVtep: 'VTEP2', vni: 100, innerSrcMac: '00:aa:00:00:00:01', innerDstMac: '00:bb:00:00:00:02', innerSrcIp: '10.1.0.1', innerDstIp: '10.1.0.2' } },
        { at: 400, action: 'vxlan.flood', args: { fromVtep: 'VTEP1', targets: ['VTEP2'], vni: 100, broadcast: true, innerSrcMac: '00:aa:00:00:00:01' } },
        { at: 700, action: 'vxlan.mtu', args: { fromVtep: 'VTEP1', toVtep: 'VTEP2', vni: 100, innerBytes: 1500, mtu: 1500 } },
      ],
      steps: [
        {
          id: 'vxlan.overhead', title: L('封装顺序与 50 字节开销', 'Encapsulation order and 50-byte overhead'),
          bind: { eventKind: 'app.send', occurrence: 3 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '封装顺序（由外到内）：外层 Ethernet → 外层 IPv4 → UDP（目的 4789）→ VXLAN → 内层 Ethernet → 内层 IP。固定开销 = 外层 Eth 14 + 外层 IPv4 20 + UDP 8 + VXLAN 8 = 50 字节（不含外层 FCS）。',
            en: 'Encapsulation order (outer to inner): outer Ethernet → outer IPv4 → UDP (dst 4789) → VXLAN → inner Ethernet → inner IP. Fixed overhead = outer Eth 14 + outer IPv4 20 + UDP 8 + VXLAN 8 = 50 bytes (excluding outer FCS).',
          },
          focus: [{ type: 'layer', proto: 'vxlan' }, { type: 'node', id: 'VTEP1' }, { type: 'link', id: 'L12' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 7348 §5 给出四层头部顺序与各头部长度；50 字节为 14+20+8+8 的推导值。', en: 'Source: RFC 7348 §5 gives the four-header order and header lengths; 50 bytes is the derived sum 14+20+8+8.' },
        },
        {
          id: 'vxlan.header', title: L('VXLAN 8 字节头部', '8-byte VXLAN header'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'VXLAN 头部 8 字节：[[field:vxlan.flags]] 的 I 标志为 bit3（0x08）且有效 VNI 时必须为 1；[[field:vxlan.reserved1]] 24 位保留；[[field:vxlan.vni]] 24 位；[[field:vxlan.reserved2]] 8 位保留。外层 UDP 目的端口默认 [[field:udp.dstPort]]=4789（RFC 7348 §5 指出早期实现可能用其他端口，应可配置）。',
            en: 'VXLAN header is 8 bytes: [[field:vxlan.flags|Flags]] I bit is bit 3 (0x08) and MUST be 1 for a valid VNI; [[field:vxlan.reserved1|Reserved]] 24 bits; [[field:vxlan.vni|VNI]] 24 bits; [[field:vxlan.reserved2|Reserved]] 8 bits. Outer UDP destination port defaults to [[field:udp.dstPort|4789]] (RFC 7348 §5 notes early implementations used other ports and it SHOULD be configurable).',
          },
          focus: [{ type: 'field', id: 'vxlan.flags' }, { type: 'field', id: 'vxlan.vni' }, { type: 'field', id: 'udp.dstPort' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 7348 §5（VXLAN Frame Format，Flags/VNI/Reserved 位宽与 I 标志；UDP 目的端口 4789）。', en: 'Source: RFC 7348 §5 (VXLAN Frame Format: Flags/VNI/Reserved widths and I flag; UDP destination port 4789).' },
        },
        {
          id: 'vxlan.decap', title: L('解封装并检查 I 标志', 'Decapsulate and check I flag'),
          bind: { eventKind: 'app.recv', occurrence: 4 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'VTEP2 去掉外层 Eth/IP/UDP/VXLAN，得到原始内层以太网帧并交付本地 VNI 域。[[field:vxlan.flags]] 的 I 位必须为 1，否则丢弃。',
            en: 'VTEP2 strips outer Eth/IP/UDP/VXLAN, recovering the original inner Ethernet frame for the local VNI domain. The I bit in [[field:vxlan.flags|Flags]] must be 1 or the packet is dropped.',
          },
          focus: [{ type: 'field', id: 'vxlan.flags' }, { type: 'node', id: 'VTEP2' }],
          drawer: 'inspector',
        },
        {
          id: 'vxlan.link-down', title: L('Underlay 断开：封装与解封装无法完成', 'Underlay down: encapsulation/decapsulation cannot complete'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.down', active: true },
          body: {
            zh: 'VTEP1–VTEP2 的 underlay 链路 L12 在初始即断开，ARP 解析请求直接被丢弃（link-down）；外层 Eth/IP/UDP/VXLAN 帧无法送达对端 VTEP2，因此没有真正的封装报文、解封装与数据平面学习，但本地泛洪与 MTU 检查仍会给出相应决策。',
            en: 'The VTEP1–VTEP2 underlay link L12 is down from the start, so ARP resolution requests are dropped immediately (link-down); outer Eth/IP/UDP/VXLAN frames cannot reach VTEP2, so there is no real encapsulated packet, decapsulation or data-plane learning, though local flooding and MTU checks still produce their decisions.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'node', id: 'VTEP1' }],
          drawer: 'inspector',
        },
        {
          id: 'vxlan.learn', title: L('数据平面学习', 'Data-plane learning'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '远端 VTEP2 收到封装帧后检查 VNI，并学习“内层源 MAC → 外层源 VTEP IP”（[[term:vxlan.vtep|VTEP]] 表），同时源 VTEP1 在本地 MAC 表记录内层源 MAC。下一次通信若目的 MAC 已知即可单播封装，否则需要泛洪。',
            en: 'On receiving the encapsulated frame, VTEP2 validates the VNI and learns "inner source MAC → outer source VTEP IP" in its [[term:vxlan.vtep|VTEP]] table; VTEP1 records the inner source MAC locally. Later traffic to a known MAC can be unicast-encapsulated; otherwise flooding is needed.',
          },
          focus: [{ type: 'node', id: 'VTEP2' }, { type: 'row', table: 'vxlan.vtep', id: 'vxlan.vtep:VTEP2:00:aa:00:00:00:01:100' }, { type: 'row', table: 'mac', id: 'mac:VTEP1:00:aa:00:00:00:01:100' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 7348 §4.1（远端 VTEP 学习内层源 MAC 到源 VTEP 的映射）。', en: 'Source: RFC 7348 §4.1 (remote VTEP learns inner source MAC to source VTEP mapping).' },
        },
        {
          id: 'vxlan.flood', title: L('未知单播/广播：头端复制', 'Unknown unicast/broadcast: head-end replication'),
          bind: { eventKind: 'net.flood', occurrence: 1 },
          body: {
            zh: '目的 MAC 未知或为广播时，入口 VTEP 不能直接查表单播。RFC 7348 §4.2 支持两种泛洪方式：把广播映射到 underlay 组播组，或头端复制到所有远端 VTEP（逐个单播封装副本）。本演示使用头端复制。',
            en: 'When the destination MAC is unknown or broadcast, the ingress VTEP cannot unicast directly. RFC 7348 §4.2 supports mapping broadcast to an underlay multicast group, or head-end replication to every remote VTEP (one unicast-encapsulated copy each). This demo uses head-end replication.',
          },
          focus: [{ type: 'node', id: 'VTEP1' }, { type: 'field', id: 'vxlan.vni' }],
          drawer: 'tables',
        },
        {
          id: 'vxlan.mtu', title: L('MTU 超限：VTEP 不分片', 'MTU exceeded: VTEP does not fragment'),
          bind: { eventKind: 'proto.decision', at: 700 },
          body: {
            zh: '内层帧 1500B + 封装开销 50B = 1550B > 路径 MTU 1500B。RFC 7348 §4.3 要求 VTEP 不得分片 VXLAN 包：该帧被丢弃；中间路由器可能分片，目的 VTEP 可静默丢弃分片（也可用路径 MTU 发现避免）。',
            en: 'Inner frame 1500 B + overhead 50 B = 1550 B exceeds path MTU 1500 B. RFC 7348 §4.3 requires VTEPs MUST NOT fragment VXLAN packets: the frame is dropped; intermediate routers may fragment, and the destination VTEP MAY silently discard fragments (PMTUD avoids this).',
          },
          focus: [{ type: 'node', id: 'VTEP1' }, { type: 'field', id: 'vxlan.vni' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 7348 §4.3（VTEPs MUST NOT fragment VXLAN packets；中间路由器可分片；目的 VTEP 可静默丢弃分片）。', en: 'Source: RFC 7348 §4.3 (VTEPs MUST NOT fragment VXLAN packets; intermediate routers may fragment; destination VTEP MAY silently discard fragments).' },
        },
      ],
      rfcRefs: ['RFC 7348 §4.1', 'RFC 7348 §4.2', 'RFC 7348 §4.3', 'RFC 7348 §5'],
    }),
  ],
};

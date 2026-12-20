import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const r = (id: string, x: number, y: number, rid: string, ifaces: any[]) => ({
  id, kind: 'router' as const, label: id, x, y, routerId: rid, ifaces,
});

export const chapter: ChapterModule = {
  meta: {
    id: 'rt.ospfv3',
    title: L('OSPFv3', 'OSPFv3'),
    summary: L('OSPF for IPv6：16 字节首部、IPv6 链路本地地址、16 位 LS Type 与 LSA 泛洪（RFC 5340）', 'OSPF for IPv6: 16-byte header, IPv6 link-local addresses, 16-bit LS Types and LSA flooding (RFC 5340)'),
  },
  scenarios: [
    defineScenario({
      id: 'ospf.v3-neighbor',
      chapter: 'rt.ospfv3',
      title: L('OSPFv3 邻居建立', 'OSPFv3 neighbor establishment'),
      summary: L('OSPFv3 直接运行在 IPv6 之上（Next Header 89）、使用链路本地地址与 16 字节首部、16 位 LS Type；展示邻居从 Down 到 Full。', 'OSPFv3 runs directly over IPv6 (Next Header 89), uses link-local addresses, a 16-byte header and 16-bit LS Types; shows neighbors from Down to Full.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 200, 200, '1.1.1.1', [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: 'fe80::1', mtu: 1500, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } }]),
          r('R2', 560, 200, '2.2.2.2', [{ id: 'eth0', name: 'eth0', mac: '00:22:00:00:00:01', ip: 'fe80::2', mtu: 1500, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } }]),
        ],
        links: [{ id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 }],
      },
      params: [
        { id: 'ospf.helloSeconds', label: L('Hello 间隔（秒）', 'Hello interval (s)'), kind: 'number', min: 1, max: 60, step: 1, default: 10, affects: L('Hello 发送间隔（秒）；OSPFv3 沿用 OSPFv2 的区间语义。', 'Hello interval in seconds; OSPFv3 keeps the OSPFv2 interval semantics.') },
        { id: 'ospf.deadSeconds', label: L('Dead 间隔（秒）', 'Dead interval (s)'), kind: 'number', min: 4, max: 240, step: 1, default: 40, affects: L('邻居失效间隔（秒）；常见厂商默认 40 秒。', 'Router dead interval in seconds; common vendor default 40 s.') },
      ],
      faults: [
        { id: 'fault.link.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('OSPFv3 邻居无法建立。', 'OSPFv3 neighbor cannot form.') },
      ],
      script: [{ at: 'start', action: 'ospf.v3-neighbor', args: {} }],
      steps: [
        {
          id: 'v3.header', title: L('OSPFv3 公共首部 16 字节', '16-byte OSPFv3 common header'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'OSPFv3 直接封装在 IPv6 中（[[field:ipv6.nextHeader]]=89），首部只有 16 字节：[[field:ospfv3.version]]=3、[[field:ospfv3.type]]、[[field:ospfv3.packetLen]]、[[field:ospfv3.routerId]]、[[field:ospfv3.areaId]]、[[field:ospfv3.checksum]]、[[field:ospfv3.instanceId]]（同一链路多实例）和 [[field:ospfv3.reserved]]。相比 OSPFv2 的 24 字节首部，去掉了 AuType/Authentication，校验和改为 IPv6 上层校验和（含 IPv6 伪首部，Next Header=89）。',
            en: 'OSPFv3 is encapsulated directly in IPv6 ([[field:ipv6.nextHeader|Next Header]]=89) with a 16-byte header: [[field:ospfv3.version|Version]]=3, [[field:ospfv3.type|Type]], [[field:ospfv3.packetLen|Packet Length]], [[field:ospfv3.routerId|Router ID]], [[field:ospfv3.areaId|Area ID]], [[field:ospfv3.checksum|Checksum]], [[field:ospfv3.instanceId|Instance ID]] (multiple instances per link) and [[field:ospfv3.reserved|Reserved]]. Compared with the 24-byte OSPFv2 header, AuType/Authentication are gone and the checksum is the IPv6 upper-layer checksum with IPv6 pseudo-header (Next Header=89).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'layer', proto: 'ospfv3' }, { type: 'field', id: 'ospfv3.version' }, { type: 'field', id: 'ospfv3.instanceId' }, { type: 'field', id: 'ospfv3.checksum' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 5340 §A.3.1（The OSPF Packet Header）；IPv6 封装见 §A.1；报文类型 1–5 见 §A.3.1。', en: 'Sources: RFC 5340 §A.3.1 (The OSPF Packet Header); IPv6 encapsulation in §A.1; packet types 1–5 in §A.3.1.' },
        },
        {
          id: 'v3.hello', title: L('OSPFv3 Hello：链路本地地址与选项', 'OSPFv3 Hello: link-local addresses and Options'),
          bind: { eventKind: 'app.recv', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'OSPFv3 Hello 发往 AllSPFRouters 组播 ff02::5（Hop Limit 1），不含 IPv4 地址信息；固定字段包含 [[field:ospfv3.hello.interfaceId]]、[[field:ospfv3.hello.priority]]、24 位 [[field:ospfv3.hello.options]]（从 OSPFv2 LSA 首部移入）、[[field:ospfv3.hello.helloInterval]]、[[field:ospfv3.hello.deadInterval]]、DR/BDR Router ID 与邻居列表。路由器使用 IPv6 链路本地地址 fe80::/10 作为源地址。',
            en: 'OSPFv3 Hello is sent to AllSPFRouters multicast ff02::5 (Hop Limit 1) and carries no IPv4 address information; fixed fields include [[field:ospfv3.hello.interfaceId|Interface ID]], [[field:ospfv3.hello.priority|Rtr Priority]], the 24-bit [[field:ospfv3.hello.options|Options]] (moved from the OSPFv2 LSA header), [[field:ospfv3.hello.helloInterval|HelloInterval]], [[field:ospfv3.hello.deadInterval|RouterDeadInterval]], DR/BDR Router IDs and the neighbor list. Routers use IPv6 link-local fe80::/10 addresses as source.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'field', id: 'ospfv3.hello.interfaceId' }, { type: 'field', id: 'ospfv3.hello.options' }, { type: 'field', id: 'ospfv3.hello.dr' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 5340 §A.3.2（Hello Packet）、A.1（ff02::5 AllSPFRouters / ff02::6 AllDRouters）、A.2（24 位 Options）。', en: 'Sources: RFC 5340 §A.3.2 (Hello Packet), A.1 (ff02::5 AllSPFRouters / ff02::6 AllDRouters), A.2 (24-bit Options).' },
        },
        {
          id: 'v3.fsm', title: L('邻居状态机：Init → ExStart → Full', 'Neighbor FSM: Init → ExStart → Full'),
          bind: { eventKind: 'proto.state', occurrence: 11 },
          body: {
            zh: 'OSPFv3 邻居状态与 OSPFv2 同名：Down、Init、2-Way、ExStart、Exchange、Loading、Full。Hello 列表看到自身 Router ID 进入 2-Way；ExStart 协商主从（Router ID 大者为 Master）；交换 DBD 后通过 LSR/LSU 加载缺失 LSA，最终 Full。',
            en: 'OSPFv3 neighbor states share their names with OSPFv2: Down, Init, 2-Way, ExStart, Exchange, Loading, Full. Seeing its own Router ID in Hello enters 2-Way; ExStart negotiates master/slave (higher Router ID is master); DBD exchange followed by LSR/LSU loading missing LSAs reaches Full.',
          },
          focus: [{ type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R1:2.2.2.2' }, { type: 'state', machine: 'ospf.neighbor:R1:2.2.2.2', state: 'Full' }],
          drawer: 'fsm',
          notes: { zh: '出处：RFC 5340 §4.2.2（接收协议报文）引用 OSPFv2 邻居状态机（RFC 2328 §10.1/§10.3）；主从协商见 RFC 5340 §A.3.3。', en: 'Sources: RFC 5340 §4.2.2 (receiving packets) refers to the OSPFv2 neighbor FSM (RFC 2328 §10.1/§10.3); master/slave negotiation in RFC 5340 §A.3.3.' },
        },
        {
          id: 'v3.lsa', title: L('OSPFv3 16 位 LS Type 与 LSA 类型', 'OSPFv3 16-bit LS Type and LSA types'),
          bind: { eventKind: 'explain.marker', occurrence: 2 },
          body: {
            zh: 'OSPFv3 的 LSA 首部仍为 20 字节，但 LS type 从 8 位扩展为 16 位，高 3 位编码 U（未知类型处理）与 S2/S1（泛洪范围：link-local/area/AS），其余为功能码：0x2001 Router-LSA、0x2002 Network-LSA、0x2003 Inter-Area-Prefix-LSA、0x2004 Inter-Area-Router-LSA、0x4005 AS-External-LSA、0x2007 NSSA-LSA、0x0008 Link-LSA（仅本地链路泛洪）、0x2009 Intra-Area-Prefix-LSA。Options 字段不再位于 LSA 首部，而移入 LSA 主体；IPv6 地址前缀携带在 Intra-Area-Prefix-LSA 等主体中。',
            en: 'OSPFv3 LSA headers remain 20 bytes, but LS type expands from 8 to 16 bits: top bits encode U (unknown-type handling) and S2/S1 (flooding scope: link-local/area/AS); the remaining function codes are 0x2001 Router-LSA, 0x2002 Network-LSA, 0x2003 Inter-Area-Prefix-LSA, 0x2004 Inter-Area-Router-LSA, 0x4005 AS-External-LSA, 0x2007 NSSA-LSA, 0x0008 Link-LSA (link-local flooding only), 0x2009 Intra-Area-Prefix-LSA. Options moved out of the LSA header into LSA bodies, and IPv6 prefixes are carried in bodies such as Intra-Area-Prefix-LSAs.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:0x2001:1.1.1.1' }, { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:0x0008:1' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 5340 §2.3（泛洪范围）、§2.7/§2.8（首部/LSA 格式变化）、§4.4.1（20 字节 LSA 首部）、§4.4.3.2（0x2001）、§4.4.3.3（0x2002）、§4.4.3.4（0x2003）、§4.4.3.5（0x2004）、§4.4.3.6（0x4005）、§4.4.3.7（0x2007）、§4.4.3.8（0x0008）、§4.4.3.9（0x2009）、Appendix A.4.2.1（LS Type 编码）。', en: 'Sources: RFC 5340 §2.3 (flooding scope), §2.7/§2.8 (header/LSA format changes), §4.4.1 (20-byte LSA header), §4.4.3.2 (0x2001), §4.4.3.3 (0x2002), §4.4.3.4 (0x2003), §4.4.3.5 (0x2004), §4.4.3.6 (0x4005), §4.4.3.7 (0x2007), §4.4.3.8 (0x0008), §4.4.3.9 (0x2009), Appendix A.4.2.1 (LS Type coding).' },
        },
      ],
      rfcRefs: ['RFC 5340 §A.1', 'RFC 5340 §A.3.1', 'RFC 5340 §A.3.2', 'RFC 5340 §4.2.2', 'RFC 5340 §4.4.1', 'RFC 5340 §A.4.2.1'],
    }),
    defineScenario({
      id: 'ospf.v3-dr',
      chapter: 'rt.ospfv3',
      title: L('OSPFv3 DR/BDR 选举（非抢占）', 'OSPFv3 DR/BDR election (non-preemptive)'),
      summary: L('广播链路上的 DR/BDR 选举：优先级高者胜，平局比较 Router ID（OSPFv3 用 Router ID 而非接口 IP 标识 DR/BDR）；已有 DR 不被更高优先级抢占。', 'DR/BDR election on a broadcast link: highest priority wins, ties by highest Router ID (OSPFv3 identifies DR/BDR by Router ID, not interface IP); an existing DR is not preempted by a higher priority.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 380, 100, '1.1.1.1', [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: 'fe80::1', ipv6Prefix: '2001:db8:123::/64', mtu: 1500, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } }]),
          r('R2', 620, 340, '2.2.2.2', [{ id: 'eth0', name: 'eth0', mac: '00:22:00:00:00:01', ip: 'fe80::2', ipv6Prefix: '2001:db8:123::/64', mtu: 1500, ospf: { area: '0.0.0.0', priority: 100, hello: 10, dead: 40 } }]),
          r('R3', 180, 340, '3.3.3.3', [{ id: 'eth0', name: 'eth0', mac: '00:33:00:00:00:01', ip: 'fe80::3', ipv6Prefix: '2001:db8:123::/64', mtu: 1500, ospf: { area: '0.0.0.0', priority: 50, hello: 10, dead: 40 } }]),
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L13', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth0' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 10 },
        ],
      },
      params: [
        { id: 'ospf.priority', label: L('默认接口优先级', 'Default interface priority'), kind: 'number', min: 0, max: 255, step: 1, default: 1, affects: L('优先级 0 表示不参与 OSPFv3 DR/BDR 选举。', 'Priority 0 means ineligible for OSPFv3 DR/BDR election.') },
      ],
      faults: [
        { id: 'fault.l23.down', label: L('断开 R2–R3', 'Bring R2–R3 down'), kind: 'link-down', target: 'L23', description: L('观察邻接断开。', 'Observe adjacency loss.') },
      ],
      script: [
        { at: 'start', action: 'ospf.v3-neighbor', args: {} },
        { at: 320, action: 'ospf.v3-dr', args: { routers: ['R1', 'R2', 'R3'], force: true } },
        { at: 500, action: 'ospf.v3-set-priority', args: { node: 'R1', iface: 'eth0', priority: 200, routers: ['R1', 'R2', 'R3'] } },
      ],
      steps: [
        {
          id: 'v3dr.rules', title: L('选举规则：优先级 → Router ID', 'Rules: priority → Router ID'),
          bind: { eventKind: 'proto.decision', occurrence: 4 },
          body: {
            zh: '广播链路上 DR/BDR 由 Hello 协商选举：接口优先级高者胜，优先级相同比较 Router ID 大者；优先级 0 不参选。OSPFv3 的 Hello 中用 Router ID 表示 DR/BDR（不再是接口 IP 地址），因此 R2（优先级 100）为 DR、R3（50）为 BDR、R1（1）不参选。',
            en: 'On a broadcast link DR/BDR is elected via Hello: highest interface priority wins, ties broken by highest Router ID; priority 0 is ineligible. OSPFv3 identifies DR/BDR in Hello by Router ID (not interface IP), so R2 (priority 100) is DR, R3 (50) is BDR and R1 (1) is not elected.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'node', id: 'R3' }, { type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R1:2.2.2.2' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 5340 §4.2.2（接收协议报文）、§4.2.2.1（Hello 中 DR/BDR 以 Router ID 表示）；选举算法沿用 RFC 2328 §9.4。', en: 'Sources: RFC 5340 §4.2.2 (receiving packets), §4.2.2.1 (DR/BDR identified by Router ID in Hello); election algorithm per RFC 2328 §9.4.' },
        },
        {
          id: 'v3dr.nonpreempt', title: L('非抢占：更高优先级不替换 DR', 'Non-preemptive: higher priority does not replace DR'),
          bind: { eventKind: 'proto.decision', occurrence: 5 },
          body: {
            zh: '随后把 R1 的优先级提高到 200（高于 R2 的 100）。由于广播链路上已存在可达的 DR，选举保持非抢占：R2 继续作为 DR，R3 保持 BDR，避免邻接关系震荡。',
            en: 'R1\'s priority is then raised to 200 (above R2\'s 100). Since an eligible DR already exists on the broadcast link, election stays non-preemptive: R2 remains DR and R3 remains BDR, avoiding adjacency churn.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'node', id: 'R2' }, { type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R2:3.3.3.3' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 5340 §4.2.2', 'RFC 5340 §4.2.2.1', 'RFC 5340 §A.3.2', 'RFC 2328 §9.4'],
    }),
    defineScenario({
      id: 'ospf.v3-flood-spf',
      chapter: 'rt.ospfv3',
      title: L('OSPFv3 LSA 泛洪与 IPv6 SPF 路由', 'OSPFv3 LSA flooding and IPv6 SPF routing'),
      summary: L('Router-LSA 0x2001、Link-LSA 0x0008（仅本地链路泛洪）与 Intra-Area-Prefix-LSA 0x2009 泛洪同步 LSDB；运行 SPF 计算 IPv6 前缀路由并写入路由表。', 'Router-LSA 0x2001, Link-LSA 0x0008 (link-local flooding only) and Intra-Area-Prefix-LSA 0x2009 flood to synchronize LSDBs; SPF computes IPv6 prefix routes and installs them in the routing table.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 160, 200, '1.1.1.1', [
            { id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: 'fe80::1', ipv6Prefix: '2001:db8:12::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
            { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: 'fe80::11', ipv6Prefix: '2001:db8:1::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
          ]),
          r('R2', 420, 200, '2.2.2.2', [
            { id: 'eth0', name: 'eth0', mac: '00:22:00:00:00:01', ip: 'fe80::2', ipv6Prefix: '2001:db8:12::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
            { id: 'eth1', name: 'eth1', mac: '00:22:00:00:00:02', ip: 'fe80::12', ipv6Prefix: '2001:db8:23::/64', mtu: 1500, cost: 20, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
          ]),
          r('R3', 680, 200, '3.3.3.3', [
            { id: 'eth0', name: 'eth0', mac: '00:33:00:00:00:01', ip: 'fe80::3', ipv6Prefix: '2001:db8:23::/64', mtu: 1500, cost: 20, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
            { id: 'eth1', name: 'eth1', mac: '00:33:00:00:00:02', ip: 'fe80::13', ipv6Prefix: '2001:db8:3::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
          ]),
          { id: 'H1', kind: 'host', label: 'H1', x: 160, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '2001:db8:1::10', mask: '', mtu: 1500 }] },
          { id: 'H2', kind: 'host', label: 'H2', x: 680, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '2001:db8:3::10', mask: '', mtu: 1500 }] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 20 },
          { id: 'L-H1', a: { node: 'R1', iface: 'eth1' }, b: { node: 'H1', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L-H2', a: { node: 'R3', iface: 'eth1' }, b: { node: 'H2', iface: 'eth0' }, delayMs: 20, cost: 10 },
        ],
      },
      params: [
        { id: 'ospf.defaultCost', label: L('默认接口 cost', 'Default interface cost'), kind: 'number', min: 1, max: 65535, step: 1, default: 10, affects: L('OSPFv3 接口未显式配置 cost 时使用；接口 cost 为 16 位无符号值，“参考带宽/接口带宽”与 100 Mbit/s 参考带宽属厂商实践。', 'Used when an OSPFv3 interface has no explicit cost; interface cost is a 16-bit unsigned value; reference-bandwidth/bandwidth and 100 Mbit/s are vendor practice.') },
      ],
      faults: [
        { id: 'fault.r2r3.cost', label: L('R2–R3 链路 cost 改为 100', 'Set R2–R3 link cost to 100'), kind: 'cost', target: 'L23', value: 100, description: L('观察 SPF 路径开销变化。', 'Observe SPF path cost change.') },
        { id: 'fault.link.down', label: L('断开 R2–R3', 'Bring R2–R3 down'), kind: 'link-down', target: 'L23', description: L('观察 IPv6 路由不可达。', 'Observe unreachable IPv6 routes.') },
      ],
      script: [
        { at: 'start', action: 'ospf.v3-neighbor', args: {} },
        { at: 320, action: 'ospf.v3-flood', args: {} },
        { at: 480, action: 'ospf.v3-spf', args: {} },
      ],
      steps: [
        {
          id: 'v3lsa.types', title: L('三类 IPv6 LSA：0x2001 / 0x0008 / 0x2009', 'Three IPv6 LSA types: 0x2001 / 0x0008 / 0x2009'),
          bind: { eventKind: 'table.insert', occurrence: 1 },
          body: {
            zh: 'OSPFv3 的 Router-LSA（[[field:ospfv3.type]] 编码为 0x2001）只描述路由器拓扑与接口，不再携带前缀；IPv6 前缀改由 Intra-Area-Prefix-LSA（0x2009）按区域泛洪；Link-LSA（0x0008）携带本链路接口地址/前缀与链路本地信息，泛洪范围仅限本地链路（link-local scope），不会转发到其他链路。',
            en: 'OSPFv3 Router-LSA ([[field:ospfv3.type|Type]] code 0x2001) describes only router topology and interfaces without prefixes; IPv6 prefixes are advertised in Intra-Area-Prefix-LSA (0x2009) flooded within the area; Link-LSA (0x0008) carries the interface addresses/prefixes and link-local information with link-local flooding scope, never forwarded beyond the local link.',
          },
          focus: [
            { type: 'node', id: 'R1' },
            { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:0x2001:1.1.1.1' },
            { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:0x0008:eth0' },
            { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:0x2009:2001:db8:1::/64' },
          ],
          drawer: 'tables',
          notes: { zh: '出处：RFC 5340 §2.3（泛洪范围）、§4.4.3.2（0x2001 Router-LSA）、§4.4.3.8（0x0008 Link-LSA，link-local scope）、§4.4.3.9（0x2009 Intra-Area-Prefix-LSA）、Appendix A.4.2.1（LS Type 编码）。', en: 'Sources: RFC 5340 §2.3 (flooding scope), §4.4.3.2 (0x2001 Router-LSA), §4.4.3.8 (0x0008 Link-LSA, link-local scope), §4.4.3.9 (0x2009 Intra-Area-Prefix-LSA), Appendix A.4.2.1 (LS Type coding).' },
        },
        {
          id: 'v3lsa.flood', title: L('LSA 泛洪：区域范围 vs 链路本地范围', 'LSA flooding: area scope vs link-local scope'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: '[[term:ospf.flooding|泛洪]]：Router-LSA 与 Intra-Area-Prefix-LSA 具有区域范围（area scope），被泛洪到区域内所有路由器；Link-LSA 只有链路本地范围，仅复制给同一条链路上的直连邻居。收到更新的 LSA 后写入本地 LSDB 并用 LSAck 确认。',
            en: '[[term:ospf.flooding|Flooding]]: Router-LSA and Intra-Area-Prefix-LSA have area scope and flood to every router in the area; Link-LSA has link-local scope and is copied only to directly connected neighbors on the same link. Upon receiving a newer LSA a router installs it into its LSDB and acknowledges with LSAck.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:0x2001:1.1.1.1' }, { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R2:0x0008:eth0' }],
          drawer: 'tables',
        },
        {
          id: 'v3spf.steps', title: L('Dijkstra SPF：以 IPv6 前缀计算路由', 'Dijkstra SPF: computing routes for IPv6 prefixes'),
          bind: { eventKind: 'proto.decision', occurrence: 9 },
          body: {
            zh: '每台路由器以自己为根运行 [[term:ospf.spf|SPF]]：根据 Router-LSA 描述的路由器链路构建最短路径树，再结合 Intra-Area-Prefix-LSA 中的 IPv6 前缀生成路由。R1→R2 开销 10，R2→R3 开销 20，所以 R1 到 R3 的 2001:db8:3::/64 开销为 30，下一跳是 R2 的链路本地地址 fe80::2。',
            en: 'Each router runs [[term:ospf.spf|SPF]] rooted at itself: build the shortest-path tree from router links in Router-LSAs, then attach IPv6 prefixes from Intra-Area-Prefix-LSAs. R1→R2 costs 10 and R2→R3 costs 20, so R1 reaches 2001:db8:3::/64 with metric 30 via next hop R2\'s link-local address fe80::2.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'link', id: 'L23' }, { type: 'field', id: 'ospfv3.routerId' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 5340 §4.8（Routing Table Calculation）；前缀挂载见 §4.4.3.9 与 Appendix A.4.10。', en: 'Sources: RFC 5340 §4.8 (Routing Table Calculation); prefix attachment in §4.4.3.9 and Appendix A.4.10.' },
        },
        {
          id: 'v3spf.route', title: L('写入 IPv6 路由表', 'Install IPv6 routes'),
          bind: { eventKind: 'proto.decision', occurrence: 12 },
          body: {
            zh: 'SPF 为每个可达 IPv6 前缀计算下一跳、出接口和开销并写入 RIB（来源标记 OSPFv3）。例如 R2 到 H1 所在 2001:db8:1::/64 的下一跳为 R1 的链路本地地址 fe80::1（出接口 eth0），开销 10；R1 经 R2 到 2001:db8:3::/64 开销 30。',
            en: 'SPF computes next hop, egress interface and metric for each reachable IPv6 prefix and installs it in the RIB (source OSPFv3). For example R2 reaches H1\'s 2001:db8:1::/64 via R1\'s link-local address fe80::1 (egress eth0) with metric 10; R1 reaches 2001:db8:3::/64 via R2 with metric 30.',
          },
          focus: [
            { type: 'node', id: 'R2' },
            { type: 'row', table: 'route', id: 'route:R2:2001:db8:1::/64' },
            { type: 'row', table: 'route', id: 'route:R1:2001:db8:3::/64' },
          ],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 5340 §2.3', 'RFC 5340 §4.4.3.2', 'RFC 5340 §4.4.3.8', 'RFC 5340 §4.4.3.9', 'RFC 5340 §4.8'],
    }),
    defineScenario({
      id: 'ospf.v3-converge',
      chapter: 'rt.ospfv3',
      title: L('OSPFv3 链路故障后重新收敛', 'OSPFv3 reconvergence after link failure'),
      summary: L('R2–R3 断链后，通过 Dead 定时器判定邻居失效、刷新并重新泛洪 LSA，SPF 重算后撤销不可达的 IPv6 前缀路由。', 'After R2–R3 fails, the dead timer declares the neighbor down, LSAs are refreshed and reflooded, and SPF withdraws unreachable IPv6 prefix routes.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 160, 200, '1.1.1.1', [
            { id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: 'fe80::1', ipv6Prefix: '2001:db8:12::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
            { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: 'fe80::11', ipv6Prefix: '2001:db8:1::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
          ]),
          r('R2', 420, 200, '2.2.2.2', [
            { id: 'eth0', name: 'eth0', mac: '00:22:00:00:00:01', ip: 'fe80::2', ipv6Prefix: '2001:db8:12::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
            { id: 'eth1', name: 'eth1', mac: '00:22:00:00:00:02', ip: 'fe80::12', ipv6Prefix: '2001:db8:23::/64', mtu: 1500, cost: 20, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
          ]),
          r('R3', 680, 200, '3.3.3.3', [
            { id: 'eth0', name: 'eth0', mac: '00:33:00:00:00:01', ip: 'fe80::3', ipv6Prefix: '2001:db8:23::/64', mtu: 1500, cost: 20, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
            { id: 'eth1', name: 'eth1', mac: '00:33:00:00:00:02', ip: 'fe80::13', ipv6Prefix: '2001:db8:3::/64', mtu: 1500, cost: 10, ospf: { area: '0.0.0.0', priority: 1, hello: 10, dead: 40 } },
          ]),
          { id: 'H2', kind: 'host', label: 'H2', x: 680, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '2001:db8:3::10', mask: '', mtu: 1500 }] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 20 },
          { id: 'L-H2', a: { node: 'R3', iface: 'eth1' }, b: { node: 'H2', iface: 'eth0' }, delayMs: 20, cost: 10 },
        ],
      },
      params: [
        { id: 'ospf.deadSeconds', label: L('Dead 间隔（秒）', 'Dead interval (s)'), kind: 'number', min: 4, max: 240, step: 1, default: 40, affects: L('邻居失效计时（常见厂商默认 40 秒）。', 'Neighbor dead timer (common vendor default 40 s).') },
      ],
      faults: [
        { id: 'fault.r2r3.down', label: L('R2–R3 链路 down', 'R2–R3 link down'), kind: 'link-down', target: 'L23', description: L('在初始状态即断开链路。', 'Link down from the start.') },
      ],
      script: [
        { at: 'start', action: 'ospf.v3-neighbor', args: {} },
        { at: 320, action: 'ospf.v3-flood', args: {} },
        { at: 480, action: 'ospf.v3-spf', args: {} },
        { at: 620, action: 'link.down', args: { link: 'L23' } },
        { at: 720, action: 'ospf.v3-converge', args: { link: 'L23' } },
      ],
      steps: [
        {
          id: 'v3conv.fail', title: L('链路故障与 Dead 定时器', 'Link failure and dead timer'),
          bind: { eventKind: 'net.link', occurrence: 1 },
          body: {
            zh: 'R2–R3 链路断开。OSPFv3 与 OSPFv2 一样依靠 Hello 保活：在 [[field:ospfv3.hello.deadInterval|RouterDeadInterval]] 内收不到 Hello 即判定该邻居失效（常见默认 40 秒 = 4 × Hello 10 秒；RFC 5340 未强制默认值）。',
            en: 'R2–R3 goes down. Like OSPFv2, OSPFv3 relies on Hello keepalives: no Hello within [[field:ospfv3.hello.deadInterval|RouterDeadInterval]] declares the neighbor down (common default 40 s = 4 × Hello 10 s; RFC 5340 does not mandate defaults).',
          },
          focus: [{ type: 'link', id: 'L23' }, { type: 'node', id: 'R2' }],
          drawer: 'inspector',
        },
        {
          id: 'v3conv.reflood', title: L('邻居失效并刷新 LSA', 'Neighbor down and LSA refresh'),
          bind: { eventKind: 'proto.timer', occurrence: 1 },
          body: {
            zh: 'R2 与 R3 的邻居表项回到 Down；剩余路由器刷新 Router-LSA 与 Intra-Area-Prefix-LSA 并重新泛洪，使区域内的链路状态描述反映断链。',
            en: 'The neighbor entries on R2 and R3 return to Down; remaining routers refresh Router-LSA and Intra-Area-Prefix-LSA and reflood so the area link-state description reflects the failed link.',
          },
          focus: [{ type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R2:3.3.3.3' }],
          drawer: 'tables',
        },
        {
          id: 'v3conv.withdraw', title: L('SPF 重算并撤销不可达路由', 'SPF rerun withdraws unreachable routes'),
          bind: { eventKind: 'table.remove', occurrence: 1 },
          when: { fault: 'fault.r2r3.down', active: false },
          body: {
            zh: '重新运行 SPF 后，R2 到 2001:db8:3::/64（H2 所在网络）以及 R1 经 R2 到 2001:db8:3::/64 的路由变为不可达，从 IPv6 RIB 中删除（table.remove）。',
            en: 'After rerunning SPF, R2\'s route to 2001:db8:3::/64 (H2\'s network) and R1\'s route to 2001:db8:3::/64 via R2 become unreachable and are removed from the IPv6 RIB (table.remove).',
          },
          focus: [
            { type: 'row', table: 'route', id: 'route:R2:2001:db8:3::/64' },
            { type: 'row', table: 'route', id: 'route:R1:2001:db8:3::/64' },
          ],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 5340 §4.2.2', 'RFC 5340 §4.4.3', 'RFC 5340 §4.8', 'RFC 2328 §10.3'],
    }),
  ],
};

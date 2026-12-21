import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const r = (id: string, x: number, y: number, rid: string, ifaces: any[]) => ({
  id, kind: 'router' as const, label: id, x, y, routerId: rid, ifaces,
});
const rif = (id: string, name: string, mac: string, ip: string, mask: string, cost: number, priority = 1) => ({
  id, name, mac, ip, mask, mtu: 1500, cost,
  ospf: { area: '0.0.0.0', priority, hello: 10, dead: 40 },
});

export const chapter: ChapterModule = {
  meta: {
    id: 'rt.ospf',
    title: L('OSPFv2', 'OSPFv2'),
    summary: L('OSPF 24 字节首部、Hello/DBD/LSR/LSU/LSAck、邻居状态机、DR/BDR 非抢占选举、LSA 泛洪与 SPF（RFC 2328）', 'OSPF 24-byte header, Hello/DBD/LSR/LSU/LSAck, neighbor FSM, non-preemptive DR/BDR, LSA flooding and SPF (RFC 2328)'),
  },
  scenarios: [
    defineScenario({
      id: 'ospf.neighbor',
      chapter: 'rt.ospf',
      title: L('邻居建立：Init 到 Full', 'Neighbor establishment: Init to Full'),
      summary: L('两台路由器建立邻接：Down → Init → 2-Way → ExStart → Exchange → Loading → Full。', 'Two routers build adjacency through Down → Init → 2-Way → ExStart → Exchange → Loading → Full.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          r('R1', 200, 200, '1.1.1.1', [rif('eth0', 'eth0', '00:11:00:00:00:01', '10.0.1.1', '255.255.255.0', 10, 1)]),
          r('R2', 560, 200, '2.2.2.2', [rif('eth0', 'eth0', '00:22:00:00:00:01', '10.0.1.2', '255.255.255.0', 10, 1)]),
        ],
        links: [{ id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 }],
      },
      params: [
        { id: 'ospf.helloSeconds', label: L('Hello 间隔（秒）', 'Hello interval (s)'), kind: 'number', min: 1, max: 60, step: 1, default: 10, affects: L('Hello 发送间隔；RFC 2328 局域网示例值为 10 秒。', 'Hello interval; RFC 2328 sample LAN value is 10 s.') },
        { id: 'ospf.deadSeconds', label: L('Dead 间隔（秒）', 'Dead interval (s)'), kind: 'number', min: 4, max: 240, step: 1, default: 40, affects: L('邻居失效间隔；RFC 2328 建议为 Hello 的整数倍（如 4 倍），厂商常见默认 40 秒。', 'Router dead interval; RFC 2328 suggests a multiple of Hello (say 4); common vendor default is 40 s.') },
      ],
      faults: [
        { id: 'fault.link.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('邻接中断。', 'Adjacency breaks.') },
        { id: 'fault.hello', label: L('Hello 间隔改为 20 秒', 'Hello interval 20 s'), kind: 'param', target: 'ospf.helloSeconds', value: 20, description: L('观察 Hello 定时器变化。', 'Observe Hello timer change.') },
      ],
      script: [{ at: 'start', action: 'ospf.neighbor', args: {} }],
      steps: [
        {
          id: 'ospf.header', title: L('OSPF 公共首部 24 字节', 'OSPF 24-byte common header'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'OSPF 直接运行在 IP 协议号 89 上。首部固定 24 字节：[[field:ospf.version]]=2、[[field:ospf.type]]、[[field:ospf.packetLen]]、[[field:ospf.routerId]]、[[field:ospf.areaId]]、[[field:ospf.checksum]]、[[field:ospf.auType]]、[[field:ospf.auth]]（64 位）。',
            en: 'OSPF runs directly over IP protocol 89. The header is 24 bytes: [[field:ospf.version|Version]]=2, [[field:ospf.type|Type]], [[field:ospf.packetLen|Packet Length]], [[field:ospf.routerId|Router ID]], [[field:ospf.areaId|Area ID]], [[field:ospf.checksum|Checksum]], [[field:ospf.auType|AuType]], and [[field:ospf.auth|Authentication]] (64 bits).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ospf.version' }, { type: 'field', id: 'ospf.type' }, { type: 'field', id: 'ospf.areaId' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2328 §A.3.1（公共首部）、§A.1（IP 协议 89）。报文类型：1 Hello、2 DBD、3 LSR、4 LSU、5 LSAck。', en: 'Sources: RFC 2328 §A.3.1 (common header), §A.1 (IP protocol 89). Packet types: 1 Hello, 2 DBD, 3 LSR, 4 LSU, 5 LSAck.' },
        },
        {
          id: 'ospf.hello', title: L('Hello 报文与双向确认', 'Hello and bidirectional confirmation'),
          bind: { eventKind: 'net.tx', occurrence: 3 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'Hello 含 [[field:ospf.hello.helloInterval]]（示例 LAN 10 秒）、[[field:ospf.hello.priority]]、[[field:ospf.hello.deadInterval]]（常见 40 秒 = 4×Hello）、DR/BDR 与邻居列表。收到 Hello 但列表中没有自己 → Init；看到自己 → 2-Way。',
            en: 'Hello carries [[field:ospf.hello.helloInterval|HelloInterval]] (sample LAN 10 s), [[field:ospf.hello.priority|Rtr Pri]], [[field:ospf.hello.deadInterval|RouterDeadInterval]] (common 40 s = 4×Hello), DR/BDR and neighbor list. Hello received without self → Init; self listed → 2-Way.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'field', id: 'ospf.hello.helloInterval' }, { type: 'field', id: 'ospf.hello.deadInterval' }, { type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R1:2.2.2.2' }],
          drawer: 'tables',
          notes: { zh: '注意：RFC 2328 给出 LAN 示例 10 秒并建议 Dead 为 Hello 的倍数（如 4 倍，即 40 秒），并未强制“默认”值；40 秒是常见厂商默认。', en: 'Note: RFC 2328 gives a 10 s LAN sample and suggests Dead as a multiple (say 4×, i.e., 40 s); it does not mandate defaults. 40 s is a common vendor default.' },
        },
        {
          id: 'ospf.exstart', title: L('ExStart：主从协商', 'ExStart: master/slave negotiation'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '2-Way 后需要建立邻接的路由器进入 ExStart，发送空 DBD（I/M/MS 标志置位）。Router ID 较大者成为 Master；R2 的 2.2.2.2 大于 R1 的 1.1.1.1，所以 R2 为主。',
            en: 'Routers forming an adjacency enter ExStart and send empty DBDs (I/M/MS flags set). The higher Router ID becomes Master; R2 (2.2.2.2) beats R1 (1.1.1.1), so R2 is master.',
          },
          focus: [{ type: 'state', machine: 'ospf.neighbor:R1:2.2.2.2', state: 'ExStart' }, { type: 'node', id: 'R2' }],
          drawer: 'fsm',
        },
        {
          id: 'ospf.exchange-loading', title: L('Exchange 与 Loading', 'Exchange and Loading'),
          bind: { eventKind: 'net.tx', occurrence: 9 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'Exchange 阶段用 DBD（类型 2）交换 LSDB 摘要（[[field:ospf.dbd.flags]]、[[field:ospf.dbd.seq]]、LSA 首部列表）。发现缺少的 LSA 后进入 Loading，用 LSR（类型 3）请求，路由器用 LSU（类型 4）泛洪并收到 LSAck（类型 5）确认。',
            en: 'In Exchange, DBDs (type 2) swap LSDB summaries ([[field:ospf.dbd.flags|Flags]], [[field:ospf.dbd.seq|DD Sequence]], LSA header list). Missing LSAs trigger Loading: LSR (type 3) requests, LSU (type 4) floods them, and LSAck (type 5) acknowledges.',
          },
          focus: [{ type: 'field', id: 'ospf.dbd.flags' }, { type: 'field', id: 'ospf.dbd.seq' }, { type: 'state', machine: 'ospf.neighbor:R1:2.2.2.2', state: 'Loading' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2328 §A.3.3（DBD）、§A.3.4（LSR）、§A.3.5（LSU）、§A.3.6（LSAck）。', en: 'Sources: RFC 2328 §A.3.3 (DBD), §A.3.4 (LSR), §A.3.5 (LSU), §A.3.6 (LSAck).' },
        },
        {
          id: 'ospf.full', title: L('进入 Full', 'Reach Full'),
          bind: { eventKind: 'proto.state', occurrence: 12 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '所有请求的 LSA 已加载并确认后邻居进入 Full，LSDB 完全同步，邻接关系建立。邻居状态机状态为 Down/Init/2-Way/ExStart/Exchange/Loading/Full。',
            en: 'Once all requested LSAs are loaded and acknowledged the neighbor reaches Full, LSDBs are synchronized and the adjacency is complete. Neighbor states: Down/Init/2-Way/ExStart/Exchange/Loading/Full.',
          },
          focus: [{ type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R1:2.2.2.2' }, { type: 'state', machine: 'ospf.neighbor:R1:2.2.2.2', state: 'Full' }],
          drawer: 'tables',
        },
        {
          id: 'ospf.link-down', title: L('链路断开：无法形成 OSPF 邻接', 'Link down: OSPF adjacency cannot form'),
          bind: { eventKind: 'net.link', occurrence: 1 },
          when: { fault: 'fault.link.down', active: true },
          body: {
            zh: 'R1–R2 链路在场景开始即断开，双方无法交换 Hello；邻居表没有有效邻居，状态保持 Down，不会进入 Init/2-Way/ExStart/Exchange/Loading/Full，因此也没有 OSPF 报文传输。',
            en: 'The R1–R2 link is down from the start, so the routers cannot exchange Hello packets; no valid neighbor appears in the neighbor table, state stays Down and never reaches Init/2-Way/ExStart/Exchange/Loading/Full, so no OSPF packets are transmitted.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2328 §10.1（Hello 与邻居发现）；链路断开后的邻居状态机起点见 §10.3。', en: 'Sources: RFC 2328 §10.1 (Hello and neighbor discovery); neighbor state machine start on a down link in §10.3.' },
        },
      ],
      rfcRefs: ['RFC 2328 §A.3.1', 'RFC 2328 §A.3.2', 'RFC 2328 §10.1', 'RFC 2328 §10.3'],
    }),
    defineScenario({
      id: 'ospf.dr-election',
      chapter: 'rt.ospf',
      title: L('DR/BDR 选举（非抢占）', 'DR/BDR election (non-preemptive)'),
      summary: L('优先级高者胜，平局 Router ID 大者胜；DR 一旦选出，即使后来出现更高优先级路由器也不抢占。', 'Highest priority wins, ties by highest Router ID; once elected, a DR is not preempted by a later higher-priority router.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 380, 100, '1.1.1.1', [rif('eth0', 'eth0', '00:11:00:00:00:01', '10.0.1.1', '255.255.255.0', 10, 1)]),
          r('R2', 620, 340, '2.2.2.2', [rif('eth0', 'eth0', '00:22:00:00:00:01', '10.0.1.2', '255.255.255.0', 10, 100)]),
          r('R3', 180, 340, '3.3.3.3', [rif('eth0', 'eth0', '00:33:00:00:00:01', '10.0.1.3', '255.255.255.0', 10, 50)]),
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L13', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth0' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 10 },
        ],
      },
      params: [
        { id: 'ospf.priority', label: L('默认接口优先级', 'Default interface priority'), kind: 'number', min: 0, max: 255, step: 1, default: 1, affects: L('优先级 0 表示不参与 DR/BDR 选举。', 'Priority 0 means ineligible for DR/BDR.') },
      ],
      faults: [
        { id: 'fault.l23.down', label: L('断开 R2–R3', 'Bring R2–R3 down'), kind: 'link-down', target: 'L23', description: L('观察邻接断开。', 'Observe adjacency loss.') },
      ],
      script: [
        { at: 'start', action: 'ospf.neighbor', args: {} },
        { at: 250, action: 'ospf.dr', args: { routers: ['R1', 'R2', 'R3'], force: true } },
        { at: 400, action: 'ospf.set-priority', args: { node: 'R1', iface: 'eth0', priority: 200, routers: ['R1', 'R2', 'R3'] } },
      ],
      steps: [
        {
          id: 'dr.rules', title: L('选举规则：优先级 → Router ID', 'Rules: priority → Router ID'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: '在广播网络上，[[term:ospf.dr|DR]]/[[term:ospf.bdr|BDR]] 由 Hello 协议选举：优先级最高者当 DR；相同优先级由 Router ID 最大者胜；优先级 0 不参与。本场景 R2 优先级 100、R3 50、R1 1，因此 DR=R2，BDR=R3。',
            en: 'On broadcast networks [[term:ospf.dr|DR]]/[[term:ospf.bdr|BDR]] are elected via Hello: highest priority wins; ties go to highest Router ID; priority 0 is ineligible. Here R2 priority 100, R3 50, R1 1 → DR=R2, BDR=R3.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'node', id: 'R3' }, { type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R1:2.2.2.2' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 2328 §9.4（Electing the Designated Router）；优先级 0 不参选见 §9.1。', en: 'Sources: RFC 2328 §9.4 (Electing the Designated Router); priority 0 ineligible per §9.1.' },
        },
        {
          id: 'dr.nonpreempt', title: L('非抢占：更高优先级不替换 DR', 'Non-preemptive: higher priority does not replace DR'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          body: {
            zh: '随后把 R1 的优先级调整为 200（高于 R2 的 100）。由于 DR 已存在且仍可达，选举结果不抢占：R2 继续担任 DR（非抢占特性保证选举稳定）。',
            en: 'R1\'s priority is then raised to 200 (above R2\'s 100). Since an eligible DR already exists, the result is non-preemptive: R2 remains DR (stability property of DR election).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'node', id: 'R2' }, { type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R2:3.3.3.3' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 2328 §9.1', 'RFC 2328 §9.4', 'RFC 2328 §A.3.2'],
    }),
    defineScenario({
      id: 'ospf.flood-spf',
      chapter: 'rt.ospf',
      title: L('LSA 泛洪与 SPF 路由计算', 'LSA flooding and SPF route computation'),
      summary: L('Router-LSA(Type 1) 泛洪到所有路由器，LSDB 同步后运行 Dijkstra SPF 生成路由表；LSA 类型 1–5/7 逐一说明出处。', 'Router-LSA (Type 1) floods to all routers; after LSDB sync Dijkstra SPF builds routing tables; LSA types 1–5/7 cited.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 160, 200, '1.1.1.1', [rif('eth0', 'eth0', '00:11:00:00:00:01', '10.0.1.1', '255.255.255.0', 10), rif('eth1', 'eth1', '00:11:00:00:00:02', '10.0.0.1', '255.255.255.0', 10)]),
          r('R2', 420, 200, '2.2.2.2', [rif('eth0', 'eth0', '00:22:00:00:00:01', '10.0.1.2', '255.255.255.0', 10), rif('eth1', 'eth1', '00:22:00:00:00:02', '10.0.2.2', '255.255.255.0', 20)]),
          r('R3', 680, 200, '3.3.3.3', [rif('eth0', 'eth0', '00:33:00:00:00:01', '10.0.2.3', '255.255.255.0', 20), rif('eth1', 'eth1', '00:33:00:00:00:02', '10.0.3.1', '255.255.255.0', 10)]),
          { id: 'H1', kind: 'host', label: 'H1', x: 160, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.10', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'H2', kind: 'host', label: 'H2', x: 680, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.3.10', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 20 },
          { id: 'L-H1', a: { node: 'R1', iface: 'eth1' }, b: { node: 'H1', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L-H2', a: { node: 'R3', iface: 'eth1' }, b: { node: 'H2', iface: 'eth0' }, delayMs: 20, cost: 10 },
        ],
      },
      params: [
        { id: 'ospf.defaultCost', label: L('默认接口 cost', 'Default interface cost'), kind: 'number', min: 1, max: 65535, step: 1, default: 10, affects: L('接口未显式配置 cost 时使用。注意接口 cost 为 16 位无符号值；“参考带宽/接口带宽”和 100Mbit/s 是厂商实践。', 'Used when interface cost is unset. Interface cost is a 16-bit unsigned value; reference-bandwidth/bandwidth and 100 Mbit/s are vendor practice.') },
      ],
      faults: [
        { id: 'fault.r2r3.cost', label: L('R2–R3 链路 cost 改为 100', 'Set R2–R3 link cost to 100'), kind: 'cost', target: 'L23', value: 100, description: L('观察 SPF 路径开销变化。', 'Observe SPF path cost change.') },
        { id: 'fault.link.down', label: L('断开 R2–R3', 'Bring R2–R3 down'), kind: 'link-down', target: 'L23', description: L('观察路由不可达。', 'Observe unreachable route.') },
      ],
      script: [
        { at: 'start', action: 'ospf.neighbor', args: {} },
        { at: 150, action: 'ospf.flood', args: {} },
        { at: 300, action: 'ospf.spf', args: {} },
      ],
      steps: [
        {
          id: 'lsa.header', title: L('Router-LSA（Type 1）', 'Router-LSA (Type 1)'),
          bind: { eventKind: 'table.insert', occurrence: 5 },
          body: {
            zh: '每台路由器在区域内产生一条 Router-LSA（类型 1），描述自身接口链路与 [[field:ospf.type]] 等。OSPF LSA 类型：1 Router、2 Network、3 Summary(IP)、4 ASBR-Summary、5 AS-External（以上 RFC 2328 §12.4）；7 NSSA-External（RFC 3101 §2.3）。',
            en: 'Each router originates one Router-LSA (type 1) per area describing its links and [[field:ospf.type|types]]. OSPF LSA types: 1 Router, 2 Network, 3 Summary(IP), 4 ASBR-Summary, 5 AS-External (RFC 2328 §12.4); 7 NSSA-External (RFC 3101 §2.3).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:1:2.2.2.2:1.1.1.1' }, { type: 'field', id: 'ospf.type' }],
          drawer: 'tables',
          notes: { zh: '接口 cost 为 16 位无符号值（RFC 2328 Router-LSA 格式中的 metric 字段）；“cost = 参考带宽/接口带宽”与默认 100 Mbit/s 参考带宽属厂商实践，需注明。', en: 'Interface cost is a 16-bit unsigned value (metric field in RFC 2328 Router-LSA); "cost = reference bandwidth / interface bandwidth" and 100 Mbit/s default reference bandwidth are vendor practice.' },
        },
        {
          id: 'lsa.flood', title: L('LSA 泛洪与确认', 'LSA flooding and acknowledgment'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: '[[term:ospf.flooding|泛洪]]：收到新 LSA 后写入本地 LSDB，再从其他接口转发给邻居，并由 LSAck 确认；通过序列号判断新旧，避免重复泛洪。',
            en: '[[term:ospf.flooding|Flooding]]: a new LSA is installed in the local LSDB, forwarded to neighbors on other interfaces, and acknowledged by LSAck; sequence numbers decide freshness and suppress duplicates.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'ospf.lsdb', id: 'ospf.lsdb:R1:1:2.2.2.2:1.1.1.1' }],
          drawer: 'tables',
        },
        {
          id: 'spf.steps', title: L('Dijkstra SPF：逐跳加入 SPT', 'Dijkstra SPF: adding nodes to SPT'),
          bind: { eventKind: 'proto.decision', occurrence: 19 },
          body: {
            zh: '每台路由器以自己为根运行 [[term:ospf.spf|SPF]]：反复选择当前开销最小的未访问节点加入最短路径树，并松弛（relax）相邻链路。R1→R2 开销 10，R2→R3 开销 20，所以 R1 到 R3 为 30，而不是经过其他路径。',
            en: 'Each router runs [[term:ospf.spf|SPF]] rooted at itself: repeatedly add the unvisited node with lowest cost to the shortest-path tree and relax adjacent links. R1→R2 costs 10 and R2→R3 costs 20, so R1→R3 is 30.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'link', id: 'L23' }, { type: 'field', id: 'ospf.routerId' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 2328 §16（Calculation of the routing table）。', en: 'Source: RFC 2328 §16 (Calculation of the routing table).' },
        },
        {
          id: 'spf.route', title: L('写入路由表', 'Install routes'),
          bind: { eventKind: 'table.insert', occurrence: 19 },
          body: {
            zh: 'SPF 为每个可达网络生成下一跳、出接口和度量并写入 RIB。例如 R2 到 H1 所在 10.0.0.0/24 的下一跳是 R1 接口 10.0.1.1，开销 10。',
            en: 'SPF computes next hop, egress interface and metric for each reachable network and installs it in the RIB. For example, R2 reaches H1\'s 10.0.0.0/24 via R1 interface 10.0.1.1 with cost 10.',
          },
          focus: [{ type: 'row', table: 'route', id: 'route:R2:10.0.0.0/24' }, { type: 'node', id: 'R2' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 2328 §12.1.3', 'RFC 2328 §12.4.1', 'RFC 2328 §13', 'RFC 2328 §16', 'RFC 3101 §2.3'],
    }),
    defineScenario({
      id: 'ospf.converge',
      chapter: 'rt.ospf',
      title: L('链路故障后重新收敛', 'Reconvergence after link failure'),
      summary: L('R2–R3 断链后，R3 及其网段不可达：重新泛洪并运行 SPF，路由被撤销。', 'After R2–R3 fails, R3 and its subnet become unreachable: reflood and rerun SPF; stale routes are withdrawn.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          r('R1', 160, 200, '1.1.1.1', [rif('eth0', 'eth0', '00:11:00:00:00:01', '10.0.1.1', '255.255.255.0', 10), rif('eth1', 'eth1', '00:11:00:00:00:02', '10.0.0.1', '255.255.255.0', 10)]),
          r('R2', 420, 200, '2.2.2.2', [rif('eth0', 'eth0', '00:22:00:00:00:01', '10.0.1.2', '255.255.255.0', 10), rif('eth1', 'eth1', '00:22:00:00:00:02', '10.0.2.2', '255.255.255.0', 20)]),
          r('R3', 680, 200, '3.3.3.3', [rif('eth0', 'eth0', '00:33:00:00:00:01', '10.0.2.3', '255.255.255.0', 20), rif('eth1', 'eth1', '00:33:00:00:00:02', '10.0.3.1', '255.255.255.0', 10)]),
          { id: 'H2', kind: 'host', label: 'H2', x: 680, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.3.10', mask: '255.255.255.0', mtu: 1500 }] },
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
        { at: 'start', action: 'ospf.neighbor', args: {} },
        { at: 150, action: 'ospf.flood', args: {} },
        { at: 300, action: 'ospf.spf', args: {} },
        { at: 500, action: 'link.down', args: { link: 'L23' } },
        { at: 600, action: 'ospf.converge', args: { link: 'L23' } },
      ],
      steps: [
        {
          id: 'conv.fail', title: L('链路故障事件', 'Link failure event'),
          bind: { eventKind: 'net.link', occurrence: 1 },
          body: {
            zh: 'R2–R3 链路断开。OSPF 通过 Hello 保活检测邻居：RouterDeadInterval（常见默认 40 秒 = 4×Hello 10 秒；RFC 2328 未强制默认值）内收不到 Hello 即判定邻居失效。',
            en: 'R2–R3 goes down. OSPF detects failure via Hello keepalives: no Hello within RouterDeadInterval (common default 40 s = 4×Hello 10 s; RFC 2328 does not mandate defaults) declares the neighbor down.',
          },
          focus: [{ type: 'link', id: 'L23' }, { type: 'node', id: 'R2' }],
          drawer: 'inspector',
        },
        {
          id: 'conv.reflood', title: L('重新泛洪与 SPF 重算', 'Reflood and rerun SPF'),
          bind: { eventKind: 'proto.decision', occurrence: 33 },
          body: {
            zh: '邻居状态回到 Down，路由器产生新的 Router-LSA 并重新泛洪；随后重新运行 [[term:ospf.spf|SPF]]。断链使 R3 不可从 R2 到达。',
            en: 'Neighbor state returns to Down; routers originate new Router-LSAs and reflood; then [[term:ospf.spf|SPF]] reruns. The broken link makes R3 unreachable from R2.',
          },
          focus: [{ type: 'node', id: 'R3' }, { type: 'row', table: 'ospf.neighbor', id: 'ospf.neighbor:R2:3.3.3.3' }],
          drawer: 'tables',
        },
        {
          id: 'conv.withdraw', title: L('撤销不可达路由', 'Withdraw unreachable routes'),
          bind: { eventKind: 'table.remove', occurrence: 1 },
          when: { fault: 'fault.r2r3.down', active: false },
          body: {
            zh: 'R2 路由表中经 R3 的 10.0.3.0/24 变为不可达，SPF 计算后将其从 RIB 删除（table.remove）；R1 同样无法经 R2 到达 R3 网段。',
            en: 'R2\'s route to 10.0.3.0/24 via R3 becomes unreachable, so SPF removes it from the RIB (table.remove); R1 likewise loses reachability to R3\'s subnet.',
          },
          focus: [{ type: 'row', table: 'route', id: 'route:R2:10.0.3.0/24' }, { type: 'row', table: 'route', id: 'route:R1:10.0.3.0/24' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 2328 §9.1', 'RFC 2328 §10.3', 'RFC 2328 §13', 'RFC 2328 §16'],
    }),
  ],
};

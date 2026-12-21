import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

function macForIp(ip: string): string {
  const parts = ip.split('.').map(Number);
  return `02:00:${(parts[1] ?? 0).toString(16).padStart(2, '0')}:${(parts[2] ?? 0).toString(16).padStart(2, '0')}:${(parts[3] ?? 0).toString(16).padStart(2, '0')}:${((parts[0] ?? 0) + 1).toString(16).padStart(2, '0')}`;
}

function nodeBgp(id: string, x: number, y: number, asn: number, rid: string, ifaces: any[], peers: Array<{ peer: string; remoteAs: number }>, peerNodeMap: Record<string, string> = {}) {
  void peerNodeMap;
  return {
    id, kind: 'router' as const, label: id, x, y, asn, routerId: rid,
    ifaces: ifaces.map((i) => ({ ...i, mac: macForIp(i.ip) })),
    init: {
      arp: peers.map((p) => ({ ip: p.peer, mac: macForIp(p.peer) })),
      bgpPeers: peers,
    },
  };
}

const rif = (id: string, name: string, ip: string, mask: string, mac?: string) => ({
  id, name, mac: mac ?? macForIp(ip), ip, mask, mtu: 1500,
});

export const chapter: ChapterModule = {
  meta: {
    id: 'rt.bgp',
    title: L('BGP', 'BGP'),
    summary: L('BGP-4 报文、FSM、路径属性、RFC 4271 §9.1.2.2 选路逐条比较、IBGP/EBGP 与路由反射（RFC 4271 / 4456）', 'BGP-4 messages, FSM, path attributes, RFC 4271 §9.1.2.2 best-path comparison, IBGP/EBGP and route reflection (RFC 4271 / 4456)'),
  },
  scenarios: [
    defineScenario({
      id: 'bgp.session',
      chapter: 'rt.bgp',
      title: L('BGP 会话建立：TCP → OPEN → KEEPALIVE', 'BGP session: TCP → OPEN → KEEPALIVE'),
      summary: L('eBGP 邻居经 TCP 179 建连，交换 OPEN 协商版本/AS/Hold Time/BGP Identifier，KEEPALIVE 后进入 Established。', 'eBGP peers connect over TCP 179, exchange OPEN (version/AS/Hold Time/BGP Identifier), and reach Established after KEEPALIVE.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          nodeBgp('R1', 200, 200, 65001, '1.1.1.1', [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:01:00:00:00:01')], [{ peer: '10.0.0.2', remoteAs: 65002 }], { '10.0.0.2': 'R2' }),
          nodeBgp('R2', 560, 200, 65002, '2.2.2.2', [rif('eth0', 'eth0', '10.0.0.2', '255.255.255.0', '00:02:00:00:00:01')], [{ peer: '10.0.0.1', remoteAs: 65001 }], { '10.0.0.1': 'R1' }),
        ],
        links: [{ id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 }],
      },
      params: [
        { id: 'bgp.holdTime', label: L('Hold Time（秒）', 'Hold Time (s)'), kind: 'number', min: 3, max: 65535, step: 1, default: 90, affects: L('OPEN 中提议的 Hold Time；必须为 0 或 ≥3 秒，RFC 4271 §10 建议默认 90 秒。实际值取两端较小者。', 'Proposed Hold Time in OPEN; MUST be 0 or ≥3 s; RFC 4271 §10 suggests default 90 s. Negotiated value is the smaller of both sides.') },
      ],
      faults: [
        { id: 'fault.link.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('会话无法建立。', 'Session cannot establish.') },
        { id: 'fault.hold.timeout', label: L('注入 Hold Timer 超时', 'Inject hold timer expiry'), kind: 'param', target: 'bgp.holdTime', value: 3, description: L('把 Hold Time 降到最小值 3 秒。', 'Set Hold Time to minimum 3 s.') },
      ],
      script: [{ at: 'start', action: 'bgp.session', args: {} }],
      steps: [
        {
          id: 'bgp.hdr', title: L('BGP 公共首部 19 字节', 'BGP common header: 19 bytes'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'BGP 运行在 TCP 179 端口（Type 5 ROUTE-REFRESH 另见 RFC 2918）。公共首部：[[field:bgp.marker]] 16 字节全 1、[[field:bgp.length]] 2 字节（19–4096）、[[field:bgp.type]] 1 字节（1 OPEN、2 UPDATE、3 NOTIFICATION、4 KEEPALIVE、5 ROUTE-REFRESH）。',
            en: 'BGP runs on TCP port 179 (type 5 ROUTE-REFRESH in RFC 2918). Common header: [[field:bgp.marker|Marker]] 16 octets all ones, [[field:bgp.length|Length]] 2 octets (19–4096), [[field:bgp.type|Type]] 1 octet (1 OPEN, 2 UPDATE, 3 NOTIFICATION, 4 KEEPALIVE, 5 ROUTE-REFRESH).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'bgp.marker' }, { type: 'field', id: 'bgp.length' }, { type: 'field', id: 'bgp.type' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 4271 §4.1（公共首部与类型码 1–4）、§4.4（KEEPALIVE 固定 19 字节）；类型 5 见 RFC 2918 §3。', en: 'Sources: RFC 4271 §4.1 (header and type codes 1–4), §4.4 (KEEPALIVE fixed 19 bytes); type 5 in RFC 2918 §3.' },
        },
        {
          id: 'bgp.open', title: L('OPEN 字段与协商', 'OPEN fields and negotiation'),
          bind: { eventKind: 'app.send', occurrence: 2 },
          body: {
            zh: 'OPEN（类型 1）包含 [[field:bgp.open.version]]=4、[[field:bgp.open.myAs]]（2 字节）、[[field:bgp.open.holdTime]]、[[field:bgp.open.bgpId]]、可选参数长度与参数。Hold Time 取双方较小值，且必须为 0 或至少 3 秒；KEEPALIVE 间隔建议为 Hold Time 的 1/3，且不低于 1 秒一条。',
            en: 'OPEN (type 1) has [[field:bgp.open.version|Version]]=4, [[field:bgp.open.myAs|My AS]] (2 octets), [[field:bgp.open.holdTime|Hold Time]], [[field:bgp.open.bgpId|BGP Identifier]], optional parameters length and parameters. Hold Time is the smaller value and MUST be 0 or at least 3 s; KEEPALIVE is suggested every 1/3 of Hold Time, not more often than once per second.',
          },
          focus: [{ type: 'field', id: 'bgp.open.myAs' }, { type: 'field', id: 'bgp.open.holdTime' }, { type: 'field', id: 'bgp.open.bgpId' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 4271 §4.2（OPEN）、§4.4（KEEPALIVE 间隔）、§10（Hold Time 建议默认 90 秒）。', en: 'Sources: RFC 4271 §4.2 (OPEN), §4.4 (KEEPALIVE interval), §10 (suggested Hold Time default 90 s).' },
        },
        {
          id: 'bgp.fsm', title: L('FSM 进入 Established', 'FSM reaches Established'),
          bind: { eventKind: 'proto.state', occurrence: 7 },
          body: {
            zh: '状态机：Idle → Connect → OpenSent → OpenConfirm → Established。TCP 建连后发送 OPEN；收到合法 OPEN 回 KEEPALIVE（type 4，长度 19 字节）；收到对端 KEEPALIVE 后进入 Established，可以交换 UPDATE。',
            en: 'FSM: Idle → Connect → OpenSent → OpenConfirm → Established. After TCP connects the speaker sends OPEN; on a valid OPEN it replies KEEPALIVE (type 4, length 19 octets); on receiving the peer\'s KEEPALIVE it enters Established and may exchange UPDATEs.',
          },
          focus: [{ type: 'state', machine: 'bgp.peer:R1:10.0.0.2', state: 'Established' }, { type: 'row', table: 'bgp.peer', id: 'bgp.peer:R1:10.0.0.2' }],
          drawer: 'fsm',
        },
      ],
      rfcRefs: ['RFC 4271 §4.1', 'RFC 4271 §4.2', 'RFC 4271 §4.4', 'RFC 4271 §8.2.2', 'RFC 4271 §10', 'RFC 2918 §3'],
    }),
    defineScenario({
      id: 'bgp.update-select',
      chapter: 'rt.bgp',
      title: L('UPDATE 通告与 Loc-RIB 选路', 'UPDATE advertisement and Loc-RIB selection'),
      summary: L('R1 通过 UPDATE 通告前缀，R2 写入 Adj-RIB-In、运行选路、安装 Loc-RIB 并准备向其他邻居导出。', 'R1 advertises a prefix via UPDATE; R2 installs Adj-RIB-In, runs best-path, installs Loc-RIB and exports to other peers.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          nodeBgp('R1', 180, 200, 65001, '1.1.1.1', [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:01:00:00:00:01')], [{ peer: '10.0.0.2', remoteAs: 65002 }], { '10.0.0.2': 'R2' }),
          nodeBgp('R2', 560, 200, 65002, '2.2.2.2', [rif('eth0', 'eth0', '10.0.0.2', '255.255.255.0', '00:02:00:00:00:01')], [{ peer: '10.0.0.1', remoteAs: 65001 }], { '10.0.0.1': 'R1' }),
        ],
        links: [{ id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 }],
      },
      params: [
        { id: 'bgp.holdTime', label: L('Hold Time（秒）', 'Hold Time (s)'), kind: 'number', min: 3, max: 65535, step: 1, default: 90, affects: L('OPEN 提议的 Hold Time。', 'Hold Time proposed in OPEN.') },
      ],
      faults: [
        { id: 'fault.link.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('UPDATE 无法送达。', 'UPDATE cannot be delivered.') },
      ],
      script: [
        { at: 'start', action: 'bgp.session', args: {} },
        { at: 100, action: 'bgp.update', args: { from: 'R1', to: 'R2', prefix: '203.0.113.0/24', nextHop: '10.0.0.1', asPath: [], localPref: 100, origin: 'IGP' } },
      ],
      steps: [
        {
          id: 'upd.fields', title: L('UPDATE 字段', 'UPDATE fields'),
          bind: { eventKind: 'app.send', occurrence: 5 },
          body: {
            zh: 'UPDATE（类型 2）包含 [[field:bgp.update.withdrawnLen]] + Withdrawn Routes、[[field:bgp.update.pathAttrLen]] + Path Attributes、以及 NLRI。R1 向 eBGP 邻居导出时在 AS_PATH 前添加本端 AS 65001，NEXT_HOP 为自身接口 10.0.0.1。',
            en: 'UPDATE (type 2) contains [[field:bgp.update.withdrawnLen|Withdrawn Routes Length]] + Withdrawn Routes, [[field:bgp.update.pathAttrLen|Total Path Attribute Length]] + Path Attributes, and NLRI. Advertising to an eBGP peer, R1 prepends its AS 65001 to AS_PATH and sets NEXT_HOP to 10.0.0.1.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'bgp.update.withdrawnLen' }, { type: 'field', id: 'bgp.update.pathAttrLen' }, { type: 'field', id: 'bgp.update.pathAttrs' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 4271 §4.3（UPDATE）；路径属性类型码：ORIGIN(1)、AS_PATH(2)、NEXT_HOP(3)、MED(4)、LOCAL_PREF(5)、ATOMIC_AGGREGATE(6)、AGGREGATOR(7)（RFC 4271 §5.1）；COMMUNITY(8) RFC 1997；ORIGINATOR_ID(9)、CLUSTER_LIST(10) RFC 4456；MP_REACH(14)/MP_UNREACH(15) RFC 4760；EXTENDED_COMMUNITY(16) RFC 4360；AS4_PATH(17)/AS4_AGGREGATOR(18) RFC 6793。', en: 'Source: RFC 4271 §4.3 (UPDATE); path attribute type codes: ORIGIN(1), AS_PATH(2), NEXT_HOP(3), MED(4), LOCAL_PREF(5), ATOMIC_AGGREGATE(6), AGGREGATOR(7) (RFC 4271 §5.1); COMMUNITY(8) RFC 1997; ORIGINATOR_ID(9), CLUSTER_LIST(10) RFC 4456; MP_REACH(14)/MP_UNREACH(15) RFC 4760; EXTENDED_COMMUNITY(16) RFC 4360; AS4_PATH(17)/AS4_AGGREGATOR(18) RFC 6793.' },
        },
        {
          id: 'upd.adjin', title: L('写入 Adj-RIB-In', 'Install into Adj-RIB-In'),
          bind: { eventKind: 'table.insert', occurrence: 5 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'R2 收到 UPDATE，将路由写入该邻居的 Adj-RIB-In：前缀 203.0.113.0/24、对端 10.0.0.1、AS_PATH [65001]、LOCAL_PREF、MED、ORIGIN。',
            en: 'R2 receives UPDATE and installs the route into that peer\'s Adj-RIB-In: prefix 203.0.113.0/24, peer 10.0.0.1, AS_PATH [65001], LOCAL_PREF, MED, ORIGIN.',
          },
          focus: [{ type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R2:203.0.113.0/24:10.0.0.1' }, { type: 'node', id: 'R2' }],
          drawer: 'tables',
        },
        {
          id: 'upd.locrib', title: L('Loc-RIB 安装最佳路由', 'Install best route in Loc-RIB'),
          bind: { eventKind: 'table.insert', occurrence: 6 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'R2 对候选路由运行选路（唯一候选直接胜出），把结果写入 Loc-RIB；之后 Phase 3 只会把 Loc-RIB 路由按策略导出到 Adj-RIB-Out。',
            en: 'R2 runs best-path on candidates (single candidate wins) and installs the result in Loc-RIB; Phase 3 then exports only Loc-RIB routes to Adj-RIB-Out per policy.',
          },
          focus: [{ type: 'row', table: 'bgp.locRib', id: 'bgp.locRib:R2:203.0.113.0/24' }, { type: 'node', id: 'R2' }],
          drawer: 'tables',
        },
        {
          id: 'upd.link-down', title: L('链路断开：UPDATE 无法到达 R2', 'Link down: UPDATE cannot reach R2'),
          bind: { eventKind: 'net.drop', at: 100 },
          when: { fault: 'fault.link.down', active: true },
          body: {
            zh: 'R1–R2 链路在初始即断开，BGP OPEN/KEEPALIVE 均被丢弃，会话无法进入 Established；t=100 的 UPDATE 虽在 R1 本地生成，但立刻在链路被丢弃，R2 不会写入 Adj-RIB-In，也不会安装 Loc-RIB 或继续导出。',
            en: 'The R1–R2 link is down from the start, so BGP OPEN/KEEPALIVE packets are dropped and the session never reaches Established; the t=100 UPDATE is built locally at R1 but immediately dropped on the link, so R2 never writes Adj-RIB-In, installs Loc-RIB or exports it.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 4271 §3.2', 'RFC 4271 §4.3', 'RFC 4271 §4.5', 'RFC 4271 §5.1'],
    }),
    defineScenario({
      id: 'bgp.best-path',
      chapter: 'rt.bgp',
      title: L('选路逐条比较（RFC 4271 §9.1.2.2）', 'Best-path step-by-step (RFC 4271 §9.1.2.2)'),
      summary: L('同一前缀的 4 条候选路由按 LOCAL_PREF、AS_PATH、ORIGIN、MED、eBGP/iBGP 等顺序被逐步淘汰；策略修改后重新选路。', 'Four candidates for one prefix are eliminated stepwise by LOCAL_PREF, AS_PATH, ORIGIN, MED, eBGP/iBGP; policy changes rerun selection.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          nodeBgp('R1', 380, 240, 65000, '1.1.1.1', [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:01:00:00:00:01')], []),
        ],
        links: [],
      },
      params: [
        { id: 'bgp.localPref', label: L('策略 LOCAL_PREF 覆盖', 'Policy LOCAL_PREF override'), kind: 'number', min: 0, max: 1000, step: 10, default: 200, affects: L('实验中覆盖候选路由 LOCAL_PREF 的参考值（本场景强制候选值一致以展示后续规则）。', 'Reference override for candidate LOCAL_PREF (this scenario fixes candidates equal to show later rules).') },
      ],
      faults: [
        { id: 'fault.policy', label: L('把候选 10.0.0.4 的 LOCAL_PREF 降到 50', 'Lower candidate 10.0.0.4 LOCAL_PREF to 50'), kind: 'param', target: 'bgp.localPref', value: 50, description: L('通过故障参数演示策略变更后 Loc-RIB 变化（动作仍使用固定候选值）。', 'Demonstrate policy change (scenario action still uses fixed candidates).') },
      ],
      script: [
        {
          at: 'start', action: 'bgp.seed', args: {
            router: 'R1', prefix: '203.0.113.0/24', routes: [
              { peerIp: '10.0.0.2', remoteAs: 65001, neighborAs: 65001, ebgp: true, asPath: [65001, 65010], localPref: 200, med: 50, origin: 'IGP', nextHop: '10.0.0.2', igpCost: 20, bgpId: '2.2.2.2' },
              { peerIp: '10.0.0.3', remoteAs: 65002, neighborAs: 65002, ebgp: true, asPath: [65002], localPref: 150, med: 10, origin: 'IGP', nextHop: '10.0.0.3', igpCost: 5, bgpId: '3.3.3.3' },
              { peerIp: '10.0.0.4', remoteAs: 65001, neighborAs: 65001, ebgp: true, asPath: [65001], localPref: 200, med: 5, origin: 'IGP', nextHop: '10.0.0.4', igpCost: 50, bgpId: '4.4.4.4' },
              { peerIp: '10.0.0.5', remoteAs: 65000, neighborAs: 65001, ebgp: false, asPath: [65001], localPref: 200, med: 5, origin: 'IGP', nextHop: '10.0.0.5', igpCost: 1, bgpId: '5.5.5.5' },
            ],
          },
        },
        { at: 100, action: 'bgp.select', args: { router: 'R1', prefix: '203.0.113.0/24' } },
        { at: 300, action: 'bgp.policy', args: { router: 'R1', prefix: '203.0.113.0/24', peer: '10.0.0.4', localPref: 50 } },
      ],
      steps: [
        {
          id: 'sel.candidates', title: L('四条候选路由', 'Four candidates'),
          bind: { eventKind: 'table.insert', occurrence: 1 },
          body: {
            zh: 'R1 的 Adj-RIB-In 中对 203.0.113.0/24 有四个候选：10.0.0.2/10.0.0.4 与 iBGP 的 10.0.0.5 共享 LOCAL_PREF 200，10.0.0.3 为 150；AS_PATH 长度分别为 2、1、1、1；MED 分别为 50、10、5、5。',
            en: 'R1 has four candidates for 203.0.113.0/24 in Adj-RIB-In: 10.0.0.2/10.0.0.4 and iBGP 10.0.0.5 share LOCAL_PREF 200, 10.0.0.3 has 150; AS_PATH lengths are 2, 1, 1, 1; MEDs are 50, 10, 5, 5.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R1:203.0.113.0/24:10.0.0.2' }, { type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R1:203.0.113.0/24:10.0.0.4' }],
          drawer: 'tables',
        },
        {
          id: 'sel.localpref', title: L('第 1 步：最高 LOCAL_PREF', 'Step 1: highest LOCAL_PREF'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: '[[term:bgp.localpref|LOCAL_PREF]] 是 AS 内路由偏好（RFC 4271 §5.1.5）；值最高者优先。10.0.0.3 的 LOCAL_PREF=150 小于 200，被淘汰。',
            en: '[[term:bgp.localpref|LOCAL_PREF]] is the intra-AS preference (RFC 4271 §5.1.5); highest wins. 10.0.0.3 with LOCAL_PREF=150 is eliminated below 200.',
          },
          focus: [{ type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R1:203.0.113.0/24:10.0.0.3' }],
          drawer: 'tables',
        },
        {
          id: 'sel.aspath', title: L('第 2 步：最短 AS_PATH', 'Step 2: shortest AS_PATH'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          body: {
            zh: '比较 [[term:bgp.aspath|AS_PATH]] 中 AS 数量（AS_SET 计 1，RFC 4271 §9.1.2.2 a）：10.0.0.2 的 AS_PATH 长度为 2，被长度为 1 的候选淘汰。',
            en: 'Compare AS count in [[term:bgp.aspath|AS_PATH]] (an AS_SET counts as 1, RFC 4271 §9.1.2.2 a): 10.0.0.2 has length 2 and is eliminated by candidates of length 1.',
          },
          focus: [{ type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R1:203.0.113.0/24:10.0.0.2' }],
          drawer: 'tables',
        },
        {
          id: 'sel.origin-med', title: L('ORIGIN 与 MED', 'ORIGIN and MED'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: 'ORIGIN 低者优先（IGP=0 < EGP=1 < INCOMPLETE=2，§9.1.2.2 b）；MED 仅在同一相邻 AS 间比较，缺失视为 0（§9.1.2.2 c）。剩余三条 ORIGIN 均为 IGP，且相邻 AS 相同、MED 均为 5，全部平局。',
            en: 'Lower ORIGIN wins (IGP=0 < EGP=1 < INCOMPLETE=2, §9.1.2.2 b); MED is compared only among routes from the same neighboring AS, missing = 0 (§9.1.2.2 c). Remaining three have ORIGIN IGP, same neighboring AS and MED 5 — all tied.',
          },
          focus: [{ type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R1:203.0.113.0/24:10.0.0.5' }],
          drawer: 'tables',
          notes: { zh: 'MED 比较的完整伪代码见 RFC 4271 §9.1.2.2 c；来自不同相邻 AS 的 MED 不可直接比较。', en: 'Full MED pseudo-code in RFC 4271 §9.1.2.2 c; MEDs from different neighboring ASes are not comparable.' },
        },
        {
          id: 'sel.ebgp', title: L('eBGP 优于 iBGP', 'Prefer eBGP over iBGP'),
          bind: { eventKind: 'proto.decision', occurrence: 5 },
          body: {
            zh: '若候选中至少有一条来自 EBGP，则淘汰所有 iBGP 候选（§9.1.2.2 d）。10.0.0.5 是 [[term:bgp.ibgp|IBGP]] 候选被淘汰，10.0.0.4 成为唯一胜者（先 eBGP 后其余规则）。',
            en: 'If at least one candidate was learned via EBGP, eliminate all IBGP candidates (§9.1.2.2 d). iBGP candidate 10.0.0.5 is eliminated; 10.0.0.4 wins.',
          },
          focus: [{ type: 'row', table: 'bgp.locRib', id: 'bgp.locRib:R1:203.0.113.0/24' }, { type: 'node', id: 'R1' }],
          drawer: 'tables',
          notes: {
            zh: '需求文档注释称“RFC 4271 选路在 IGP 开销到 NEXT_HOP 之后不再规定，最小 Router ID/邻居地址属厂商实践”——这与 RFC 4271 §9.1.2.2 冲突：RFC 4271 §9.1.2.2 f) 明确规定最小 BGP Identifier，g) 明确规定最小邻居地址；仅“最老路由”等进一步平局规则属厂商实践。本引擎按 RFC 实现 e)、f)、g)。',
            en: 'The requirements note claims RFC 4271 stops after IGP cost and that lowest Router ID / peer address are vendor practice. That conflicts with RFC 4271 §9.1.2.2: f) specifies lowest BGP Identifier and g) specifies lowest peer address; only further tie-breakers such as "oldest route" are vendor-specific. This engine follows RFC 4271 e), f), g).',
          },
        },
        {
          id: 'sel.policy', title: L('策略修改后重新选路', 'Rerun selection after policy change'),
          bind: { eventKind: 'proto.decision', occurrence: 10 },
          body: {
            zh: '把 10.0.0.4 的 LOCAL_PREF 改为 50 后重新运行选路：10.0.0.2 与 10.0.0.5 的 LOCAL_PREF=200 保留；10.0.0.2 AS_PATH 更长被淘汰；10.0.0.5 成为新胜者（虽然它是 iBGP，但此时 eBGP 候选已因 LOCAL_PREF 被淘汰）。',
            en: 'After lowering 10.0.0.4 LOCAL_PREF to 50, selection reruns: 10.0.0.2 and 10.0.0.5 keep LOCAL_PREF=200; 10.0.0.2 loses on longer AS_PATH; 10.0.0.5 becomes the new winner (although iBGP, all eBGP candidates were already excluded by LOCAL_PREF).',
          },
          focus: [{ type: 'row', table: 'bgp.locRib', id: 'bgp.locRib:R1:203.0.113.0/24' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 4271 §5.1.1', 'RFC 4271 §5.1.2', 'RFC 4271 §5.1.4', 'RFC 4271 §5.1.5', 'RFC 4271 §9.1.1', 'RFC 4271 §9.1.2.2'],
    }),
    defineScenario({
      id: 'bgp.ibgp-split',
      chapter: 'rt.bgp',
      title: L('IBGP 水平分割', 'IBGP split horizon'),
      summary: L('从 iBGP 邻居学到的路由不能再通告给其他 iBGP 邻居（非路由反射器时）。', 'A route learned from an iBGP peer is not re-advertised to other iBGP peers (without route reflection).'),
      difficulty: 'deep',
      topology: {
        nodes: [
          nodeBgp('R2', 380, 220, 65002, '2.2.2.2', [rif('eth1', 'eth1', '10.0.1.1', '255.255.255.0', '00:02:00:00:00:01'), rif('eth2', 'eth2', '10.0.2.1', '255.255.255.0', '00:02:00:00:00:02')], [{ peer: '10.0.1.2', remoteAs: 65002 }, { peer: '10.0.2.2', remoteAs: 65002 }], { '10.0.1.2': 'R3', '10.0.2.2': 'R4' }),
          nodeBgp('R3', 140, 220, 65002, '3.3.3.3', [rif('eth0', 'eth0', '10.0.1.2', '255.255.255.0', '00:03:00:00:00:01')], [{ peer: '10.0.1.1', remoteAs: 65002 }], { '10.0.1.1': 'R2' }),
          nodeBgp('R4', 620, 220, 65002, '4.4.4.4', [rif('eth0', 'eth0', '10.0.2.2', '255.255.255.0', '00:04:00:00:00:01')], [{ peer: '10.0.2.1', remoteAs: 65002 }], { '10.0.2.1': 'R2' }),
        ],
        links: [
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20 },
          { id: 'L24', a: { node: 'R2', iface: 'eth2' }, b: { node: 'R4', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'bgp.holdTime', label: L('Hold Time（秒）', 'Hold Time (s)'), kind: 'number', min: 3, max: 65535, step: 1, default: 90, affects: L('OPEN 提议的 Hold Time。', 'Hold Time proposed in OPEN.') },
      ],
      faults: [],
      script: [
        { at: 'start', action: 'bgp.session', args: {} },
        { at: 150, action: 'bgp.update', args: { from: 'R3', to: 'R2', prefix: '198.51.100.0/24', nextHop: '10.0.1.2', asPath: [65020], localPref: 200, origin: 'IGP' } },
      ],
      steps: [
        {
          id: 'ibgp.learn', title: L('R2 从 iBGP 邻居 R3 学到路由', 'R2 learns from iBGP peer R3'),
          bind: { eventKind: 'table.insert', occurrence: 1 },
          body: {
            zh: 'R2 与 R3、R4 同为 AS 65002（[[term:bgp.ibgp|IBGP]]）。R2 从 R3 收到前缀 198.51.100.0/24，写入 Adj-RIB-In 并选为 Loc-RIB 最佳。',
            en: 'R2, R3 and R4 are all in AS 65002 ([[term:bgp.ibgp|IBGP]]). R2 receives 198.51.100.0/24 from R3, installs Adj-RIB-In and chooses it in Loc-RIB.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R2:198.51.100.0/24:10.0.1.2' }],
          drawer: 'tables',
        },
        {
          id: 'ibgp.blocked', title: L('水平分割阻止向 R4 通告', 'Split horizon blocks advertisement to R4'),
          bind: { eventKind: 'proto.decision', occurrence: 4 },
          body: {
            zh: 'RFC 4271 §9.2 规定：从 iBGP 邻居收到的路由不得再分发给其他 iBGP 邻居（除非本路由器是路由反射器）。R2 不是 RR，因此对 R4 的导出被阻止。IBGP 邻居通常需全互连或使用路由反射器/联盟。',
            en: 'RFC 4271 §9.2: routing information received from an internal peer SHALL NOT be redistributed to other internal peers unless the speaker is a Route Reflector. R2 is not an RR, so export to R4 is blocked. IBGP peers need a full mesh, or route reflection/confederations.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'node', id: 'R4' }, { type: 'row', table: 'bgp.locRib', id: 'bgp.locRib:R2:198.51.100.0/24' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 4271 §9.2。', en: 'Source: RFC 4271 §9.2.' },
        },
      ],
      rfcRefs: ['RFC 4271 §9.2', 'RFC 4271 §9.1.2.2'],
    }),
    defineScenario({
      id: 'bgp.reflect',
      chapter: 'rt.bgp',
      title: L('路由反射器（RR）', 'Route Reflector (RR)'),
      summary: L('R2 作为路由反射器，把从客户 R3 学到的 iBGP 路由反射给 R4，并添加 ORIGINATOR_ID 与 CLUSTER_LIST。', 'R2 acts as a route reflector, reflecting an iBGP route from client R3 to R4 and adding ORIGINATOR_ID and CLUSTER_LIST.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          nodeBgp('R2', 380, 220, 65002, '2.2.2.2', [rif('eth1', 'eth1', '10.0.1.1', '255.255.255.0', '00:02:00:00:00:01'), rif('eth2', 'eth2', '10.0.2.1', '255.255.255.0', '00:02:00:00:00:02')], [{ peer: '10.0.1.2', remoteAs: 65002 }, { peer: '10.0.2.2', remoteAs: 65002 }], { '10.0.1.2': 'R3', '10.0.2.2': 'R4' }),
          nodeBgp('R3', 140, 220, 65002, '3.3.3.3', [rif('eth0', 'eth0', '10.0.1.2', '255.255.255.0', '00:03:00:00:00:01')], [{ peer: '10.0.1.1', remoteAs: 65002 }], { '10.0.1.1': 'R2' }),
          nodeBgp('R4', 620, 220, 65002, '4.4.4.4', [rif('eth0', 'eth0', '10.0.2.2', '255.255.255.0', '00:04:00:00:00:01')], [{ peer: '10.0.2.1', remoteAs: 65002 }], { '10.0.2.1': 'R2' }),
        ],
        links: [
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20 },
          { id: 'L24', a: { node: 'R2', iface: 'eth2' }, b: { node: 'R4', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'bgp.clusterId', label: L('Cluster ID', 'Cluster ID'), kind: 'select', options: [{ value: '2.2.2.2', label: L('2.2.2.2（默认=Router ID）', '2.2.2.2 (default = Router ID)') }, { value: '1.1.1.1', label: L('1.1.1.1', '1.1.1.1') }], default: '2.2.2.2', affects: L('反射路由写入 CLUSTER_LIST 的 Cluster ID。', 'Cluster ID appended to CLUSTER_LIST on reflected routes.') },
      ],
      faults: [
        { id: 'fault.reflector.down', label: L('断开 R2–R4', 'Bring R2–R4 down'), kind: 'link-down', target: 'L24', description: L('反射路由无法到达 R4。', 'Reflected route cannot reach R4.') },
      ],
      script: [
        { at: 'start', action: 'bgp.session', args: {} },
        { at: 150, action: 'bgp.reflect', args: { rr: 'R2', clusterId: '2.2.2.2', from: 'R3', to: 'R2', prefix: '198.51.100.0/24', nextHop: '10.0.1.2', asPath: [65020], localPref: 200, origin: 'IGP' } },
      ],
      steps: [
        {
          id: 'rr.origin', title: L('RR 从客户学到路由', 'RR learns from a client'),
          bind: { eventKind: 'table.insert', occurrence: 10 },
          body: {
            zh: 'R2 被配置为 [[term:bgp.rr|路由反射器]]（RFC 4456）。它从客户 R3 收到 iBGP 路由 198.51.100.0/24，正常写入 Adj-RIB-In 并选为最佳。',
            en: 'R2 is configured as a [[term:bgp.rr|Route Reflector]] (RFC 4456). It receives iBGP route 198.51.100.0/24 from client R3, installs Adj-RIB-In and selects it as best.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R2:198.51.100.0/24:10.0.1.2' }],
          drawer: 'tables',
        },
        {
          id: 'rr.reflect', title: L('反射给 R4：加 ORIGINATOR_ID/CLUSTER_LIST', 'Reflect to R4 with ORIGINATOR_ID/CLUSTER_LIST'),
          bind: { eventKind: 'proto.decision', occurrence: 5 },
          body: {
            zh: 'RR 可以把 iBGP 路由反射给其他 iBGP 邻居（客户）。为防止环路，反射时添加 [[term:bgp.rr|ORIGINATOR_ID]]（最初通告者的 Router ID = 3.3.3.3）和 CLUSTER_LIST（加入本 Cluster ID = 2.2.2.2）。这些属性类型码分别为 9 和 10（RFC 4456）。',
            en: 'An RR may reflect iBGP routes to other iBGP peers (clients). To prevent loops it adds [[term:bgp.rr|ORIGINATOR_ID]] (originator Router ID = 3.3.3.3) and CLUSTER_LIST (prepends local Cluster ID = 2.2.2.2). Their type codes are 9 and 10 (RFC 4456).',
          },
          focus: [{ type: 'row', table: 'bgp.adjRibOut', id: 'bgp.adjRibOut:R2:10.0.2.2:198.51.100.0/24' }, { type: 'node', id: 'R4' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 4456（BGP Route Reflection）；ORIGINATOR_ID/CLUSTER_LIST 类型码 9/10。', en: 'Sources: RFC 4456 (BGP Route Reflection); ORIGINATOR_ID/CLUSTER_LIST type codes 9/10.' },
        },
        {
          id: 'rr.r4', title: L('R4 学习并安装路由', 'R4 learns and installs route'),
          bind: { eventKind: 'table.insert', occurrence: 14 },
          when: { fault: 'fault.reflector.down', active: false },
          body: {
            zh: 'R4 收到反射的 UPDATE，识别 ORIGINATOR_ID/CLUSTER_LIST 并检查是否自身 BGP Identifier 在 ORIGINATOR_ID（防环），然后写入 Adj-RIB-In 与 Loc-RIB。',
            en: 'R4 receives the reflected UPDATE, processes ORIGINATOR_ID/CLUSTER_LIST, rejects it if its own BGP Identifier equals ORIGINATOR_ID (loop prevention), and installs Adj-RIB-In and Loc-RIB.',
          },
          focus: [{ type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R4:198.51.100.0/24:10.0.2.1' }, { type: 'row', table: 'bgp.locRib', id: 'bgp.locRib:R4:198.51.100.0/24' }],
          drawer: 'tables',
        },
        {
          id: 'rr.r4-lost', title: L('R2–R4 断开：反射路由未送达', 'R2–R4 down: reflected route not delivered'),
          bind: { eventKind: 'net.drop', at: 170 },
          when: { fault: 'fault.reflector.down', active: true },
          body: {
            zh: 'R2 作为 RR 已从客户 R3 学到路由并生成带 ORIGINATOR_ID/CLUSTER_LIST 的反射 UPDATE，但 R2–R4 链路在初始即断开，反射报文在 R2 出接口被丢弃（link-down）；R4 不会收到 UPDATE，也不会写入 Adj-RIB-In/Loc-RIB。',
            en: 'As the RR, R2 has learned the route from client R3 and built the reflected UPDATE with ORIGINATOR_ID/CLUSTER_LIST, but the R2–R4 link is down from the start, so the reflected packet is dropped at R2 egress (link-down); R4 receives no UPDATE and installs neither Adj-RIB-In nor Loc-RIB.',
          },
          focus: [{ type: 'link', id: 'L24' }, { type: 'node', id: 'R4' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 4456（路由反射与 ORIGINATOR_ID/CLUSTER_LIST）；R4 未收到 UPDATE 时不会安装路由。', en: 'Source: RFC 4456 (route reflection and ORIGINATOR_ID/CLUSTER_LIST); R4 installs no route when the reflected UPDATE never arrives.' },
        },
      ],
      rfcRefs: ['RFC 4456', 'RFC 4271 §9.2', 'RFC 4271 §5.1'],
    }),
    defineScenario({
      id: 'bgp.withdraw',
      chapter: 'rt.bgp',
      title: L('UPDATE 撤销与 NOTIFICATION', 'UPDATE withdrawal and NOTIFICATION'),
      summary: L('R1 撤销前缀后 R2 删除 Loc-RIB 路由；随后注入 NOTIFICATION 使会话回到 Idle。', 'R1 withdraws a prefix so R2 removes it from Loc-RIB; then a NOTIFICATION resets the session to Idle.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          nodeBgp('R1', 180, 200, 65001, '1.1.1.1', [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:01:00:00:00:01')], [{ peer: '10.0.0.2', remoteAs: 65002 }], { '10.0.0.2': 'R2' }),
          nodeBgp('R2', 560, 200, 65002, '2.2.2.2', [rif('eth0', 'eth0', '10.0.0.2', '255.255.255.0', '00:02:00:00:00:01')], [{ peer: '10.0.0.1', remoteAs: 65001 }], { '10.0.0.1': 'R1' }),
        ],
        links: [{ id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 }],
      },
      params: [
        { id: 'bgp.holdTime', label: L('Hold Time（秒）', 'Hold Time (s)'), kind: 'number', min: 3, max: 65535, step: 1, default: 90, affects: L('OPEN 提议的 Hold Time。', 'Hold Time proposed in OPEN.') },
      ],
      faults: [
        { id: 'fault.link.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('模拟会话中断。', 'Simulate session interruption.') },
      ],
      script: [
        { at: 'start', action: 'bgp.session', args: {} },
        { at: 100, action: 'bgp.update', args: { from: 'R1', to: 'R2', prefix: '203.0.113.0/24', nextHop: '10.0.0.1', asPath: [], localPref: 100, origin: 'IGP' } },
        { at: 400, action: 'bgp.withdraw', args: { from: 'R1', to: 'R2', prefix: '203.0.113.0/24' } },
        { at: 700, action: 'bgp.notification', args: { from: 'R2', to: 'R1', errorCode: 6, errorSubcode: 0, data: 'Administrative reset' } },
      ],
      steps: [
        {
          id: 'wd.received', title: L('前缀已安装', 'Prefix installed'),
          bind: { eventKind: 'table.insert', occurrence: 6 },
          body: {
            zh: 'R2 已把 203.0.113.0/24 安装到 Loc-RIB；撤销时 R1 在 UPDATE 的 Withdrawn Routes 字段列出该前缀（[[field:bgp.update.withdrawnLen]] / [[field:bgp.update.withdrawn]]）。',
            en: 'R2 has installed 203.0.113.0/24 in Loc-RIB; on withdrawal R1 lists the prefix in UPDATE Withdrawn Routes ([[field:bgp.update.withdrawnLen|Withdrawn Routes Length]] / [[field:bgp.update.withdrawn|Withdrawn Routes]]).',
          },
          focus: [{ type: 'row', table: 'bgp.locRib', id: 'bgp.locRib:R2:203.0.113.0/24' }, { type: 'node', id: 'R2' }],
          drawer: 'tables',
        },
        {
          id: 'wd.remove', title: L('撤销 Adj-RIB-In 与 Loc-RIB', 'Withdraw from Adj-RIB-In and Loc-RIB'),
          bind: { eventKind: 'table.remove', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'R2 从该邻居的 Adj-RIB-In 删除前缀条目，重新运行选路；没有其他候选时 Loc-RIB 条目也移除，路由不可达。',
            en: 'R2 removes the prefix from that peer\'s Adj-RIB-In and reruns selection; with no other candidates the Loc-RIB entry is removed and the prefix becomes unreachable.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'bgp.adjRibIn', id: 'bgp.adjRibIn:R2:203.0.113.0/24:10.0.0.1' }],
          drawer: 'tables',
        },
        {
          id: 'notif.close', title: L('NOTIFICATION 关闭会话', 'NOTIFICATION closes the session'),
          bind: { eventKind: 'proto.state', occurrence: 9 },
          body: {
            zh: 'NOTIFICATION（类型 3）含 [[field:bgp.notif.errorCode]] 与 [[field:bgp.notif.errorSubcode]]。Error Code 6 是 Cease；连接发送 NOTIFICATION 后立即关闭，状态回到 Idle。',
            en: 'NOTIFICATION (type 3) carries [[field:bgp.notif.errorCode|Error Code]] and [[field:bgp.notif.errorSubcode|Error Subcode]]. Error Code 6 is Cease; the connection closes immediately after NOTIFICATION and state returns to Idle.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'state', machine: 'bgp.peer:R2:10.0.0.1', state: 'Idle' }, { type: 'field', id: 'bgp.notif.errorCode' }],
          drawer: 'fsm',
          notes: { zh: '出处：RFC 4271 §4.5（NOTIFICATION）、§6（错误处理）；错误码 1 Message Header、2 OPEN、3 UPDATE、4 Hold Timer Expired、5 FSM、6 Cease。', en: 'Sources: RFC 4271 §4.5 (NOTIFICATION), §6 (error handling); error codes 1 Message Header, 2 OPEN, 3 UPDATE, 4 Hold Timer Expired, 5 FSM, 6 Cease.' },
        },
      ],
      rfcRefs: ['RFC 4271 §4.3', 'RFC 4271 §4.5', 'RFC 4271 §6', 'RFC 4271 §8.2.2'],
    }),
  ],
};

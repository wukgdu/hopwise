import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l2.lacp',
    title: L('LACP', 'LACP'),
    summary: L('LACPDU 协商、成员链路加入/退出与负载分担（IEEE 802.1AX）', 'LACP negotiation, member add/remove and load sharing (IEEE 802.1AX)'),
  },
  scenarios: [
    defineScenario({
      id: 'lacp.negotiate',
      chapter: 'l2.lacp',
      title: L('LACP 协商与成员管理', 'LACP negotiation and member management'),
      summary: L('两台交换机通过两条并行链路交换 LACPDU，协商聚合后演示负载分担与成员退出。', 'Two switches exchange LACPDUs over two parallel links, form an aggregate, then demonstrate load sharing and member removal.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          {
            id: 'SW1', kind: 'switch', label: 'SW1', x: 280, y: 220,
            ifaces: [
              { id: 'p1', name: 'p1', mac: '00:01:00:00:00:01', mtu: 1500 },
              { id: 'p2', name: 'p2', mac: '00:01:00:00:00:02', mtu: 1500 },
            ],
          },
          {
            id: 'SW2', kind: 'switch', label: 'SW2', x: 620, y: 220,
            ifaces: [
              { id: 'p1', name: 'p1', mac: '00:02:00:00:00:01', mtu: 1500 },
              { id: 'p2', name: 'p2', mac: '00:02:00:00:00:02', mtu: 1500 },
            ],
          },
        ],
        links: [
          { id: 'L1', a: { node: 'SW1', iface: 'p1' }, b: { node: 'SW2', iface: 'p1' }, delayMs: 10 },
          { id: 'L2', a: { node: 'SW1', iface: 'p2' }, b: { node: 'SW2', iface: 'p2' }, delayMs: 10 },
        ],
      },
      params: [
        { id: 'lacp.mode', label: L('协商模式', 'Negotiation mode'), kind: 'select', options: [{ value: 'active', label: L('主动', 'Active') }, { value: 'passive', label: L('被动', 'Passive') }], default: 'active', affects: L('主动端周期发送 LACPDU 发起协商；被动端只在收到 LACPDU 后响应。', 'Active side periodically sends LACPDUs; passive side only responds after receiving one.') },
      ],
      faults: [
        { id: 'fault.l2.down', label: L('移除成员链路 L2', 'Remove member link L2'), kind: 'link-down', target: 'L2', description: L('观察剩余成员继续转发。', 'Observe remaining member continue forwarding.') },
      ],
      script: [
        { at: 'start', action: 'lacp.negotiate', args: { link: 'L1' } },
        { at: 150, action: 'lacp.negotiate', args: { link: 'L2' } },
        { at: 350, action: 'lacp.hash', args: { links: ['L1', 'L2'], srcMac: '00:aa:00:00:00:01', dstMac: '00:bb:00:00:00:02' } },
        { at: 500, action: 'lacp.member', args: { link: 'L2', up: false } },
      ],
      steps: [
        {
          id: 'lacp.negotiating', title: L('协商状态与模式', 'Negotiation state and mode'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: '[[term:lacp.aggregation|链路聚合]]协商中，至少一端必须为主动模式才会发送 LACPDU。两端 Actor/Partner 信息一致并且状态位允许时，成员链路被选中进入聚合组。',
            en: 'During [[term:lacp.aggregation|link aggregation]] negotiation, at least one side must be active to send LACPDUs. When Actor/Partner information matches and state bits allow, the member link is selected into the aggregate.',
          },
          focus: [{ type: 'node', id: 'SW1' }, { type: 'link', id: 'L1' }],
          drawer: 'fsm',
        },
        {
          id: 'lacp.pdu', title: L('LACPDU 字段', 'LACPDU fields'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'LACPDU 是 Slow Protocols 帧（EtherType 0x8809），[[field:lacp.subtype|Subtype]]=0x01、[[field:lacp.version|Version]]=0x01；内含 Actor/Partner/Collector 信息 TLV 与终止 TLV，共 60 字节。通常长度：Actor 20、Partner 20、Collector 16、Terminator 2 字节。',
            en: 'LACPDU is a Slow Protocols frame (EtherType 0x8809) with [[field:lacp.subtype|Subtype]]=0x01 and [[field:lacp.version|Version]]=0x01; it carries Actor/Partner/Collector TLVs and a Terminator, 60 bytes total. Fixed TLV lengths: Actor 20, Partner 20, Collector 16, Terminator 2 bytes.',
          },
          focus: [{ type: 'link', id: 'L1' }, { type: 'field', id: 'lacp.actorState' }, { type: 'field', id: 'lacp.partnerSysMac' }],
          drawer: 'inspector',
          notes: { zh: '出处：IEEE 802.1AX。TLV 长度按标准编码核对。', en: 'Source: IEEE 802.1AX. TLV lengths checked against standard encoding.' },
        },
        {
          id: 'lacp.attached', title: L('成员加入并开始转发', 'Member attached and forwarding'),
          bind: { eventKind: 'proto.state', occurrence: 5 },
          body: {
            zh: '状态机从 Negotiating 进入 Attached，再到 Forwarding：同步（Synchronization）以及 Collecting/Distributing 位被置位。注意本状态机是教学抽象，IEEE 802.1AX 标准使用状态位而非此枚举。',
            en: 'The state machine moves from Negotiating to Attached, then Forwarding: Synchronization plus Collecting/Distributing bits are set. This state machine is a teaching abstraction; IEEE 802.1AX itself uses state bits, not this enum.',
          },
          focus: [{ type: 'state', machine: 'lacp.port:SW1:p1', state: 'Forwarding' }, { type: 'row', table: 'lacp.port', id: 'lacp.port:SW1:p1' }],
          drawer: 'fsm',
        },
        {
          id: 'lacp.hash', title: L('负载分担哈希', 'Load-sharing hash'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: '聚合组内多条成员链路可并行转发；将帧分配到哪条成员链路由本地哈希算法决定（如源/目的 MAC、IP、端口哈希）。IEEE 802.1AX 不规定具体哈希算法。',
            en: 'Member links in an aggregate forward in parallel; which member carries a frame is chosen by a local hash (e.g., src/dst MAC, IP, ports). IEEE 802.1AX does not mandate a specific hash algorithm.',
          },
          focus: [{ type: 'link', id: 'L1' }, { type: 'link', id: 'L2' }],
          drawer: 'tables',
        },
        {
          id: 'lacp.member-down', title: L('成员链路退出', 'Member link leaves'),
          bind: { eventKind: 'net.link', occurrence: 1 },
          body: {
            zh: 'L2 断开后对应端口 Detached，剩余成员链路 L1 继续转发，业务不中断（前提是带宽足够）。',
            en: 'When L2 fails its port becomes Detached; remaining member L1 keeps forwarding as long as capacity suffices.',
          },
          focus: [{ type: 'link', id: 'L2' }, { type: 'node', id: 'SW1' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['IEEE 802.1AX'],
    }),
  ],
};

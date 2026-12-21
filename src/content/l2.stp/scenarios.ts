import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const sw = (id: string, x: number, y: number, priority: number, ports: string[]) => ({
  id, kind: 'switch' as const, label: id, x, y, bridgePriority: priority,
  ifaces: ports.map((p) => ({ id: p, name: p, mtu: 1500 })),
});

export const chapter: ChapterModule = {
  meta: {
    id: 'l2.stp',
    title: L('STP / RSTP', 'STP / RSTP'),
    summary: L('根桥选举、端口角色与状态、BPDU 交互与链路故障后的收敛', 'Root election, port roles/states, BPDU exchange and failover convergence'),
  },
  scenarios: [
    defineScenario({
      id: 'stp.root-election',
      chapter: 'l2.stp',
      title: L('根桥选举与环网阻塞', 'Root election and loop blocking'),
      summary: L('三台交换机组成三角形，选举根桥、确定根端口/指定端口并把一个端口置为替代端口（丢弃）。', 'Three switches form a triangle; elect the root, assign root/designated ports and make one alternate (discarding).'),
      difficulty: 'standard',
      topology: {
        nodes: [
          sw('SW1', 360, 100, 4096, ['p1', 'p2', 'p3']),
          sw('SW2', 620, 320, 32768, ['p1', 'p2', 'p3']),
          sw('SW3', 200, 320, 32768, ['p1', 'p2', 'p3']),
          { id: 'H1', kind: 'host', label: 'H1', x: 620, y: 500, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.10', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [
          { id: 'L12', a: { node: 'SW1', iface: 'p1' }, b: { node: 'SW2', iface: 'p1' }, delayMs: 10, cost: 19 },
          { id: 'L13', a: { node: 'SW1', iface: 'p2' }, b: { node: 'SW3', iface: 'p1' }, delayMs: 10, cost: 19 },
          { id: 'L23', a: { node: 'SW2', iface: 'p2' }, b: { node: 'SW3', iface: 'p2' }, delayMs: 10, cost: 19 },
          { id: 'L-H1', a: { node: 'SW2', iface: 'p3' }, b: { node: 'H1', iface: 'eth0' }, delayMs: 10 },
        ],
      },
      params: [
        { id: 'stp.helloSeconds', label: L('Hello Time（秒）', 'Hello Time (s)'), kind: 'number', min: 1, max: 10, step: 1, default: 2, affects: L('BPDU 发送间隔；802.1D 默认 2 秒。', 'BPDU transmission interval; 802.1D default 2 s.') },
        { id: 'stp.maxAgeSeconds', label: L('Max Age（秒）', 'Max Age (s)'), kind: 'number', min: 6, max: 40, step: 1, default: 20, affects: L('BPDU 最大年龄；802.1D 默认 20 秒。', 'Maximum BPDU age; 802.1D default 20 s.') },
        { id: 'stp.forwardDelaySeconds', label: L('Forward Delay（秒）', 'Forward Delay (s)'), kind: 'number', min: 4, max: 30, step: 1, default: 15, affects: L('Listening/Learning 各等待时间；802.1D 默认 15 秒。', 'Listening/Learning delay each; 802.1D default 15 s.') },
        { id: 'stp.priority', label: L('默认桥优先级', 'Default bridge priority'), kind: 'number', min: 0, max: 61440, step: 4096, default: 32768, affects: L('桥优先级，数值越小越优先；默认 32768，步长 4096。', 'Bridge priority, lower wins; default 32768 in steps of 4096.') },
        { id: 'stp.rstp', label: L('使用 RSTP', 'Use RSTP'), kind: 'boolean', default: true, affects: L('关闭后使用 802.1D 的 Blocking/Listening/Learning/Forwarding 与 Forward Delay 计时器。', 'When off, use 802.1D Blocking/Listening/Learning/Forwarding with Forward Delay timers.') },
      ],
      faults: [
        { id: 'fault.l23.down', label: L('断开 SW2–SW3 链路', 'Bring SW2–SW3 link down'), kind: 'link-down', target: 'L23', description: L('触发 RSTP 重新收敛。', 'Trigger RSTP reconvergence.') },
        { id: 'fault.sw2.cost', label: L('SW1–SW2 开销改为 100', 'Set SW1–SW2 cost to 100'), kind: 'cost', target: 'L12', value: 100, description: L('改变路径开销影响根端口/指定端口选择。', 'Change path cost to affect root/designated port choice.') },
      ],
      script: [
        { at: 'start', action: 'stp.converge', args: {} },
        { at: 800, action: 'stp.failover', args: { link: 'L23' } },
      ],
      steps: [
        {
          id: 'stp.root', title: L('根桥选举', 'Root bridge election'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: '每台交换机用桥 ID（优先级 + MAC）比较，数值最小者成为 [[term:stp.root|根桥]]。SW1 优先级 4096 小于 SW2/SW3 的 32768，因此 SW1 当选根桥。',
            en: 'Switches compare bridge IDs (priority + MAC); the lowest becomes the [[term:stp.root|root bridge]]. SW1 priority 4096 beats SW2/SW3 at 32768, so SW1 is root.',
          },
          focus: [{ type: 'node', id: 'SW1' }, { type: 'row', table: 'stp.port', id: 'stp.port:SW1:p1' }],
          drawer: 'tables',
        },
        {
          id: 'stp.roles', title: L('端口角色：根端口与指定端口', 'Port roles: root and designated'),
          bind: { eventKind: 'proto.decision', occurrence: 4 },
          body: {
            zh: '非根桥到根桥开销最小的端口是根端口（Root）；每条链路上离根最近（到根开销最小，平局比桥 ID）的一端为指定端口（Designated）。SW1 到各链路两端均为指定端口。',
            en: 'On each non-root bridge the port with lowest cost to root is the Root port; on each LAN segment the bridge closest to root (ties by bridge ID) owns the Designated port. SW1 owns designated ports.',
          },
          focus: [{ type: 'row', table: 'stp.port', id: 'stp.port:SW2:p1' }, { type: 'row', table: 'stp.port', id: 'stp.port:SW3:p1' }],
          drawer: 'tables',
        },
        {
          id: 'stp.alternate', title: L('替代端口阻塞环路', 'Alternate port blocks the loop'),
          bind: { eventKind: 'proto.decision', occurrence: 9 },
          when: { fault: 'fault.l23.down', active: false },
          body: {
            zh: 'L23 两端中不是根端口的一端成为 Alternate 端口；RSTP 下状态为 Discarding（802.1D 为 Blocking），不转发用户帧，从而消除二层环路。',
            en: 'The end of L23 that is not a root port becomes an Alternate port; under RSTP its state is Discarding (Blocking in 802.1D), forwarding no user frames and thus breaking the L2 loop.',
          },
          focus: [{ type: 'link', id: 'L23' }, { type: 'row', table: 'stp.port', id: 'stp.port:SW3:p2' }],
          drawer: 'tables',
        },
        {
          id: 'stp.bpdu', title: L('配置 BPDU 字段', 'Configuration BPDU fields'),
          bind: { eventKind: 'app.recv', occurrence: 1 },
          body: {
            zh: '根桥周期发送 [[term:stp.bpdu|配置 BPDU]]：固定 35 字节，包含 [[field:bpdu.rootId|Root ID]]、[[field:bpdu.rootPathCost|Root Path Cost]]、[[field:bpdu.bridgeId|Bridge ID]]、[[field:bpdu.portId|Port ID]] 以及 [[field:bpdu.messageAge|Message Age]]/[[field:bpdu.maxAge|Max Age]]/[[field:bpdu.helloTime|Hello Time]]/[[field:bpdu.forwardDelay|Forward Delay]]。计时器字段以 1/256 秒为单位。',
            en: 'The root periodically sends a [[term:stp.bpdu|configuration BPDU]]: 35 bytes with [[field:bpdu.rootId|Root ID]], [[field:bpdu.rootPathCost|Root Path Cost]], [[field:bpdu.bridgeId|Bridge ID]], [[field:bpdu.portId|Port ID]], plus [[field:bpdu.messageAge|Message Age]]/[[field:bpdu.maxAge|Max Age]]/[[field:bpdu.helloTime|Hello Time]]/[[field:bpdu.forwardDelay|Forward Delay]]. Timer fields are in 1/256 s units.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'field', id: 'bpdu.rootId' }, { type: 'field', id: 'bpdu.helloTime' }, { type: 'field', id: 'bpdu.forwardDelay' }],
          drawer: 'inspector',
          notes: { zh: '出处：IEEE 802.1D；默认 Hello 2s、Max Age 20s、Forward Delay 15s。', en: 'Source: IEEE 802.1D; defaults Hello 2 s, Max Age 20 s, Forward Delay 15 s.' },
        },
        {
          id: 'stp.rstp-converge', title: L('RSTP 快速收敛', 'RSTP fast convergence'),
          bind: { eventKind: 'proto.state', occurrence: 14 },
          when: { param: 'stp.rstp', equals: true },
          body: {
            zh: '[[term:stp.rstp|RSTP]] 通过提议/同意机制让根端口和指定端口从 Discarding 经 Learning 到 Forwarding 快速迁移，不必等待两次 Forward Delay（各 15 秒）。',
            en: '[[term:stp.rstp|RSTP]] uses proposal/agreement so root/designated ports move from Discarding through Learning to Forwarding quickly, without waiting two Forward Delays (15 s each).',
          },
          focus: [{ type: 'state', machine: 'stp.port:SW1:p1', state: 'Forwarding' }, { type: 'node', id: 'SW1' }],
          drawer: 'fsm',
        },
        {
          id: 'stp.failover', title: L('链路故障重新收敛', 'Reconvergence after link failure'),
          bind: { eventKind: 'explain.marker', at: 800 },
          body: {
            zh: 'L23 断开后重新计算拓扑：SW3–SW2 的直连链路消失，原 Alternate 端口或备份路径被重新评估，生成树重新收敛。',
            en: 'After L23 goes down the topology is recomputed: the direct SW3–SW2 link is gone and the former alternate/backup path is re-evaluated, reconverging the spanning tree.',
          },
          focus: [{ type: 'link', id: 'L23' }, { type: 'node', id: 'SW2' }],
          drawer: 'fsm',
        },
      ],
      rfcRefs: ['IEEE 802.1D'],
    }),
  ],
};

import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l3.ipv4',
    title: L('IPv4', 'IPv4'),
    summary: L('首部字段、逐跳转发、TTL 递减、校验和重算、最长前缀匹配与分片（RFC 791 / 4632）', 'Header fields, hop-by-hop forwarding, TTL decrement, checksum recomputation, LPM and fragmentation (RFC 791 / 4632)'),
  },
  scenarios: [
    defineScenario({
      id: 'ipv4.hop-by-hop',
      chapter: 'l3.ipv4',
      title: L('逐跳转发与 TTL/校验和', 'Hop-by-hop forwarding with TTL and checksum'),
      summary: L('PC-A 经 R1、R2 访问 PC-B；观察每跳 TTL 减 1 并重算 IPv4 首部校验和。', 'PC-A reaches PC-B via R1 and R2; watch TTL decrement and IPv4 header checksum recomputation at each hop.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 80, y: 160, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.0.1', iface: 'eth0', metric: 0, source: 'static' }] } },
          { id: 'R1', kind: 'router', label: 'R1', x: 320, y: 160, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }, { prefix: '10.0.2.0/24', nextHop: '10.0.1.2', iface: 'eth1', metric: 1, source: 'static' }] } },
          { id: 'R2', kind: 'router', label: 'R2', x: 560, y: 160, routerId: '2.2.2.2', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:22:00:00:00:01', ip: '10.0.1.2', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:22:00:00:00:02', ip: '10.0.2.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.2.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }, { prefix: '10.0.0.0/24', nextHop: '10.0.1.1', iface: 'eth0', metric: 1, source: 'static' }] } },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 800, y: 160, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.2.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.2.1', iface: 'eth0', metric: 0, source: 'static' }] } },
        ],
        links: [
          { id: 'L1', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 20 },
          { id: 'L2', a: { node: 'R1', iface: 'eth1' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 },
          { id: 'L3', a: { node: 'R2', iface: 'eth1' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'ipv4.ttl', label: L('初始 TTL', 'Initial TTL'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('发送方设置 IPv4 TTL 初值；每跳至少减 1。', 'Initial IPv4 TTL set by sender; decremented at least 1 per hop.') },
      ],
      faults: [
        { id: 'fault.r1r2.loss', label: L('R1–R2 链路丢包（首包必丢）', 'R1–R2 link loss (first packet dropped)'), kind: 'loss', target: 'L2', value: 0.5, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 R1–R2 链路（L2）的报文；本场景中为 R1 请求下一跳 MAC 的 ARP 请求。', 'Deterministic first-packet loss: drop the first packet on the R1–R2 link (L2); here the ARP request resolving the next hop.') },
        { id: 'fault.ttl1', label: L('初始 TTL 改为 1', 'Set initial TTL to 1'), kind: 'param', target: 'ipv4.ttl', value: 1, description: L('触发首跳 TTL 超时。', 'Trigger TTL expiry at the first hop.') },
      ],
      script: [
        { at: 'start', action: 'ping', args: { from: 'PC-A', to: 'PC-B', count: 1 } },
      ],
      steps: [
        {
          id: 'ipv4.header', title: L('IPv4 固定首部 20 字节', '20-byte IPv4 fixed header'),
          bind: { eventKind: 'app.send', occurrence: 3 },
          body: {
            zh: 'IPv4 首部固定 20 字节：[[field:ipv4.version]]=4、[[field:ipv4.ihl]]=5（5×4=20 字节）、[[field:ipv4.dscp|DSCP]](6 位)+[[field:ipv4.ecn|ECN]](2 位) 对应原 ToS 字段、[[field:ipv4.totalLen]]、标识、标志与片偏移、[[field:ipv4.ttl]]、[[field:ipv4.proto]]、[[field:ipv4.checksum]]、源/目的地址。',
            en: 'The IPv4 fixed header is 20 bytes: [[field:ipv4.version|Version]]=4, [[field:ipv4.ihl|IHL]]=5 (5×4=20 bytes), [[field:ipv4.dscp|DSCP]](6 bits)+[[field:ipv4.ecn|ECN]](2 bits) split the former ToS field, [[field:ipv4.totalLen|Total Length]], Identification, Flags/Fragment Offset, [[field:ipv4.ttl|TTL]], [[field:ipv4.proto|Protocol]], [[field:ipv4.checksum|Header Checksum]], source and destination.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'ipv4.ihl' }, { type: 'field', id: 'ipv4.totalLen' }, { type: 'field', id: 'ipv4.checksum' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 791 §3.1；DSCP 定义见 RFC 2474 §3，ECN 字段见 RFC 3168 §5（原 ToS 的重新划分，不是与 RFC 791 冲突）。', en: 'Sources: RFC 791 §3.1; DSCP in RFC 2474 §3 and ECN in RFC 3168 §5 (re-partition of the former ToS, not a conflict with RFC 791).' },
        },
        {
          id: 'ipv4.first-hop', title: L('R1 查表并递减 TTL', 'R1 routes and decrements TTL'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          when: { param: 'ipv4.ttl', notEquals: 1 },
          body: {
            zh: 'R1 收到目的地址 10.0.2.2 的包，最长前缀匹配命中 10.0.2.0/24，下一跳 10.0.1.2。转发前 [[field:ipv4.ttl]] 从 64 减到 63，并重新计算 [[field:ipv4.checksum]]（首部校验和只覆盖 IPv4 首部，TTL 改变后必须重算）。',
            en: 'R1 receives a packet for 10.0.2.2; longest prefix match selects 10.0.2.0/24 with next hop 10.0.1.2. Before forwarding, [[field:ipv4.ttl|TTL]] drops from 64 to 63 and [[field:ipv4.checksum|Header Checksum]] is recomputed (the checksum covers only the IPv4 header, so TTL changes require recomputation).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'row', table: 'route', id: 'route:R1:10.0.2.0/24' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'field', id: 'ipv4.checksum' }],
          drawer: 'inspector',
        },
        {
          id: 'ipv4.second-hop', title: L('R2 再次转发', 'R2 forwards again'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.r1r2.loss', active: false },
          body: {
            zh: 'R2 命中直连路由 10.0.2.0/24，TTL 再减为 62，校验和再次重算，然后从 eth1 发往 PC-B。',
            en: 'R2 matches connected route 10.0.2.0/24, decrements TTL to 62, recomputes the checksum again and sends out eth1 to PC-B.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'link', id: 'L3' }, { type: 'field', id: 'ipv4.ttl' }],
          drawer: 'inspector',
        },
        {
          id: 'ipv4.recv', title: L('目的主机收到 Echo 请求', 'Destination receives Echo Request'),
          bind: { eventKind: 'app.recv', occurrence: 7 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.r1r2.loss', active: false },
          body: {
            zh: 'PC-B 发现 IPv4 目的地址是自己，交给本地 ICMP 处理并回送 Echo Reply。源/目的地址在转发过程中不变（无 NAT 时），变化的是 TTL 与首部校验和。',
            en: 'PC-B sees the destination address is local, hands the packet to ICMP and sends an Echo Reply. Source/destination addresses stay unchanged (without NAT); TTL and the header checksum are what change per hop.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'ipv4.proto' }, { type: 'field', id: 'ipv4.dst' }],
          drawer: 'inspector',
        },
        {
          id: 'ipv4.ttl-expired', title: L('TTL=1：R1 丢弃并回送超时', 'TTL=1: R1 drops and returns Time Exceeded'),
          bind: { eventKind: 'proto.decision', at: 60 },
          when: { param: 'ipv4.ttl', equals: 1 },
          body: {
            zh: '初始 [[field:ipv4.ttl]]=1 时，R1 在转发前把 TTL 减 1 变为 0，于是丢弃报文并回送 ICMP Time Exceeded（Type 11，Code 0）。报文不会继续到 R2/PC-B，也就不会出现第二跳转发和 Echo Reply。',
            en: 'With initial [[field:ipv4.ttl|TTL]]=1, R1 decrements TTL to 0 before forwarding, drops the packet and returns ICMP Time Exceeded (Type 11, Code 0). The packet never reaches R2/PC-B, so the second hop and Echo Reply do not occur.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 792（Time Exceeded）；路由器 TTL 到期处理见 RFC 1812 §5.3.1。', en: 'Sources: RFC 792 (Time Exceeded); router TTL expiry handling in RFC 1812 §5.3.1.' },
        },
        {
          id: 'ipv4.link-loss', title: L('中间链路丢包：首个 ARP 请求被丢弃', 'Intermediate link loss: first ARP request dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.r1r2.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：R1 为转发目的包向下一跳 R2 发出的 ARP 请求是 L2 上第一个报文，在链路上被丢弃（net.drop 原因 loss）；R1 无法完成下一跳 MAC 解析，转发停在 R1，因此没有 R2 转发和目的主机收包。',
            en: 'With the deterministic first-packet default (lossMode=first), R1\'s ARP request for next hop R2 is the first packet on L2 and is dropped (net.drop reason loss); R1 cannot resolve the next-hop MAC, forwarding stops at R1, and there is no R2 forwarding or destination receipt.',
          },
          focus: [{ type: 'link', id: 'L2' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 791 §3.1', 'RFC 2474 §3', 'RFC 3168 §5'],
    }),
    defineScenario({
      id: 'ipv4.lpm',
      chapter: 'l3.ipv4',
      title: L('最长前缀匹配', 'Longest prefix match'),
      summary: L('R1 路由表同时存在默认、/8、/16、/24 路由，对不同目的地址展示逐条比较并命中更长前缀。', 'R1 has default, /8, /16 and /24 routes; for different destinations show comparison and selection of the longest match.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 300, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.10', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.0.1', iface: 'eth0', metric: 0, source: 'static' }] } },
          { id: 'R1', kind: 'router', label: 'R1', x: 450, y: 300, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [
            { prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' },
            { prefix: '0.0.0.0/0', nextHop: '10.0.0.5', iface: 'eth0', metric: 10, source: 'static' },
            { prefix: '10.0.0.0/8', nextHop: '10.0.0.4', iface: 'eth0', metric: 20, source: 'static' },
            { prefix: '10.1.0.0/16', nextHop: '10.0.0.3', iface: 'eth0', metric: 30, source: 'static' },
            { prefix: '10.1.2.0/24', nextHop: '10.0.0.2', iface: 'eth0', metric: 40, source: 'static' },
          ] } },
          { id: 'S1', kind: 'switch', label: 'S1', x: 300, y: 440, ifaces: [{ id: 'p1', name: 'p1', mtu: 1500 }, { id: 'p2', name: 'p2', mtu: 1500 }, { id: 'p3', name: 'p3', mtu: 1500 }, { id: 'p4', name: 'p4', mtu: 1500 }, { id: 'p5', name: 'p5', mtu: 1500 }] },
          { id: 'N2', kind: 'host', label: 'NextHop .2', x: 100, y: 520, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:02:00:00:00:02', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'N3', kind: 'host', label: 'NextHop .3', x: 280, y: 520, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:03:00:00:00:03', ip: '10.0.0.3', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'N4', kind: 'host', label: 'NextHop .4', x: 460, y: 520, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:04:00:00:00:04', ip: '10.0.0.4', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'N5', kind: 'host', label: 'NextHop .5', x: 640, y: 520, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:05:00:00:00:05', ip: '10.0.0.5', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [
          { id: 'L-A', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'S1', iface: 'p1' }, delayMs: 10 },
          { id: 'L-R', a: { node: 'R1', iface: 'eth0' }, b: { node: 'S1', iface: 'p5' }, delayMs: 10 },
          { id: 'L-N2', a: { node: 'N2', iface: 'eth0' }, b: { node: 'S1', iface: 'p2' }, delayMs: 10 },
          { id: 'L-N3', a: { node: 'N3', iface: 'eth0' }, b: { node: 'S1', iface: 'p3' }, delayMs: 10 },
          { id: 'L-N4', a: { node: 'N4', iface: 'eth0' }, b: { node: 'S1', iface: 'p4' }, delayMs: 10 },
          { id: 'L-N5', a: { node: 'N5', iface: 'eth0' }, b: { node: 'S1', iface: 'p5' }, delayMs: 10 },
        ],
      },
      params: [
        { id: 'ipv4.ttl', label: L('初始 TTL', 'Initial TTL'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('初始 TTL。', 'Initial TTL.') },
      ],
      faults: [
        { id: 'fault.pc-a.route', label: L('L-A 链路丢包（首包必丢）', 'L-A link loss (first packet dropped)'), kind: 'loss', target: 'L-A', value: 0.3, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过接入链路 L-A 的报文；本场景中为 PC-A 解析默认下一跳的 ARP 请求。', 'Deterministic first-packet loss: drop the first packet on access link L-A; here PC-A\'s ARP request for the default next hop.') },
      ],
      script: [
        { at: 'start', action: 'ping', args: { from: 'PC-A', to: '10.1.2.9', count: 1 } },
        { at: 500, action: 'ping', args: { from: 'PC-A', to: '10.1.5.9', count: 1 } },
        { at: 1000, action: 'ping', args: { from: 'PC-A', to: '10.9.9.9', count: 1 } },
        { at: 1500, action: 'ping', args: { from: 'PC-A', to: '8.8.8.8', count: 1 } },
      ],
      steps: [
        {
          id: 'lpm.table', title: L('多条候选路由', 'Multiple candidate routes'),
          bind: { eventKind: 'table.insert', occurrence: 1 },
          body: {
            zh: 'R1 有 0.0.0.0/0、10.0.0.0/8、10.1.0.0/16、10.1.2.0/24 等路由。[[term:ipv4.lpm|最长前缀匹配]]逐一比较掩码长度，选择能覆盖目的地址的最长前缀，而不是按度量值选择。',
            en: 'R1 has 0.0.0.0/0, 10.0.0.0/8, 10.1.0.0/16, 10.1.2.0/24 etc. [[term:ipv4.lpm|Longest prefix match]] compares prefix lengths and selects the longest covering prefix, not the lowest metric.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'row', table: 'route', id: 'route:R1:10.1.2.0/24' }, { type: 'row', table: 'route', id: 'route:R1:10.1.0.0/16' }],
          drawer: 'tables',
          notes: { zh: '出处：CIDR 与聚合见 RFC 4632；IPv4 路由首部见 RFC 791 §3.1。', en: 'Sources: CIDR/aggregation in RFC 4632; IPv4 header in RFC 791 §3.1.' },
        },
        {
          id: 'lpm.match24', title: L('目的 10.1.2.9：命中 /24', 'Destination 10.1.2.9: /24 wins'),
          bind: { eventKind: 'proto.decision', at: 60 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.pc-a.route', active: false },
          body: {
            zh: '10.1.2.9 同时匹配 /8、/16、/24 和默认路由；最长的是 10.1.2.0/24，下一跳 10.0.0.2。',
            en: '10.1.2.9 matches /8, /16, /24 and the default route; the longest is 10.1.2.0/24 via next hop 10.0.0.2.',
          },
          focus: [{ type: 'row', table: 'route', id: 'route:R1:10.1.2.0/24' }, { type: 'node', id: 'N2' }],
          drawer: 'tables',
        },
        {
          id: 'lpm.match16', title: L('目的 10.1.5.9：命中 /16', 'Destination 10.1.5.9: /16 wins'),
          bind: { eventKind: 'proto.decision', at: 520 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.pc-a.route', active: false },
          body: {
            zh: '10.1.5.9 不匹配 /24，最长匹配变为 10.1.0.0/16，下一跳 10.0.0.3。',
            en: '10.1.5.9 does not match /24, so the longest match becomes 10.1.0.0/16 via 10.0.0.3.',
          },
          focus: [{ type: 'row', table: 'route', id: 'route:R1:10.1.0.0/16' }, { type: 'node', id: 'N3' }],
          drawer: 'tables',
        },
        {
          id: 'lpm.match8', title: L('目的 10.9.9.9：命中 /8', 'Destination 10.9.9.9: /8 wins'),
          bind: { eventKind: 'proto.decision', at: 1020 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.pc-a.route', active: false },
          body: {
            zh: '10.9.9.9 只匹配 /8（10.0.0.0/8）与默认路由，因此命中 10.0.0.0/8，下一跳 10.0.0.4。',
            en: '10.9.9.9 matches only /8 (10.0.0.0/8) and the default route, so 10.0.0.0/8 wins via 10.0.0.4.',
          },
          focus: [{ type: 'row', table: 'route', id: 'route:R1:10.0.0.0/8' }, { type: 'node', id: 'N4' }],
          drawer: 'tables',
        },
        {
          id: 'lpm.default', title: L('目的 8.8.8.8：命中默认路由', 'Destination 8.8.8.8: default route wins'),
          bind: { eventKind: 'proto.decision', at: 1520 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.pc-a.route', active: false },
          body: {
            zh: '8.8.8.8 不匹配任何更具体前缀，最后命中 0.0.0.0/0，下一跳 10.0.0.5。',
            en: '8.8.8.8 matches no more-specific prefix and falls back to 0.0.0.0/0 via 10.0.0.5.',
          },
          focus: [{ type: 'row', table: 'route', id: 'route:R1:0.0.0.0/0' }, { type: 'node', id: 'N5' }],
          drawer: 'tables',
        },
        {
          id: 'lpm.ttl-expired', title: L('TTL=1：在 R1 超时，无法到达下一跳', 'TTL=1: expires at R1 before next hop'),
          bind: { eventKind: 'proto.decision', at: 60 },
          when: { param: 'ipv4.ttl', equals: 1, fault: 'fault.pc-a.route', active: false },
          body: {
            zh: '初始 [[field:ipv4.ttl]]=1 时，R1 在转发前把 TTL 递减到 0 并丢弃报文，回送 ICMP Time Exceeded；因此所有探测都停在 R1，无法到达各路由的下一跳，本变体展示的是 TTL 超时处理而不是最长前缀匹配结果。',
            en: 'With initial [[field:ipv4.ttl|TTL]]=1, R1 decrements TTL to 0 before forwarding, drops the packet and returns ICMP Time Exceeded; all probes stop at R1 before reaching any next hop, so this variant illustrates TTL expiry rather than the longest-prefix results.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
        },
        {
          id: 'lpm.loss', title: L('接入链路丢包：首个 ARP 请求被丢弃', 'Access-link loss: first ARP request dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.pc-a.route', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 为解析默认下一跳 10.0.0.1 发出的首个 ARP 请求是 L-A 上第一个报文，被丢弃（net.drop 原因 loss）；首个探测因此无法到达 R1，也不会产生该探测的前缀匹配或 TTL 超时事件。',
            en: 'With the deterministic first-packet default (lossMode=first), PC-A\'s first ARP request resolving default next hop 10.0.0.1 is the first packet on L-A and is dropped (net.drop reason loss); the first probe never reaches R1, so it produces neither a prefix-match nor a TTL-expiry event.',
          },
          focus: [{ type: 'link', id: 'L-A' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 791 §3.1', 'RFC 4632'],
    }),
    defineScenario({
      id: 'ipv4.fragment',
      chapter: 'l3.ipv4',
      title: L('IPv4 分片', 'IPv4 fragmentation'),
      summary: L('大 UDP 报文在出口链路上按实际 MTU 与 8 字节倍数分片：设置 MF 与片偏移。', 'A large UDP datagram is fragmented on the egress link in multiples of 8 bytes according to its actual MTU: MF and fragment offset.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.0.1', iface: 'eth0', metric: 0, source: 'static' }] } },
          { id: 'R1', kind: 'router', label: 'R1', x: 400, y: 200, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '10.0.2.1', mask: '255.255.255.0', mtu: 600 }], init: { routes: [{ prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.2.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }] } },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 700, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.2.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.2.1', iface: 'eth0', metric: 0, source: 'static' }] } },
        ],
        links: [
          { id: 'L1', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 20, mtu: 1500 },
          { id: 'L2', a: { node: 'R1', iface: 'eth1' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 20, mtu: 600 },
        ],
      },
      params: [
        { id: 'ipv4.ttl', label: L('初始 TTL', 'Initial TTL'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('初始 TTL。', 'Initial TTL.') },
      ],
      faults: [
        { id: 'fault.mtu400', label: L('R1–PC-B MTU 改为 400', 'Set R1–PC-B MTU to 400'), kind: 'mtu', target: 'L2', value: 400, description: L('产生更多分片。', 'Produce more fragments.') },
        { id: 'fault.loss', label: L('L2 链路丢包（首包必丢）', 'L2 link loss (first packet dropped)'), kind: 'loss', target: 'L2', value: 0.3, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 R1–PC-B 链路（L2）的报文；本场景中为 R1 解析 PC-B 的 ARP 请求。', 'Deterministic first-packet loss: drop the first packet on the R1–PC-B link (L2); here R1\'s ARP request for PC-B.') },
      ],
      script: [
        { at: 'start', action: 'udp.send', args: { from: 'PC-A', to: 'PC-B', srcPort: 50000, dstPort: 9, payload: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } },
      ],
      steps: [
        {
          id: 'frag.in', title: L('大报文进入路由器', 'Large packet enters router'),
          bind: { eventKind: 'net.rx', occurrence: 3 },
          body: {
            zh: 'PC-A 发出 UDP 载荷，使 IPv4 总长度超过出口 MTU（当前 [[mtu:L2]]）。入接口 L1 MTU 1500 可正常接收；R1 转发前要比较出接口 MTU。',
            en: 'PC-A sends a UDP payload making the IPv4 total length exceed the egress MTU (currently [[mtu:L2]]). Ingress L1 (MTU 1500) accepts it; R1 must compare egress MTU before forwarding.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'link', id: 'L2' }, { type: 'field', id: 'ipv4.totalLen' }],
          drawer: 'inspector',
        },
        {
          id: 'frag.split', title: L('按 8 字节倍数切分', 'Split in multiples of 8 bytes'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          when: { param: 'ipv4.ttl', notEquals: 1 },
          body: {
            zh: '当前出口 MTU=[[mtu:L2]]、首部 20 字节，最大分片载荷 = floor((MTU-20)/8)×8 = [[fragmax:L2]] 字节。第一个分片 [[field:ipv4.fragOffset]]=0 且 [[field:ipv4.flags]] MF=1；后续分片携带偏移（单位 8 字节）并清除 MF。DF=1 时禁止分片，会丢弃并回 ICMP 需分片错误。当前初始 TTL=[[param:ipv4.ttl]]；若 TTL 不足（首跳减为 0），报文会在路由器先因超时被丢弃，不进入分片。',
            en: 'With current egress MTU=[[mtu:L2]] and a 20-byte header, max fragment payload = floor((MTU-20)/8)×8 = [[fragmax:L2]] bytes. The first fragment has [[field:ipv4.fragOffset|fragment offset]]=0 and [[field:ipv4.flags|flags]] MF=1; later fragments carry offsets in 8-byte units and clear MF. With DF=1 fragmentation is forbidden: drop and send ICMP Fragmentation Needed. Current initial TTL=[[param:ipv4.ttl]]; if TTL is too low (decrements to 0 on the first hop), the router drops it for Time Exceeded before fragmentation.',
          },
          focus: [{ type: 'field', id: 'ipv4.flags' }, { type: 'field', id: 'ipv4.fragOffset' }, { type: 'field', id: 'ipv4.checksum' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 791 §3.1（Flags: 保留/DF/MF；Fragment Offset 13 位，单位 8 字节）；PMTUD 见 RFC 1191。', en: 'Sources: RFC 791 §3.1 (Flags: Reserved/DF/MF; 13-bit Fragment Offset in 8-byte units); PMTUD in RFC 1191.' },
        },
        {
          id: 'frag.tx', title: L('各分片独立封装转发', 'Each fragment forwarded independently'),
          bind: { eventKind: 'net.tx', occurrence: 6 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.loss', active: false },
          body: {
            zh: '每个分片都是独立 IP 数据报，有各自的 [[field:ipv4.totalLen]]、[[field:ipv4.checksum]]、MF 与偏移；真实切分时只有第一个分片携带 UDP 首部（8 字节）和开头数据，后续分片只携带剩余的 UDP 数据字节，不再包含传输层首部。重组只在最终目的主机进行。',
            en: 'Each fragment is an independent IP datagram with its own [[field:ipv4.totalLen|Total Length]], [[field:ipv4.checksum|checksum]], MF and offset; in the real split only the first fragment carries the UDP header (8 bytes) plus initial data, while later fragments carry only the remaining UDP data bytes without a transport header. Reassembly happens only at the final destination host.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.flags' }, { type: 'link', id: 'L2' }],
          drawer: 'inspector',
        },
        {
          id: 'frag.recv', title: L('目的主机收到分片并重组', 'Destination reassembles fragments'),
          bind: { eventKind: 'proto.decision', at: 120 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.loss', active: false },
          body: {
            zh: 'PC-B 按［源地址、目的地址、标识、协议］归类分片，根据偏移与 MF 拼回 1268 字节的 IPv4 载荷（UDP 首部 + 1260 字节数据）；只有收齐连续片段后才重组完成，并向上层只交付一次 UDP 报文。任一关键分片丢失都会导致重组失败。',
            en: 'PC-B groups fragments by (source, destination, Identification, protocol), then reassembles the 1268-byte IPv4 payload (UDP header + 1260 bytes of data) using offset and MF; only after all contiguous pieces arrive is the datagram delivered once to UDP. A lost key fragment causes reassembly to fail.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'ipv4.id' }],
          drawer: 'inspector',
        },
        {
          id: 'frag.ttl-expired', title: L('TTL=1：首跳超时，不发生分片', 'TTL=1: expires on first hop; no fragmentation'),
          bind: { eventKind: 'proto.decision', at: 60 },
          when: { param: 'ipv4.ttl', equals: 1 },
          body: {
            zh: '初始 [[field:ipv4.ttl]]=1 时，R1 在转发/分片前先将 TTL 减为 0，丢弃报文并回送 ICMP Time Exceeded（Type 11）；因此没有分片发出，也没有目的主机重组。',
            en: 'With initial [[field:ipv4.ttl|TTL]]=1, R1 decrements TTL to 0 before forwarding/fragmenting, drops the packet and returns ICMP Time Exceeded (Type 11); no fragments are sent and no destination reassembly occurs.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'link', id: 'L2' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 792（Time Exceeded）；分片规则与 DF 见 RFC 791 §3.1/§3.2。', en: 'Sources: RFC 792 (Time Exceeded); fragmentation rules and DF in RFC 791 §3.1/§3.2.' },
        },
        {
          id: 'frag.loss', title: L('分片链路丢包：首个 ARP 请求被丢弃', 'Fragment link loss: first ARP request dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：R1 为把分片发往 PC-B 而发出的 ARP 请求是 L2 上第一个报文，被丢弃（net.drop 原因 loss）；R1 无法解析 PC-B 的 MAC，已计算好的分片不会发出，目的主机也没有可重组的片段。',
            en: 'With the deterministic first-packet default (lossMode=first), R1\'s ARP request for PC-B is the first packet on L2 and is dropped (net.drop reason loss); R1 cannot resolve PC-B\'s MAC, the computed fragments are never sent, and the destination has nothing to reassemble.',
          },
          focus: [{ type: 'link', id: 'L2' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 791 §3.1', 'RFC 1191'],
    }),
  ],
};

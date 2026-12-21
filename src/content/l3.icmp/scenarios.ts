import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const baseTopology = {
  nodes: [
    { id: 'PC-A', kind: 'host' as const, label: 'PC-A', x: 80, y: 180, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.0.1', iface: 'eth0', metric: 0, source: 'static' }] } },
    { id: 'R1', kind: 'router' as const, label: 'R1', x: 320, y: 180, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }, { prefix: '10.0.2.0/24', nextHop: '10.0.1.2', iface: 'eth1', metric: 1, source: 'static' }] } },
    { id: 'R2', kind: 'router' as const, label: 'R2', x: 560, y: 180, routerId: '2.2.2.2', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:22:00:00:00:01', ip: '10.0.1.2', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:22:00:00:00:02', ip: '10.0.2.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.2.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }, { prefix: '10.0.0.0/24', nextHop: '10.0.1.1', iface: 'eth0', metric: 1, source: 'static' }] } },
    { id: 'PC-B', kind: 'host' as const, label: 'PC-B', x: 800, y: 180, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.2.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.2.1', iface: 'eth0', metric: 0, source: 'static' }] } },
  ],
  links: [
    { id: 'L1', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 20 },
    { id: 'L2', a: { node: 'R1', iface: 'eth1' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 },
    { id: 'L3', a: { node: 'R2', iface: 'eth1' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 20 },
  ],
};

export const chapter: ChapterModule = {
  meta: {
    id: 'l3.icmp',
    title: L('ICMP 与 ping / traceroute', 'ICMP, ping & traceroute'),
    summary: L('Echo 请求/应答、目的不可达与超时报文（RFC 792 / 1812）', 'Echo request/reply, Destination Unreachable and Time Exceeded (RFC 792 / 1812)'),
  },
  scenarios: [
    defineScenario({
      id: 'icmp.ping',
      chapter: 'l3.icmp',
      title: L('ping：Echo 请求与应答', 'ping: Echo request and reply'),
      summary: L('ICMP Echo Request(Type 8)/Reply(Type 0) 的字段与往返过程。', 'ICMP Echo Request (Type 8) / Reply (Type 0) fields and round trip.'),
      difficulty: 'basic',
      topology: baseTopology,
      params: [
        { id: 'ipv4.ttl', label: L('TTL 初值', 'Initial TTL'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('ping 报文 IPv4 TTL 初值。', 'Initial IPv4 TTL for ping packets.') },
        { id: 'ping.size', label: L('ICMP 载荷大小（字节）', 'ICMP payload size (bytes)'), kind: 'number', min: 0, max: 32, step: 4, default: 32, affects: L('Echo 数据部分长度（本演示上限 32 字节）。', 'Echo data length (capped at 32 bytes in this demo).') },
      ],
      faults: [
        { id: 'fault.drop', label: L('L2 链路丢包（首包必丢）', 'L2 link loss (first packet dropped)'), kind: 'loss', target: 'L2', value: 0.2, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 R1–R2 链路（L2）的报文；本场景中为 R1 转发 Echo 请求前的下一跳 ARP 请求。', 'Deterministic first-packet loss: drop the first packet on the R1–R2 link (L2); here R1\'s next-hop ARP request before forwarding the Echo Request.') },
      ],
      script: [
        { at: 'start', action: 'ping', args: { from: 'PC-A', to: 'PC-B', count: 2 } },
      ],
      steps: [
        {
          id: 'echo.req', title: L('Echo 请求（Type 8）', 'Echo Request (Type 8)'),
          bind: { eventKind: 'app.send', occurrence: 3 },
          body: {
            zh: 'ping 构造 ICMP Echo 请求：[[field:icmp.type]]=8、[[field:icmp.code]]=0、[[field:icmp.checksum]] 覆盖整个 ICMP 报文、[[field:icmp.rest]] 中 16 位 Identifier + 16 位 Sequence 用于匹配请求与应答。',
            en: 'ping builds an ICMP Echo Request: [[field:icmp.type|Type]]=8, [[field:icmp.code|Code]]=0, [[field:icmp.checksum|Checksum]] over the whole ICMP message, and [[field:icmp.rest|Rest of Header]] holds a 16-bit Identifier + 16-bit Sequence to match replies.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'icmp.type' }, { type: 'field', id: 'icmp.checksum' }, { type: 'field', id: 'icmp.rest' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 792（Echo or Echo Reply Message）。ICMP 封装在 IPv4 协议号 1 中。', en: 'Source: RFC 792 (Echo or Echo Reply Message). ICMP is carried in IPv4 protocol number 1.' },
        },
        {
          id: 'echo.route', title: L('逐跳到达目的主机', 'Hop-by-hop to destination'),
          bind: { eventKind: 'net.rx', occurrence: 9 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.drop', active: false },
          body: {
            zh: 'Echo 请求经过 R1、R2 转发，TTL 每跳递减；到达 PC-B 时目的 IP 匹配本机接口。',
            en: 'The Echo Request is forwarded by R1 and R2 with TTL decremented per hop; at PC-B the destination IP matches a local interface.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'node', id: 'R2' }, { type: 'field', id: 'ipv4.ttl' }],
          drawer: 'inspector',
        },
        {
          id: 'echo.rep', title: L('Echo 应答（Type 0）', 'Echo Reply (Type 0)'),
          bind: { eventKind: 'app.send', occurrence: 8 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.drop', active: false },
          body: {
            zh: 'PC-B 生成 Echo Reply：[[field:icmp.type]]=0、Code=0，原样带回 Identifier/Sequence 与数据，源/目的 IP 对调。',
            en: 'PC-B generates an Echo Reply: [[field:icmp.type|Type]]=0, Code=0, echoing Identifier/Sequence and data, with source/destination IP swapped.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'icmp.type' }, { type: 'field', id: 'icmp.rest' }],
          drawer: 'inspector',
        },
        {
          id: 'echo.recv', title: L('发起方收到 Echo 应答', 'Initiator receives Echo Reply'),
          bind: { eventKind: 'app.recv', occurrence: 8 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.drop', active: false },
          body: {
            zh: 'PC-A 收到 Type 0，凭 Identifier/Sequence 匹配到发出的请求，计算往返时间。第二次 ping（Sequence=2）重复同一过程。',
            en: 'PC-A receives Type 0, matches it by Identifier/Sequence and computes RTT. The second ping (Sequence=2) repeats the same exchange.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
        },
        {
          id: 'echo.ttl-expired', title: L('TTL=1：R1 返回超时', 'TTL=1: R1 returns Time Exceeded'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          when: { param: 'ipv4.ttl', equals: 1 },
          body: {
            zh: '初始 [[field:ipv4.ttl]]=1 时，Echo Request 到 R1 后被减去 1 变为 0；R1 丢弃报文并回送 ICMP Time Exceeded（[[term:icmp.time-exceeded|Type 11]]，Code 0），PC-A 收不到 Echo Reply，ping 失败。',
            en: 'With initial [[field:ipv4.ttl|TTL]]=1, the Echo Request reaches R1 where TTL is decremented to 0; R1 drops it and returns ICMP Time Exceeded ([[term:icmp.time-exceeded|Type 11]], Code 0), so PC-A gets no Echo Reply and ping fails.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 792（Time Exceeded）；路由器 TTL 到期处理见 RFC 1812 §5.3.1。', en: 'Sources: RFC 792 (Time Exceeded); router TTL expiry handling in RFC 1812 §5.3.1.' },
        },
        {
          id: 'echo.ttl-loss-inactive', title: L('TTL=1 与 L2 丢包同时启用：在 R1 已超时', 'TTL=1 with L2 loss enabled: expires at R1'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { param: 'ipv4.ttl', equals: 1, fault: 'fault.drop', active: true },
          body: {
            zh: '即使同时开启 L2 丢包故障，初始 [[field:ipv4.ttl]]=1 的报文在 R1 转发前就已把 TTL 减为 0 并被丢弃，根本不会进入 R1–R2 链路；因此 L2 丢包故障在本组合中没有生效，这里的 net.drop 事件是 R1 的 TTL 超时丢弃（reason=ttl-expired），不是链路丢包。',
            en: 'Even with the L2 loss fault enabled, a packet with initial [[field:ipv4.ttl|TTL]]=1 is dropped at R1 after TTL is decremented to 0 before forwarding and never reaches the R1–R2 link; the L2 loss fault has no effect in this combination, and the net.drop event here is R1\'s TTL expiry drop (reason=ttl-expired), not link loss.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
        },
        {
          id: 'echo.loss', title: L('链路丢包：首个下一跳 ARP 请求被丢弃', 'Link loss: first next-hop ARP request dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { param: 'ipv4.ttl', notEquals: 1, fault: 'fault.drop', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：R1 为转发首个 Echo Request 向 R2 解析下一跳 MAC 时发出的 ARP 请求是 L2 上第一个报文，被丢弃（net.drop 原因 loss）；首个 Echo 请求无法完成下一跳封装并发往 R2/PC-B。若 TTL=1，报文在 R1 已超时，不会进入 L2 丢包路径。',
            en: 'With the deterministic first-packet default (lossMode=first), R1\'s ARP request resolving next hop R2 for the first Echo Request is the first packet on L2 and is dropped (net.drop reason loss); the first Echo Request cannot be encapsulated toward R2/PC-B. With TTL=1 the packet already expires at R1 and never enters the L2 loss path.',
          },
          focus: [{ type: 'link', id: 'L2' }, { type: 'node', id: 'R2' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 792', 'RFC 791 §3.1'],
    }),
    defineScenario({
      id: 'icmp.traceroute',
      chapter: 'l3.icmp',
      title: L('traceroute：递增 TTL', 'traceroute: incremental TTL'),
      summary: L('发送 TTL=1,2,3... 的探测包，路由器以 ICMP Time Exceeded（Type 11）暴露自己，直到目的主机回应。', 'Probe with TTL=1,2,3...; each router reveals itself with ICMP Time Exceeded (Type 11) until the destination answers.'),
      difficulty: 'standard',
      topology: baseTopology,
      params: [
        { id: 'traceroute.maxHops', label: L('最大跳数', 'Max hops'), kind: 'number', min: 1, max: 8, step: 1, default: 4, affects: L('最多发送多少个递增 TTL 的探测。', 'How many incremental-TTL probes to send.') },
      ],
      faults: [
        { id: 'fault.r2.down', label: L('断开 R1–R2 链路', 'Bring R1–R2 down'), kind: 'link-down', target: 'L2', description: L('观察 traceroute 在 R1 后中断。', 'Observe traceroute stop after R1.') },
      ],
      script: [
        { at: 'start', action: 'traceroute', args: { from: 'PC-A', to: 'PC-B', maxHops: 4 } },
      ],
      steps: [
        {
          id: 'tr.probe1', title: L('TTL=1：R1 返回超时', 'TTL=1: R1 returns Time Exceeded'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          body: {
            zh: '第一跳探测包 TTL=1。R1 收到后按规则先减 1 变为 0，丢弃报文并回送 ICMP Time Exceeded（[[term:icmp.time-exceeded|Type 11]]，Code 0），源地址即 R1 接口 IP。',
            en: 'The first probe has TTL=1. R1 decrements it to 0, drops the packet and returns ICMP Time Exceeded ([[term:icmp.time-exceeded|Type 11]], Code 0); its source address identifies R1.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv4.ttl' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 792 Time Exceeded；路由器对 TTL 到期的处理见 RFC 1812 §5.3.1。', en: 'Sources: RFC 792 Time Exceeded; router TTL expiry handling in RFC 1812 §5.3.1.' },
        },
        {
          id: 'tr.probe2', title: L('TTL=2：R2 返回超时', 'TTL=2: R2 returns Time Exceeded'),
          bind: { eventKind: 'net.drop', occurrence: 2 },
          when: { fault: 'fault.r2.down', active: false },
          body: {
            zh: 'TTL=2 的探测包经 R1 转发（TTL 1）、到 R2 减为 0 被丢弃，R2 发回 Type 11，从而暴露第二跳地址。',
            en: 'The TTL=2 probe is forwarded by R1 (TTL 1) and expires at R2 (TTL 0), which returns Type 11, revealing the second hop.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'field', id: 'ipv4.ttl' }],
          drawer: 'inspector',
        },
        {
          id: 'tr.dest', title: L('TTL 足够到达目的：Echo Reply', 'TTL large enough: Echo Reply'),
          bind: { eventKind: 'app.recv', occurrence: 10 },
          when: { fault: 'fault.r2.down', active: false },
          body: {
            zh: '当 TTL 足够大时探测包到达 PC-B，PC-B 返回 Echo Reply（Type 0），traceroute 结束并得到整条路径。',
            en: 'When TTL is large enough the probe reaches PC-B, which returns Echo Reply (Type 0); traceroute finishes with the full path.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
        },
        {
          id: 'tr.link-down', title: L('R1–R2 断开：后续探测在 R1 被丢弃', 'R1–R2 down: later probes dropped at R1'),
          bind: { eventKind: 'net.drop', occurrence: 2 },
          when: { fault: 'fault.r2.down', active: true },
          body: {
            zh: 'TTL=2 的探测包到达 R1 后需要从 R1–R2 链路转发，但该链路已断开，报文在 R1 出接口被丢弃（link-down），R2 不会返回 Time Exceeded；后续 TTL=3/4 探测同样被丢弃，traceroute 无法继续发现后面的跳。',
            en: 'The TTL=2 probe reaches R1 but would need the R1–R2 link, which is down, so the packet is dropped at R1 egress (link-down) and R2 never returns Time Exceeded; later TTL=3/4 probes are dropped likewise, so traceroute cannot discover further hops.',
          },
          focus: [{ type: 'link', id: 'L2' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 792', 'RFC 1812 §5.3.1'],
    }),
    defineScenario({
      id: 'icmp.unreachable',
      chapter: 'l3.icmp',
      title: L('目的不可达', 'Destination Unreachable'),
      summary: L('无路由与端口不可达都通过 ICMP Type 3 不同 Code 报告。', 'No route and port unreachable are reported via ICMP Type 3 with different Codes.'),
      difficulty: 'standard',
      topology: baseTopology,
      params: [],
      faults: [
        { id: 'fault.r1r2.down', label: L('断开 R1–R2 链路', 'Bring R1–R2 down'), kind: 'link-down', target: 'L2', description: L('使 R1 无路由可达 10.0.2.0/24。', 'Makes 10.0.2.0/24 unreachable at R1.') },
      ],
      script: [
        { at: 'start', action: 'ping', args: { from: 'PC-A', to: '10.99.99.99', count: 1 } },
        { at: 500, action: 'icmp.unreachable', args: { from: 'R1', to: 'PC-A', code: 3 } },
      ],
      steps: [
        {
          id: 'unreach.net', title: L('Type 3 Code 0：网络不可达', 'Type 3 Code 0: network unreachable'),
          bind: { eventKind: 'app.recv', occurrence: 2 },
          body: {
            zh: 'PC-A ping 10.99.99.99；R1 路由表无匹配项，丢弃原包并回送 ICMP [[term:icmp.unreachable|目的不可达]]：[[field:icmp.type]]=3、[[field:icmp.code]]=0（net unreachable），数据部分带回原 IP 首部与至少 8 字节载荷。',
            en: 'PC-A pings 10.99.99.99; R1 has no matching route, drops the packet and returns ICMP [[term:icmp.unreachable|Destination Unreachable]]: [[field:icmp.type|Type]]=3, [[field:icmp.code|Code]]=0 (net unreachable), carrying the original IP header plus at least 8 bytes of payload.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'icmp.type' }, { type: 'field', id: 'icmp.code' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 792 Destination Unreachable（Code 0 net、1 host、3 port、4 fragmentation needed and DF set）。', en: 'Source: RFC 792 Destination Unreachable (Code 0 net, 1 host, 3 port, 4 fragmentation needed and DF set).' },
        },
        {
          id: 'unreach.port', title: L('Type 3 Code 3：端口不可达', 'Type 3 Code 3: port unreachable'),
          bind: { eventKind: 'app.recv', occurrence: 3 },
          body: {
            zh: '当 IP 可达但目标传输层端口无人监听时，目的主机会发 Code 3（port unreachable）。本场景 R1 注入一个 Code 3 示例，展示同一 Type 3 下 Code 字段的区别。',
            en: 'When the host is reachable but no transport port listens, the destination sends Code 3 (port unreachable). This scenario injects a Code 3 example from R1 to show the Code field distinction within Type 3.',
          },
          focus: [{ type: 'field', id: 'icmp.code' }, { type: 'field', id: 'icmp.type' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 792', 'RFC 1812 §4.3.3.1'],
    }),
  ],
};

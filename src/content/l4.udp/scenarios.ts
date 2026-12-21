import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l4.udp',
    title: L('UDP', 'UDP'),
    summary: L('8 字节首部、无连接语义、端口分用与伪首部校验和（RFC 768）', '8-byte header, connectionless semantics, port demultiplexing and pseudo-header checksum (RFC 768)'),
  },
  scenarios: [
    defineScenario({
      id: 'udp.ports-checksum',
      chapter: 'l4.udp',
      title: L('UDP 报文与端口分用', 'UDP datagram and port demultiplexing'),
      summary: L('观察 UDP 首部 8 字节字段、校验和计算与按目的端口上送。', 'Observe the 8-byte UDP header, checksum calculation and demultiplexing by destination port.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 140, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 560, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [{ id: 'L-AB', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 30 }],
      },
      params: [
        { id: 'ipv4.ttl', label: L('TTL 初值', 'Initial TTL'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('外层 IPv4 TTL 初值。', 'Outer IPv4 initial TTL.') },
      ],
      faults: [
        { id: 'fault.link.loss', label: L('L-AB 链路丢包（首包必丢）', 'L-AB link loss (first packet dropped)'), kind: 'loss', target: 'L-AB', value: 0.3, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L-AB 的 ARP 请求，后续重试报文正常通过；UDP 自身不重传。', 'Deterministic first-packet loss: drop the first ARP request on L-AB and pass later retries; UDP itself does not retransmit.') },
      ],
      script: [
        { at: 'start', action: 'udp.send', args: { from: 'PC-A', to: 'PC-B', srcPort: 50000, dstPort: 53, payload: 'hopwise' } },
        { at: 400, action: 'udp.send', args: { from: 'PC-A', to: 'PC-B', srcPort: 50001, dstPort: 161, payload: 'snmp' } },
      ],
      steps: [
        {
          id: 'udp.header', title: L('UDP 首部 8 字节', '8-byte UDP header'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'UDP 首部仅 8 字节：[[field:udp.srcPort]]、[[field:udp.dstPort]]、[[field:udp.length]]（首部+数据总字节数，最小 8）和 [[field:udp.checksum]]。它不提供连接、确认、重传或拥塞控制。',
            en: 'The UDP header is only 8 bytes: [[field:udp.srcPort|Source Port]], [[field:udp.dstPort|Destination Port]], [[field:udp.length|Length]] (header + data, minimum 8) and [[field:udp.checksum|Checksum]]. It provides no connection, acknowledgment, retransmission or congestion control.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'udp.srcPort' }, { type: 'field', id: 'udp.dstPort' }, { type: 'field', id: 'udp.length' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 768（User Datagram Protocol）。长度字段最小值为 8。', en: 'Source: RFC 768 (User Datagram Protocol). The length field minimum is 8.' },
        },
        {
          id: 'udp.checksum', title: L('伪首部校验和', 'Pseudo-header checksum'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'UDP 校验和覆盖 IPv4 伪首部（源 IP、目的 IP、0、协议 17、UDP 长度）、UDP 首部与数据。发送方计算结果为 0 时按 RFC 768 发送全 1（0xFFFF）；接收端看到 0 表示未计算校验和。',
            en: 'The UDP checksum covers the IPv4 pseudo-header (src IP, dst IP, 0, protocol 17, UDP length), UDP header and data. If the computed value is zero, RFC 768 requires transmitting all ones (0xFFFF); a received zero means no checksum was generated.',
          },
          focus: [{ type: 'field', id: 'udp.checksum' }, { type: 'link', id: 'L-AB' }],
          drawer: 'inspector',
        },
        {
          id: 'udp.loss', title: L('链路丢包：首个 ARP 请求被丢弃', 'Link loss: first ARP request dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 发出的首个 ARP 请求（arp-req-1，oper=1、tpa=10.0.0.2）是 L-AB 上第一个报文，在链路上被丢弃（net.drop 原因 loss）。PC-B 没收到请求，不学习发送方也不回 ARP 应答，PC-A 的 ARP 缓存也不会写入 10.0.0.2。PC-A 随后重发 ARP 请求（arp-req-2），PC-B 收到并回 ARP 应答；之后 PC-A 发出两个 UDP 数据报（50000→53、50001→161）并送达 PC-B。这里丢的是 ARP 请求，不是 UDP 数据报；UDP 自身不重传。',
            en: 'With the deterministic first-packet default (lossMode=first), the first ARP request from PC-A (arp-req-1, oper=1, tpa=10.0.0.2) is the first packet on L-AB and is dropped (net.drop reason loss). PC-B receives no request, learns nothing and sends no ARP reply, and PC-A does not install 10.0.0.2 in its ARP cache. PC-A later retransmits an ARP request (arp-req-2); PC-B receives it and replies, after which PC-A sends two UDP datagrams (50000→53, 50001→161) that reach PC-B. The dropped packet is the ARP request, not a UDP datagram; UDP itself does not retransmit.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 826（ARP 报文格式；未规定重传定时器）、RFC 768（UDP 不提供重传）。', en: 'Sources: RFC 826 (ARP packet format; no retransmission timer specified), RFC 768 (UDP provides no retransmission).' },
        },
        {
          id: 'udp.demux', title: L('按目的端口分用', 'Demultiplex by destination port'),
          bind: { eventKind: 'app.recv', occurrence: 1 },
          body: {
            zh: '目的主机根据 IPv4 Protocol=17 交给 UDP，再按 [[field:udp.dstPort]] 分用给对应应用（如 53 为 DNS，161 为 SNMP）。同一端口可被多个进程通过地址/端口复用共享。',
            en: 'The destination host uses IPv4 Protocol=17 to reach UDP, then demultiplexes by [[field:udp.dstPort|destination port]] to the application (e.g., 53 DNS, 161 SNMP). A port can be shared via address/port multiplexing.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'udp.dstPort' }],
          drawer: 'inspector',
        },
        {
          id: 'udp.ip-frag', title: L('分片由 IP 层承担', 'Fragmentation delegated to IP'),
          bind: { eventKind: 'app.recv', occurrence: 2 },
          body: {
            zh: 'UDP 自身没有分片机制；超过路径 MTU 的 UDP 数据报由 IPv4 分片（见 IPv4 章节）或由应用选择合适报文大小。',
            en: 'UDP has no fragmentation mechanism of its own; oversized UDP datagrams are fragmented by IPv4 (see the IPv4 chapter) or the application chooses an appropriate message size.',
          },
          focus: [{ type: 'field', id: 'ipv4.flags' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 768', 'RFC 791 §3.1', 'RFC 826'],
    }),
  ],
};

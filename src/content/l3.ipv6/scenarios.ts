import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l3.ipv6',
    title: L('IPv6', 'IPv6'),
    summary: L('IPv6 基本首部、邻居发现（ND）、SLAAC 与 Hop Limit 递减（RFC 8200 / 4861 / 4862）', 'IPv6 base header, Neighbor Discovery, SLAAC and Hop Limit decrement (RFC 8200 / 4861 / 4862)'),
  },
  scenarios: [
    defineScenario({
      id: 'ipv6.nd',
      chapter: 'l3.ipv6',
      title: L('邻居发现 NS/NA 取代 ARP', 'Neighbor Discovery NS/NA replaces ARP'),
      summary: L('IPv6 主机通过 ICMPv6 Neighbor Solicitation/Advertisement 解析链路层地址。', 'IPv6 hosts resolve link-layer addresses via ICMPv6 Neighbor Solicitation/Advertisement.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 140, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '2001:db8:1::10', mask: '', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 560, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '2001:db8:1::20', mask: '', mtu: 1500 }] },
        ],
        links: [{ id: 'L-AB', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 30 }],
      },
      params: [
        { id: 'ipv6.hopLimit', label: L('初始 Hop Limit', 'Initial Hop Limit'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('IPv6 报文 Hop Limit 初值；ND 报文按 RFC 4861 要求使用 255 跳限制（本演示可调初值用于转发实验）。', 'Initial IPv6 Hop Limit; ND messages use Hop Limit 255 per RFC 4861 (this demo parameter is for forwarding experiments).') },
      ],
      faults: [
        { id: 'fault.link.loss', label: L('L-AB 链路丢包（首包必丢）', 'L-AB link loss (first packet dropped)'), kind: 'loss', target: 'L-AB', value: 0.3, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L-AB 的 NS，目标主机收不到邻居请求。', 'Deterministic first-packet loss: drop the first NS on L-AB so the target receives no Neighbor Solicitation.') },
      ],
      script: [
        { at: 'start', action: 'ipv6.nd', args: { from: 'PC-A', to: '2001:db8:1::20' } },
      ],
      steps: [
        {
          id: 'nd.header', title: L('IPv6 固定首部 40 字节', '40-byte IPv6 fixed header'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'IPv6 首部固定 40 字节：[[field:ipv6.version]]=6、[[field:ipv6.trafficClass]]、[[field:ipv6.flowLabel]]、[[field:ipv6.payloadLen]]、[[field:ipv6.nextHeader]]=58（ICMPv6）、[[field:ipv6.hopLimit]]、128 位源/目的地址。IPv6 首部没有校验和，分片由发送方处理。',
            en: 'The IPv6 fixed header is 40 bytes: [[field:ipv6.version|Version]]=6, [[field:ipv6.trafficClass|Traffic Class]], [[field:ipv6.flowLabel|Flow Label]], [[field:ipv6.payloadLen|Payload Length]], [[field:ipv6.nextHeader|Next Header]]=58 (ICMPv6), [[field:ipv6.hopLimit|Hop Limit]], and 128-bit source/destination. IPv6 has no header checksum and fragments only at the sender.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'ipv6.nextHeader' }, { type: 'field', id: 'ipv6.hopLimit' }, { type: 'field', id: 'ipv6.payloadLen' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 8200 §3；Next Header 值 58 见 ICMPv6 RFC 4443。', en: 'Sources: RFC 8200 §3; Next Header 58 per ICMPv6 RFC 4443.' },
        },
        {
          id: 'nd.ns', title: L('Neighbor Solicitation（Type 135）', 'Neighbor Solicitation (Type 135)'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'PC-A 没有 2001:db8:1::20 的邻居表项，于是发送 NS（[[field:icmpv6.type]]=135），目的地址是 solicited-node 组播 ff02::1:ff00:20，目的 MAC 为 33:33:ff:00:00:20，目标地址放在 [[field:icmpv6.ndTarget]] 字段。',
            en: 'PC-A lacks a neighbor entry for 2001:db8:1::20, so it sends NS ([[field:icmpv6.type|Type]]=135) to solicited-node multicast ff02::1:ff00:20 with destination MAC 33:33:ff:00:00:20; the target is in [[field:icmpv6.ndTarget|Target Address]].',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'field', id: 'icmpv6.type' }, { type: 'field', id: 'icmpv6.ndTarget' }],
          drawer: 'inspector',
        },
        {
          id: 'nd.na', title: L('Neighbor Advertisement（Type 136）', 'Neighbor Advertisement (Type 136)'),
          bind: { eventKind: 'net.rx', occurrence: 2 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: 'PC-B 发现目标是自己的地址，学习 PC-A 的地址映射，并单播回送 NA（Type 136）。NA 的 [[field:icmpv6.ndFlags]] 含 Solicited/Override 位（R 位表示路由器）。',
            en: 'PC-B sees the target is its own address, learns PC-A\'s mapping, and unicasts an NA (Type 136). [[field:icmpv6.ndFlags|Flags]] carry Solicited/Override (R bit marks a router).',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'icmpv6.type' }, { type: 'field', id: 'icmpv6.ndFlags' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 4861 §4.3（NS）、§4.4（NA）；ICMPv6 基础格式见 RFC 4443 §2.1。', en: 'Sources: RFC 4861 §4.3 (NS), §4.4 (NA); ICMPv6 base format in RFC 4443 §2.1.' },
        },
        {
          id: 'nd.cache', title: L('写入邻居缓存', 'Install neighbor cache'),
          bind: { eventKind: 'table.insert', occurrence: 2 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '收到 NA 后，PC-A 将 2001:db8:1::20 → 00:bb:00:00:00:02 写入邻居缓存，后续报文直接封装以太网帧，作用相当于 IPv4 的 [[term:arp.cache|ARP 缓存]]。',
            en: 'After receiving NA, PC-A installs 2001:db8:1::20 → 00:bb:00:00:00:02 in its neighbor cache; later packets are framed directly, serving the role of the IPv4 [[term:arp.cache|ARP cache]].',
          },
          focus: [{ type: 'row', table: 'ipv6.neighbor', id: 'ipv6.neighbor:PC-A:2001:db8:1::20' }, { type: 'node', id: 'PC-A' }],
          drawer: 'tables',
        },
        {
          id: 'nd.loss', title: L('链路丢包：首个 NS 被丢弃', 'Link loss: first NS dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 针对 2001:db8:1::20 发出的 NS 是 L-AB 上第一个报文，被丢弃（net.drop 原因 loss）；PC-B 收不到 NS，不回 NA，PC-A 也不会把该映射写入邻居缓存。',
            en: 'With the deterministic first-packet default (lossMode=first), PC-A\'s NS for 2001:db8:1::20 is the first packet on L-AB and is dropped (net.drop reason loss); PC-B receives no NS, sends no NA, and PC-A never installs the mapping in its neighbor cache.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'node', id: 'PC-A' }, { type: 'node', id: 'PC-B' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 8200 §3', 'RFC 4861 §4.3', 'RFC 4861 §4.4', 'RFC 4443 §2.1'],
    }),
    defineScenario({
      id: 'ipv6.slaac',
      chapter: 'l3.ipv6',
      title: L('SLAAC 无状态地址自动配置', 'SLAAC stateless address autoconfiguration'),
      summary: L('主机发送 Router Solicitation，路由器回 Router Advertisement 携带前缀，主机用 EUI-64 生成地址。', 'Host sends Router Solicitation, router answers Router Advertisement with a prefix, host forms an address via EUI-64.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 140, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '02:00:00:00:00:10', mtu: 1500 }] },
          { id: 'R1', kind: 'router', label: 'R1', x: 520, y: 200, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '2001:db8:1::1', mask: '', mtu: 1500 }] },
        ],
        links: [{ id: 'L-AR', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 30 }],
      },
      params: [
        { id: 'ipv6.prefix', label: L('通告前缀', 'Advertised prefix'), kind: 'select', options: [{ value: '2001:db8:1::/64', label: L('2001:db8:1::/64', '2001:db8:1::/64') }, { value: '2001:db8:2::/64', label: L('2001:db8:2::/64', '2001:db8:2::/64') }], default: '2001:db8:1::/64', affects: L('RA 中通告的 /64 前缀，主机据此生成全局地址。', 'The /64 prefix announced in RA; the host forms a global address from it.') },
      ],
      faults: [
        { id: 'fault.ra.drop', label: L('L-AR 链路丢包（首包必丢）', 'L-AR link loss (first packet dropped)'), kind: 'loss', target: 'L-AR', value: 0.3, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L-AR 的 Router Solicitation，R1 不会回复 RA。', 'Deterministic first-packet loss: drop the first Router Solicitation on L-AR so R1 sends no RA.') },
      ],
      script: [
        { at: 'start', action: 'ipv6.slaac', args: { host: 'PC-A', router: 'R1', hostLinkLocal: 'fe80::1' } },
      ],
      steps: [
        {
          id: 'slaac.rs', title: L('Router Solicitation（Type 133）', 'Router Solicitation (Type 133)'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: '主机启动接口后向所有路由器组播地址 ff02::2 发送 RS（[[field:icmpv6.type]]=133），请求网络前缀等配置信息。',
            en: 'After interface startup the host sends RS ([[field:icmpv6.type|Type]]=133) to all-routers multicast ff02::2, requesting prefix and configuration information.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'link', id: 'L-AR' }, { type: 'field', id: 'icmpv6.type' }],
          drawer: 'inspector',
        },
        {
          id: 'slaac.ra', title: L('Router Advertisement（Type 134）', 'Router Advertisement (Type 134)'),
          bind: { eventKind: 'app.recv', occurrence: 2 },
          when: { fault: 'fault.ra.drop', active: false },
          body: {
            zh: '路由器回复 RA（Type 134），携带 [[field:icmpv6.prefix]] 前缀与 A（自治配置）标志；主机据此用前缀 + 接口标识（EUI-64 或隐私扩展）组成地址。',
            en: 'The router replies with RA (Type 134) carrying [[field:icmpv6.prefix|Prefix]] and the A (autonomous) flag; the host combines the prefix with an interface identifier (EUI-64 or privacy extension).',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'icmpv6.prefix' }],
          drawer: 'inspector',
          notes: { zh: '出处：RS/RA 格式见 RFC 4861 §4.1/§4.2；SLAAC 流程见 RFC 4862 §5。', en: 'Sources: RS/RA formats in RFC 4861 §4.1/§4.2; SLAAC procedure in RFC 4862 §5.' },
        },
        {
          id: 'slaac.addr', title: L('EUI-64 生成全局地址', 'EUI-64 forms global address'),
          bind: { eventKind: 'explain.marker', occurrence: 2 },
          when: { fault: 'fault.ra.drop', active: false },
          body: {
            zh: 'EUI-64：把 MAC 中间插入 ff:fe 并翻转 U/L 位（首字节 bit1），得到 64 位接口标识，再与前缀拼成 /64 全局地址。本示例 PC-A 的 MAC 为 02:00:00:00:00:10。',
            en: 'EUI-64: insert ff:fe in the middle of the MAC and flip the U/L bit (bit 1 of first octet) to form a 64-bit interface ID, then prepend the /64 prefix. Here PC-A\'s MAC is 02:00:00:00:00:10.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'ipv6.src' }],
          drawer: 'inspector',
        },
        {
          id: 'slaac.ra-lost', title: L('首个 RS 被丢弃：无法生成全局地址', 'First RS dropped: no global address formed'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.ra.drop', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 发出的 Router Solicitation（RS）是 L-AR 上第一个报文，在链路上被丢弃（net.drop 原因 loss）；R1 收不到 RS，不回复携带前缀与 A 标志的 RA，PC-A 因此不会用 EUI-64 生成 IPv6 全局地址。',
            en: 'With the deterministic first-packet default (lossMode=first), PC-A\'s Router Solicitation (RS) is the first packet on L-AR and is dropped (net.drop reason loss); R1 receives no RS and sends no RA carrying the prefix and A flag, so PC-A never forms an IPv6 global address via EUI-64.',
          },
          focus: [{ type: 'link', id: 'L-AR' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 4861 §4.1/§4.2（RS/RA 交换）；RFC 4862 §5.5（SLAAC 地址配置）。', en: 'Sources: RFC 4861 §4.1/§4.2 (RS/RA exchange); RFC 4862 §5.5 (SLAAC address configuration).' },
        },
      ],
      rfcRefs: ['RFC 4861 §4.1', 'RFC 4861 §4.2', 'RFC 4862 §5', 'RFC 4291'],
    }),
    defineScenario({
      id: 'ipv6.forward',
      chapter: 'l3.ipv6',
      title: L('IPv6 逐跳转发与 Hop Limit', 'IPv6 hop-by-hop forwarding and Hop Limit'),
      summary: L('PC-A 经 R1 向 PC-B 发送 ICMPv6 Echo Request，路由器逐跳递减 Hop Limit 且无需重算首部校验和。', 'PC-A sends ICMPv6 Echo Request to PC-B via R1; each router decrements Hop Limit with no header checksum to recompute.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 80, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '2001:db8:1::10', mask: '', mtu: 1500 }] },
          { id: 'R1', kind: 'router', label: 'R1', x: 400, y: 200, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '2001:db8:1::1', mask: '', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '2001:db8:2::1', mask: '', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 720, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '2001:db8:2::20', mask: '', mtu: 1500 }] },
        ],
        links: [
          { id: 'L1', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 20 },
          { id: 'L2', a: { node: 'R1', iface: 'eth1' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'ipv6.hopLimit', label: L('初始 Hop Limit', 'Initial Hop Limit'), kind: 'number', min: 1, max: 255, step: 1, default: 64, affects: L('发送方设置的 Hop Limit 初值；每跳减 1，为 0 时丢弃。', 'Initial Hop Limit set by sender; decremented per hop, dropped at 0.') },
      ],
      faults: [
        { id: 'fault.hop1', label: L('初始 Hop Limit 改为 1', 'Set initial Hop Limit to 1'), kind: 'param', target: 'ipv6.hopLimit', value: 1, description: L('触发 R1 返回 ICMPv6 Time Exceeded。', 'Triggers ICMPv6 Time Exceeded from R1.') },
      ],
      script: [
        { at: 'start', action: 'ipv6.forward', args: { from: 'PC-A', to: '2001:db8:2::20' } },
      ],
      steps: [
        {
          id: 'v6.encap', title: L('源主机解析路由器的链路层地址', 'Host resolves the router link-layer address'),
          bind: { eventKind: 'app.send', occurrence: 3 },
          body: {
            zh: '目的地址 2001:db8:2::20 不在链路上，PC-A 通过 ND 解析默认路由器（2001:db8:1::1）的 MAC，然后把 IPv6 包封装进以太网帧（EtherType 0x86DD）。',
            en: 'Destination 2001:db8:2::20 is off-link; PC-A uses ND to resolve the default router (2001:db8:1::1) MAC, then frames the IPv6 packet (EtherType 0x86DD).',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'link', id: 'L1' }, { type: 'field', id: 'ipv6.dst' }],
          drawer: 'inspector',
        },
        {
          id: 'v6.fwd', title: L('R1 转发：Hop Limit 64 → 63', 'R1 forwards: Hop Limit 64 → 63'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          when: { param: 'ipv6.hopLimit', notEquals: 1 },
          body: {
            zh: 'R1 将 [[field:ipv6.hopLimit]] 从 64 减到 63 并查路由表转发到 2001:db8:2::20。IPv6 首部没有校验和，所以不需要像 IPv4 那样重新计算校验和；TTL 语义被 Hop Limit 取代。',
            en: 'R1 decrements [[field:ipv6.hopLimit|Hop Limit]] from 64 to 63 and routes toward 2001:db8:2::20. IPv6 has no header checksum, so unlike IPv4 nothing is recomputed; Hop Limit replaces TTL semantics.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv6.hopLimit' }, { type: 'link', id: 'L2' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 8200 §3（Hop Limit 每转发节点减 1；首部无校验和）；ICMPv6 见 RFC 4443。', en: 'Sources: RFC 8200 §3 (Hop Limit decremented per forwarding node; no header checksum); ICMPv6 in RFC 4443.' },
        },
        {
          id: 'v6.reply', title: L('目的主机回送 Echo Reply', 'Destination returns Echo Reply'),
          bind: { eventKind: 'app.send', occurrence: 8 },
          when: { param: 'ipv6.hopLimit', notEquals: 1 },
          body: {
            zh: 'PC-B 收到 ICMPv6 Echo Request（Type 128），回送 Echo Reply（Type 129），经 R1 返回 PC-A。',
            en: 'PC-B receives ICMPv6 Echo Request (Type 128) and returns Echo Reply (Type 129) through R1 to PC-A.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'icmpv6.type' }],
          drawer: 'inspector',
        },
        {
          id: 'v6.hop-expired', title: L('Hop Limit=1：R1 回送超时', 'Hop Limit=1: R1 returns Time Exceeded'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { param: 'ipv6.hopLimit', equals: 1 },
          body: {
            zh: '初始 [[field:ipv6.hopLimit]]=1 时，R1 转发前把 Hop Limit 减为 0，丢弃报文并回送 ICMPv6 Time Exceeded（Type 3，Code 0）；PC-B 收不到 Echo Request，也不会回送 Echo Reply。',
            en: 'With initial [[field:ipv6.hopLimit|Hop Limit]]=1, R1 decrements it to 0 before forwarding, drops the packet and returns ICMPv6 Time Exceeded (Type 3, Code 0); PC-B receives no Echo Request and sends no Echo Reply.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'ipv6.hopLimit' }, { type: 'field', id: 'icmpv6.type' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 8200 §3（Hop Limit 逐跳减 1，为 0 丢弃）；RFC 4443 §3.3（Time Exceeded Type 3 Code 0）。', en: 'Sources: RFC 8200 §3 (Hop Limit decremented per hop, drop at 0); RFC 4443 §3.3 (Time Exceeded Type 3 Code 0).' },
        },
      ],
      rfcRefs: ['RFC 8200 §3', 'RFC 4443 §4.1', 'RFC 4443 §4.2', 'RFC 4861'],
    }),
  ],
};

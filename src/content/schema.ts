import type { ChapterId, Localized, Scenario } from '../engine/types.ts';

export interface ChapterMeta {
  id: ChapterId;
  title: Localized;
  summary: Localized;
}

export interface ChapterModule {
  meta: ChapterMeta;
  scenarios: Scenario[];
}

export const L = (zh: string, en: string): Localized => ({ zh, en });

export function defineScenario(s: Scenario): Scenario {
  return s;
}

export const chapterMeta: Record<ChapterId, ChapterMeta> = {
  'l2.ethernet': { id: 'l2.ethernet', title: L('以太网与交换机转发', 'Ethernet & Switch Forwarding'), summary: L('以太网帧结构、MAC 学习与泛洪', 'Ethernet frames, MAC learning and flooding') },
  'l2.vlan': { id: 'l2.vlan', title: L('VLAN（IEEE 802.1Q）', 'VLAN (IEEE 802.1Q)'), summary: L('802.1Q 标签、Access/Trunk 与广播域隔离', '802.1Q tags, access/trunk and broadcast isolation') },
  'l2.stp': { id: 'l2.stp', title: L('STP / RSTP', 'STP / RSTP'), summary: L('根桥选举、端口角色与状态、收敛', 'Root election, port roles/states and convergence') },
  'l2.lacp': { id: 'l2.lacp', title: L('LACP', 'LACP'), summary: L('链路聚合协商与成员管理', 'Link aggregation negotiation and member management') },
  'l3.arp': { id: 'l3.arp', title: L('ARP', 'ARP'), summary: L('IP 到 MAC 解析、缓存老化、免费 ARP 与代理 ARP', 'IP-to-MAC resolution, cache aging, gratuitous and proxy ARP') },
  'l3.ipv4': { id: 'l3.ipv4', title: L('IPv4', 'IPv4'), summary: L('逐跳转发、最长前缀匹配、TTL、校验和与分片', 'Hop-by-hop forwarding, LPM, TTL, checksum and fragmentation') },
  'l3.icmp': { id: 'l3.icmp', title: L('ICMP 与 ping / traceroute', 'ICMP, ping & traceroute'), summary: L('差错报告与诊断工具原理', 'Error reporting and diagnostic tools') },
  'l3.ipv6': { id: 'l3.ipv6', title: L('IPv6', 'IPv6'), summary: L('简化首部、ND 与 SLAAC', 'Simplified header, ND and SLAAC') },
  'l3.dhcp': { id: 'l3.dhcp', title: L('DHCP', 'DHCP'), summary: L('DORA、租期续租与中继', 'DORA, lease renewal and relay') },
  'l4.udp': { id: 'l4.udp', title: L('UDP', 'UDP'), summary: L('无连接语义、端口复用与校验和', 'Connectionless semantics, port multiplexing and checksum') },
  'l4.tcp': { id: 'l4.tcp', title: L('TCP', 'TCP'), summary: L('连接管理、序号确认、重传与拥塞控制', 'Connection management, sequencing, retransmission and congestion control') },
  'rt.ospf': { id: 'rt.ospf', title: L('OSPFv2', 'OSPFv2'), summary: L('邻居、DR/BDR、LSA 泛洪、SPF 与收敛（RFC 2328）', 'Neighbors, DR/BDR, LSA flooding, SPF and convergence (RFC 2328)') },
  'rt.ospfv3': { id: 'rt.ospfv3', title: L('OSPFv3', 'OSPFv3'), summary: L('OSPF for IPv6：16 字节首部、链路本地地址、16 位 LS Type 与 LSA（RFC 5340）', 'OSPF for IPv6: 16-byte header, link-local addresses, 16-bit LS Types and LSAs (RFC 5340)') },
  'rt.rip': { id: 'rt.rip', title: L('RIP / RIPv2', 'RIP / RIPv2'), summary: L('距离向量、UDP 520、30/180/120 秒定时器、RIPv1 有类与 RIPv2 无类/认证/组播（RFC 1058 / 2453）', 'Distance vector, UDP 520, 30/180/120 s timers, classful RIPv1 and classless RIPv2 with auth/multicast (RFC 1058 / 2453)') },
  'rt.isis': { id: 'rt.isis', title: L('IS-IS', 'IS-IS'), summary: L('ISO 10589 / RFC 1142 PDU 格式、P2P IIH、L1 LSP、TLV 与 SPF（RFC 1142 / 1195）', 'ISO 10589 / RFC 1142 PDU formats, P2P IIH, L1 LSP, TLVs and SPF (RFC 1142 / 1195)') },
  'rt.bgp': { id: 'rt.bgp', title: L('BGP', 'BGP'), summary: L('建连、UPDATE、路径属性、选路与路由反射', 'Sessions, UPDATE, path attributes, best path and RR') },
  'dc.vxlan': { id: 'dc.vxlan', title: L('VXLAN', 'VXLAN'), summary: L('VTEP/VNI、封装开销、泛洪学习与 MTU', 'VTEP/VNI, overhead, flood learning and MTU') },
  'dc.evpn': { id: 'dc.evpn', title: L('EVPN', 'EVPN'), summary: L('BGP EVPN 控制平面与 MAC/IP 广告', 'BGP EVPN control plane and MAC/IP advertisement') },
};

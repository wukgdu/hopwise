import type { Localized, ProtoId, TableKind } from '../engine/types.ts';

export const protoMeta: Record<ProtoId, { abbr: string; colorVar: string; name: Localized }> = {
  ethernet: { abbr: 'ETH', colorVar: '--proto-eth', name: { zh: '以太网', en: 'Ethernet' } },
  vlan: { abbr: 'VLAN', colorVar: '--proto-vlan', name: { zh: 'VLAN', en: 'VLAN' } },
  arp: { abbr: 'ARP', colorVar: '--proto-arp', name: { zh: 'ARP', en: 'ARP' } },
  ipv4: { abbr: 'IP', colorVar: '--proto-ipv4', name: { zh: 'IPv4', en: 'IPv4' } },
  ipv6: { abbr: 'IPv6', colorVar: '--proto-ipv6', name: { zh: 'IPv6', en: 'IPv6' } },
  icmp: { abbr: 'ICMP', colorVar: '--proto-icmp', name: { zh: 'ICMP', en: 'ICMP' } },
  icmpv6: { abbr: 'ICMPv6', colorVar: '--proto-icmp', name: { zh: 'ICMPv6', en: 'ICMPv6' } },
  udp: { abbr: 'UDP', colorVar: '--proto-udp', name: { zh: 'UDP', en: 'UDP' } },
  tcp: { abbr: 'TCP', colorVar: '--proto-tcp', name: { zh: 'TCP', en: 'TCP' } },
  dhcp: { abbr: 'DHCP', colorVar: '--proto-udp', name: { zh: 'DHCP', en: 'DHCP' } },
  ospf: { abbr: 'OSPF', colorVar: '--proto-ospf', name: { zh: 'OSPF', en: 'OSPF' } },
  ospfv3: { abbr: 'OSPFv3', colorVar: '--proto-ospf', name: { zh: 'OSPFv3', en: 'OSPFv3' } },
  rip: { abbr: 'RIP', colorVar: '--proto-ospf', name: { zh: 'RIP', en: 'RIP' } },
  isis: { abbr: 'IS-IS', colorVar: '--proto-ospf', name: { zh: 'IS-IS', en: 'IS-IS' } },
  bgp: { abbr: 'BGP', colorVar: '--proto-bgp', name: { zh: 'BGP', en: 'BGP' } },
  vxlan: { abbr: 'VXLAN', colorVar: '--text-muted', name: { zh: 'VXLAN', en: 'VXLAN' } },
  bpdu: { abbr: 'BPDU', colorVar: '--proto-eth', name: { zh: 'BPDU', en: 'BPDU' } },
  lacp: { abbr: 'LACP', colorVar: '--proto-eth', name: { zh: 'LACP', en: 'LACP' } },
};

export const tableKindLabels: Record<TableKind, Localized> = {
  mac: { zh: 'MAC 地址表', en: 'MAC Table' },
  arp: { zh: 'ARP 缓存', en: 'ARP Cache' },
  route: { zh: '路由表（RIB）', en: 'Routing Table (RIB)' },
  'ospf.neighbor': { zh: 'OSPF 邻居表', en: 'OSPF Neighbor Table' },
  'ospf.lsdb': { zh: 'OSPF LSDB', en: 'OSPF LSDB' },
  'bgp.adjRibIn': { zh: 'BGP Adj-RIB-In', en: 'BGP Adj-RIB-In' },
  'bgp.locRib': { zh: 'BGP Loc-RIB', en: 'BGP Loc-RIB' },
  'bgp.adjRibOut': { zh: 'BGP Adj-RIB-Out', en: 'BGP Adj-RIB-Out' },
  'bgp.peer': { zh: 'BGP 邻居表', en: 'BGP Peer Table' },
  'vxlan.vtep': { zh: 'VXLAN VTEP 表', en: 'VXLAN VTEP Table' },
  'evpn.rib': { zh: 'EVPN 路由表', en: 'EVPN RIB' },
  'tcp.conn': { zh: 'TCP 连接表', en: 'TCP Connection Table' },
  'ipv6.neighbor': { zh: 'IPv6 邻居缓存', en: 'IPv6 Neighbor Cache' },
  'stp.port': { zh: 'STP 端口角色与状态', en: 'STP Port Roles & States' },
  'stp.bpdu': { zh: 'BPDU 接收记录', en: 'BPDU Receive Log' },
  'lacp.port': { zh: 'LACP 成员端口', en: 'LACP Member Ports' },
  'isis.neighbor': { zh: 'IS-IS 邻居表', en: 'IS-IS Neighbor Table' },
  'isis.lsdb': { zh: 'IS-IS LSDB', en: 'IS-IS LSDB' },
};

export const tableOrder: TableKind[] = [
  'mac', 'arp', 'route', 'ipv6.neighbor', 'tcp.conn',
  'ospf.neighbor', 'ospf.lsdb', 'bgp.peer', 'bgp.adjRibIn', 'bgp.locRib', 'bgp.adjRibOut',
  'vxlan.vtep', 'evpn.rib', 'stp.port', 'stp.bpdu', 'lacp.port', 'isis.neighbor', 'isis.lsdb',
];

export const eventKindColors: Record<string, string> = {
  'app.send': '--primary', 'app.recv': '--primary',
  'net.tx': '--proto-eth', 'net.rx': '--proto-eth', 'net.flood': '--warning', 'net.drop': '--danger', 'net.link': '--danger',
  'table.insert': '--success', 'table.update': '--highlight', 'table.remove': '--danger', 'table.age': '--warning',
  'proto.state': '--primary', 'proto.timer': '--warning', 'proto.decision': '--proto-bgp',
  'explain.marker': '--text-muted',
};

export const chapterGroup: Record<string, { zh: string; en: string }> = {
  'l2': { zh: '第二层', en: 'Layer 2' },
  'l3': { zh: '第三层', en: 'Layer 3' },
  'l4': { zh: '传输层', en: 'Transport' },
  'rt': { zh: '路由', en: 'Routing' },
  'dc': { zh: '隧道与数据中心', en: 'Tunnel & DC' },
};

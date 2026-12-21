import type { Scenario, SimEvent } from '../engine/types.ts';
import { lang, pick } from '../i18n/lang.ts';
import { tableKindLabels } from '../i18n/labels.ts';
import { stateMachines } from '../engine/defs.ts';

export function eventPacketId(ev: SimEvent | undefined): string | undefined {
  if (!ev) return undefined;
  const d: any = ev.data ?? {};
  if (typeof ev.packet === 'string' && ev.packet) return ev.packet;
  if (typeof d.packetId === 'string' && d.packetId) return d.packetId;
  if (d.packet && typeof d.packet === 'object' && typeof d.packet.id === 'string') return d.packet.id;
  return undefined;
}

export function eventLinkId(ev: SimEvent | undefined): string | undefined {
  if (!ev) return undefined;
  const d: any = ev.data ?? {};
  if (typeof ev.link === 'string' && ev.link) return ev.link;
  if (typeof d.linkId === 'string' && d.linkId) return d.linkId;
  if (typeof d.link === 'string' && d.link) return d.link;
  return undefined;
}

function ifaceLabel(sc: Scenario | undefined, nodeId: string | undefined, ifaceId: string | undefined): string | undefined {
  if (!ifaceId) return undefined;
  const node = sc?.topology.nodes.find((n) => n.id === nodeId);
  return node?.ifaces.find((i) => i.id === ifaceId || i.name === ifaceId)?.name ?? ifaceId;
}

const ZH_KIND: Record<string, string> = {
  'app.send': '应用发送',
  'app.recv': '应用接收',
  'net.tx': '网络发送',
  'net.rx': '网络接收',
  'net.flood': '网络泛洪',
  'net.drop': '网络丢弃',
  'net.link': '链路变化',
  'table.insert': '表项新增',
  'table.update': '表项更新',
  'table.remove': '表项删除',
  'table.age': '表项老化',
  'proto.state': '协议状态变化',
  'proto.decision': '协议决策',
  'proto.timer': '协议定时器',
  'explain.marker': '讲解标记',
};

const ZH_ACTION: Record<string, string> = {
  'arp.gratuitous': 'ARP 免费通告',
  'arp.reply': 'ARP 应答',
  'arp.request': 'ARP 请求',
  'bgp.bgp.keepalive': 'BGP KEEPALIVE 保活',
  'bgp.bgp.notification': 'BGP NOTIFICATION 通知',
  'bgp.bgp.open': 'BGP OPEN 协商',
  'bgp.bgp.update': 'BGP UPDATE 更新',
  'bgp.recv': '接收 BGP 报文',
  'dhcp.ack': 'DHCPACK 确认',
  'dhcp.discover': 'DHCPDISCOVER 发现',
  'dhcp.offer': 'DHCPOFFER 提供',
  'dhcp.relay': 'DHCP 中继转发',
  'dhcp.request': 'DHCPREQUEST 请求',
  'dhcp.send': '发送 DHCP 报文',
  'ethernet.send': '发送以太网帧',
  'evpn.update': 'EVPN 路由更新',
  'icmp.destination-unreachable': 'ICMP 目的不可达',
  'icmp.other': '其他 ICMP 报文',
  'icmpv6.other': '其他 ICMPv6 报文',
  'icmpv6.time-exceeded': 'ICMPv6 超时',
  'ipv4.send': '发送 IPv4 报文',
  'ipv6.send': '发送 IPv6 报文',
  'isis.recv': '接收 IS-IS 报文',
  'isis.send': '发送 IS-IS 报文',
  'lacp.recv': '接收 LACPDU',
  'lacp.send': '发送 LACPDU',
  'nd.na': '邻居通告 NA',
  'nd.ns': '邻居请求 NS',
  'nd.ra': '路由器通告 RA',
  'nd.rs': '路由器请求 RS',
  'ospf.recv': '接收 OSPF 报文',
  'ospfv3.recv': '接收 OSPFv3 报文',
  'ping.echo-reply': 'ping Echo 应答',
  'ping.echo-request': 'ping Echo 请求',
  'ping6.echo-reply': 'IPv6 Echo 应答',
  'ping6.echo-request': 'IPv6 Echo 请求',
  'rip.recv': '接收 RIP 报文',
  'ripv1.send': '发送 RIPv1 报文',
  'ripv2.send': '发送 RIPv2 报文',
  'stp.bpdu': '发送 STP 配置 BPDU',
  'tcp.data': '接收 TCP 数据',
  'tcp.recv': '接收 TCP 报文',
  'traceroute.time-exceeded': 'traceroute 超时',
  'udp.recv': '接收 UDP 报文',
  'vlan.access-ingress': 'VLAN 接入端口入向',
  'vlan.cross-switch': 'VLAN 跨交换机转发',
  'vlan.send-untagged': 'VLAN 无标签发送',
  'vlan.trunk-recv': 'VLAN Trunk 接收',
  'vxlan.decapsulate': 'VXLAN 解封装',
  'vxlan.deliver-inner': 'VXLAN 交付内层帧',
  'vxlan.encapsulate': 'VXLAN 封装',
  'withdraw': '撤销路由',
  'ignored': '忽略',
};

const ZH_REASON: Record<string, string> = {
  'fault-initial': '故障初始生效',
  'fault-applied': '故障生效',
  'no-route': '无路由',
  'link-down': '链路断开',
  'iface-down': '接口断开',
  'iface-up': '接口恢复',
  'loss': '链路丢包',
  'failover': '故障切换',
  'lacp-member-remove': 'LACP 成员移除',
  'lacp-member-restore': 'LACP 成员恢复',
  'mac-not-for-us': '目的 MAC 不是本机',
  'flood-loop-guard': '泛洪环路保护',
  'stp-port-not-forwarding': 'STP 端口未转发',
  'arp-timeout': 'ARP 解析超时',
  'arp-not-target': 'ARP 非目标主机',
  'no-source-ip': '无源 IP',
  'bad-ipv4-checksum': 'IPv4 校验和错误',
  'ttl-expired': 'TTL 超时',
  'mtu-df': 'MTU 超限且 DF 置位',
  'mtu-too-small': 'MTU 过小',
  'bad-udp-checksum': 'UDP 校验和错误',
  'bad-tcp-checksum': 'TCP 校验和错误',
  'no-ipv6-source': '无 IPv6 源地址',
  'hop-limit-expired': 'Hop Limit 超时',
  'not-router': '不是路由器',
  'not-vtep': '不是 VTEP',
  'vxlan-i-flag-zero': 'VXLAN I 标志为 0',
  'vxlan-mtu-exceeded': 'VXLAN 超出路径 MTU',
  'vlan-not-allowed': 'VLAN 不允许',
  'filtered-same-port': '同端口过滤',
  'no-such-port': '端口不存在',
  'broadcast': '广播',
  'multicast': '组播',
  'unknown-unicast': '未知单播',
};

const ZH_DECISION: Record<string, string> = {
  'arp.cache-lookup': 'ARP 缓存查询',
  'arp.proxy': 'ARP 代理应答',
  'arp.resolved': 'ARP 解析完成',
  'bgp.advertise': 'BGP 路由通告',
  'bgp.advertise-blocked': 'BGP 通告被阻止',
  'bgp.best-path-result': 'BGP 最佳路径结果',
  'bgp.best-path-step': 'BGP 选路比较',
  'bgp.open-negotiation': 'BGP OPEN 协商',
  'bgp.policy': 'BGP 策略变更',
  'bgp.update-recv': 'BGP 接收 UPDATE',
  'bgp.withdraw': 'BGP 路由撤销',
  'dhcp.offer': 'DHCPOFFER 处理',
  'evpn.known-unicast': 'EVPN 已知单播',
  'evpn.mac-learn': 'EVPN MAC 学习',
  'evpn.route-type': 'EVPN 路由类型',
  'ipv4.fragment': 'IPv4 分片',
  'ipv4.reassemble': 'IPv4 重组',
  'ipv4.route': 'IPv4 查表路由',
  'ipv4.ttl-expired': 'IPv4 TTL 超时',
  'ipv6.forward': 'IPv6 转发',
  'isis.adjacency': 'IS-IS 邻接',
  'isis.spf': 'IS-IS SPF 计算',
  'lacp.hash': 'LACP 哈希选路',
  'lacp.negotiate': 'LACP 协商',
  'nd.resolve': 'ND 解析',
  'nd.resolved': 'ND 解析完成',
  'ospf.dr-election': 'OSPF DR/BDR 选举',
  'ospf.lsa-flood': 'OSPF LSA 泛洪',
  'ospf.master-slave': 'OSPF 主从协商',
  'ospf.route-install': 'OSPF 路由安装',
  'ospf.spf-step': 'OSPF SPF 步骤',
  'ospfv3.dr-election': 'OSPFv3 DR/BDR 选举',
  'ospfv3.lsa-flood': 'OSPFv3 LSA 泛洪',
  'ospfv3.master-slave': 'OSPFv3 主从协商',
  'ospfv3.route-install': 'OSPFv3 路由安装',
  'ospfv3.spf-step': 'OSPFv3 SPF 步骤',
  'ping.probe': 'ping 探测',
  'rip.poison-reverse': 'RIP 毒化反转',
  'rip.update': 'RIP 路由更新',
  'stp.port-role': 'STP 端口角色',
  'stp.root-compare': 'STP 根桥比较',
  'stp.root-election': 'STP 根桥选举',
  'tcp.congestion': 'TCP 拥塞控制',
  'tcp.retransmit': 'TCP 超时重传',
  'tcp.send': 'TCP 发送',
  'vlan.access-egress': 'VLAN 接入端口出向',
  'vlan.access-tag': 'VLAN 接入标签',
  'vlan.egress': 'VLAN 出向',
  'vlan.isolation': 'VLAN 隔离',
  'vlan.trunk-check': 'VLAN Trunk 检查',
  'vxlan.encapsulate': 'VXLAN 封装',
  'vxlan.flood': 'VXLAN 泛洪',
  'vxlan.learn': 'VXLAN 学习',
  'vxlan.mtu': 'VXLAN MTU 检查',
};

const ZH_TIMER: Record<string, string> = {
  'ARP Retry': 'ARP 重试定时器',
  'BGP Keepalive': 'BGP 保活定时器',
  'DHCP T1 (Renewal)': 'DHCP T1 续租定时器',
  'OSPF Dead': 'OSPF 邻居失效定时器',
  'OSPF Hello': 'OSPF Hello 定时器',
  'OSPFv3 Dead': 'OSPFv3 邻居失效定时器',
  'RIP Garbage Collection': 'RIP 垃圾回收定时器',
  'RIP Timeout': 'RIP 超时定时器',
  'RIP Update': 'RIP 周期更新定时器',
  'STP Hello': 'STP Hello 定时器',
  'TCP Retransmission': 'TCP 重传定时器',
  'TIME_WAIT (2×MSL)': 'TCP TIME_WAIT（2×MSL）定时器',
};

function isZh(): boolean {
  return lang() === 'zh';
}

function kindLabel(kind: string): string {
  if (!isZh()) return kind;
  return ZH_KIND[kind] ?? kind;
}

function actionLabel(action: string | undefined): string | undefined {
  if (!action) return undefined;
  if (!isZh()) return action;
  return ZH_ACTION[action] ?? action;
}

function decisionLabel(kind: string | undefined): string | undefined {
  if (!kind) return undefined;
  if (!isZh()) return kind;
  return ZH_DECISION[kind] ?? kind;
}

function timerLabel(name: string | undefined): string | undefined {
  if (!name) return undefined;
  if (!isZh()) return name;
  if (ZH_TIMER[name]) return ZH_TIMER[name];
  const fd = /^Forward Delay (.+?)(?: \((\d+)\))?$/.exec(name);
  if (fd) {
    const suffix = fd[2] ? `，阶段 ${fd[2]}` : '';
    return `STP 转发延迟（端口 ${fd[1]}${suffix}）`;
  }
  return name;
}

function machineLabel(machine: string | undefined, node: string | undefined): string | undefined {
  if (!machine) return undefined;
  if (!isZh()) return machine;
  const [base, ...rest] = machine.split(':');
  const def = (stateMachines as Record<string, { name: { zh: string; en: string } }>)[base];
  if (!def) return machine;
  const suffix = rest.filter((part, i) => !(i === 0 && part === node));
  const tail = suffix.length > 0 && suffix.length <= 2 ? `（${suffix.join(' · ')}）` : '';
  return `${pick(def.name) ?? base}${tail}`;
}

function reasonText(reason: unknown): string | undefined {
  if (typeof reason === 'string') return isZh() ? (ZH_REASON[reason] ?? reason) : reason;
  if (reason && typeof reason === 'object') return pick(reason as { zh: string; en: string }) ?? undefined;
  return undefined;
}

/** Compact, human-readable summary of a timeline event for the stage header and timeline tooltips. */
export function eventSummary(ev: SimEvent | undefined, sc: Scenario | undefined): string {
  if (!ev) return '';
  const d: any = ev.data ?? {};
  const packetId = eventPacketId(ev);
  const node = ev.node ?? d.node ?? d.fromNode;
  const iface = ifaceLabel(sc, node, ev.iface ?? d.iface);
  const link = eventLinkId(ev);
  const parts: Array<string | undefined> = [];
  const kind = kindLabel(ev.kind);
  switch (ev.kind) {
    case 'net.tx': {
      const from = d.fromNode ?? ev.node;
      const fromIface = ifaceLabel(sc, from, ev.iface ?? d.iface);
      const to = d.toNode ?? '?';
      parts.push(kind, `${from ?? '?'}${fromIface ? '·' + fromIface : ''} → ${to}`, link, packetId);
      break;
    }
    case 'net.rx': {
      const from = d.fromNode ?? '?';
      const to = ev.node ?? d.node;
      const toIface = ifaceLabel(sc, to, ev.iface ?? d.iface);
      parts.push(kind, `${from} → ${to ?? '?'}${toIface ? '·' + toIface : ''}`, link, packetId);
      break;
    }
    case 'net.flood': {
      const ports = Array.isArray(d.ports)
        ? d.ports.map((p: string) => ifaceLabel(sc, ev.node, p) ?? p).join(',')
        : '';
      const reason = reasonText(d.reason);
      parts.push(kind, `${ev.node ?? ''}${iface ? '·' + iface : ''}`, ports ? `${reason ? reason + ' ' : ''}→ ${ports}` : reason, packetId);
      break;
    }
    case 'net.drop':
      parts.push(kind, `${ev.node ?? ''}${iface ? '·' + iface : ''}`, reasonText(d.reason), link, packetId);
      break;
    case 'net.link':
      parts.push(kind, link, d.up === false ? (isZh() ? '断开' : 'down') : d.up === true ? (isZh() ? '恢复' : 'up') : undefined, reasonText(d.reason));
      break;
    case 'app.send':
    case 'app.recv':
      parts.push(kind, `${ev.node ?? ''}${iface ? '·' + iface : ''}`, actionLabel(d.action), packetId);
      break;
    case 'table.insert':
    case 'table.update':
    case 'table.remove':
    case 'table.age': {
      const tableKind = ev.table?.kind ?? d.tableKind;
      const kindLabelText = tableKind ? pick((tableKindLabels as Record<string, { zh: string; en: string }>)[tableKind]) ?? tableKind : undefined;
      const rowId = ev.table?.rowId ?? d.row?.id ?? d.rowId;
      parts.push(kind, ev.node, kindLabelText, rowId);
      break;
    }
    case 'proto.state': {
      const transition = d.to !== undefined
        ? (d.from !== undefined ? `${d.from} → ${d.to}` : String(d.to))
        : undefined;
      parts.push(kind, ev.node, machineLabel(d.machine, ev.node), transition);
      break;
    }
    case 'proto.decision':
      parts.push(kind, ev.node, decisionLabel(d.kind), typeof d.winner === 'string' ? `→ ${d.winner}` : undefined);
      break;
    case 'proto.timer':
      parts.push(kind, ev.node, timerLabel(d.timer), isZh()
        ? (d.phase === 'start' ? '启动' : d.phase === 'expire' ? '到期' : d.phase)
        : d.phase);
      break;
    default:
      parts.push(kind, ev.node, reasonText(d.reason), actionLabel(d.action ?? d.kind), timerLabel(d.timer));
      break;
  }
  return parts.filter((p): p is string => !!p && String(p).length > 0).join(' · ');
}

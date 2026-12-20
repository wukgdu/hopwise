import type { Column, Localized, Row, Table, TableKind } from './types.ts';
import { intToIp, ipToInt, maskToPrefix } from './packet.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

export function tableColumns(kind: TableKind): Column[] {
  const col = (id: string, zh: string, en: string, mono = false, width?: number): Column => ({
    id, name: L(zh, en), mono, width,
  });
  switch (kind) {
    case 'mac':
      return [col('mac', 'MAC 地址', 'MAC Address', true), col('port', '端口', 'Port', true), col('vlan', 'VLAN', 'VLAN'), col('type', '类型', 'Type'), col('age', '存活时间', 'Age', true)];
    case 'arp':
      return [col('ip', 'IP 地址', 'IP Address', true), col('mac', 'MAC 地址', 'MAC Address', true), col('iface', '接口', 'Interface', true), col('type', '类型', 'Type'), col('age', '存活时间', 'Age', true)];
    case 'route':
      return [col('prefix', '目的前缀', 'Destination', true), col('nextHop', '下一跳', 'Next Hop', true), col('iface', '出接口', 'Interface', true), col('metric', '度量', 'Metric'), col('source', '来源', 'Source')];
    case 'ospf.neighbor':
      return [col('routerId', 'Router ID', 'Router ID', true), col('iface', '接口', 'Interface', true), col('priority', '优先级', 'Priority'), col('state', '状态', 'State'), col('dr', 'DR', 'DR', true), col('bdr', 'BDR', 'BDR', true)];
    case 'ospf.lsdb':
      return [col('type', '类型', 'Type'), col('lsid', 'Link State ID', 'Link State ID', true), col('advRouter', '通告路由器', 'Advertising Router', true), col('seq', '序列号', 'Sequence', true), col('age', '年龄', 'Age'), col('metric', '开销', 'Metric')];
    case 'bgp.adjRibIn':
      return [col('prefix', '前缀', 'Prefix', true), col('peer', '邻居', 'Peer', true), col('nextHop', '下一跳', 'Next Hop', true), col('asPath', 'AS_PATH', 'AS_PATH', true), col('localPref', 'LOCAL_PREF', 'LOCAL_PREF'), col('med', 'MED', 'MED'), col('origin', 'ORIGIN', 'ORIGIN')];
    case 'bgp.locRib':
      return [col('prefix', '前缀', 'Prefix', true), col('nextHop', '下一跳', 'Next Hop', true), col('asPath', 'AS_PATH', 'AS_PATH', true), col('localPref', 'LOCAL_PREF', 'LOCAL_PREF'), col('med', 'MED', 'MED'), col('origin', 'ORIGIN', 'ORIGIN'), col('reason', '胜出原因', 'Best Reason')];
    case 'bgp.adjRibOut':
      return [col('peer', '邻居', 'Peer', true), col('prefix', '前缀', 'Prefix', true), col('nextHop', '下一跳', 'Next Hop', true), col('asPath', 'AS_PATH', 'AS_PATH', true)];
    case 'bgp.peer':
      return [col('peer', '邻居地址', 'Peer Address', true), col('remoteAs', '远端 AS', 'Remote AS'), col('state', '状态', 'State'), col('holdTime', 'Hold Time', 'Hold Time')];
    case 'vxlan.vtep':
      return [col('mac', '远端 MAC', 'Remote MAC', true), col('vtep', '远端 VTEP', 'Remote VTEP', true), col('vni', 'VNI', 'VNI'), col('iface', '出接口', 'Interface', true)];
    case 'evpn.rib':
      return [col('type', '路由类型', 'Route Type'), col('prefix', 'MAC/IP 前缀', 'MAC/IP Prefix', true), col('vni', 'VNI', 'VNI'), col('nextHop', '下一跳 VTEP', 'Next Hop VTEP', true), col('seq', '序列号', 'Seq')];
    case 'tcp.conn':
      return [col('local', '本地端点', 'Local', true), col('remote', '远端端点', 'Remote', true), col('state', '状态', 'State'), col('seq', '发送序号', 'Send Seq', true), col('ack', '确认号', 'Ack', true), col('window', '窗口', 'Window'), col('cwnd', 'cwnd (MSS)', 'cwnd (MSS)')];
    case 'ipv6.neighbor':
      return [col('ipv6', 'IPv6 地址', 'IPv6 Address', true), col('mac', '链路层地址', 'Link-Layer Address', true), col('iface', '接口', 'Interface', true), col('state', '状态', 'State')];
    case 'stp.port':
      return [col('port', '端口', 'Port', true), col('role', '角色', 'Role'), col('state', '状态', 'State'), col('cost', '根路径开销', 'Root Path Cost'), col('bridge', '桥 ID', 'Bridge ID', true), col('root', '根桥 ID', 'Root ID', true)];
    case 'stp.bpdu':
      return [col('from', '来自', 'From', true), col('rootId', '根桥 ID', 'Root ID', true), col('rootCost', '根路径开销', 'Root Path Cost'), col('bridgeId', '桥 ID', 'Bridge ID', true), col('portId', '端口 ID', 'Port ID', true), col('age', 'Message Age', 'Message Age')];
    case 'lacp.port':
      return [col('port', '端口', 'Port', true), col('partner', '对端', 'Partner', true), col('mode', '模式', 'Mode'), col('state', '状态', 'State'), col('key', '操作 Key', 'Oper Key')];
    case 'isis.neighbor':
      return [col('systemId', 'System ID', 'System ID', true), col('iface', '接口', 'Interface', true), col('level', '级别', 'Level'), col('state', '状态', 'State'), col('holding', '保持时间', 'Holding (s)')];
    case 'isis.lsdb':
      return [col('lspId', 'LSP ID', 'LSP ID', true), col('seq', '序列号', 'Sequence', true), col('lifetime', '剩余寿命', 'Lifetime', true), col('checksum', '校验和', 'Checksum', true), col('flags', '标志', 'Flags', true), col('metric', '度量', 'Metric'), col('source', '来源', 'Source')];
  }
}

export function createTable(kind: TableKind): Table {
  return { kind, columns: tableColumns(kind), rows: [] };
}

export function makeRow(id: string, cells: Record<string, string>, meta?: Row['meta']): Row {
  return { id, cells, meta };
}

export function upsertRow(table: Table, row: Row): void {
  const i = table.rows.findIndex((r) => r.id === row.id);
  if (i >= 0) table.rows[i] = row;
  else table.rows.push(row);
}

export function removeRow(table: Table, id: string): void {
  const i = table.rows.findIndex((r) => r.id === id);
  if (i >= 0) table.rows.splice(i, 1);
}

// ---- longest prefix match ----

export function prefixToRange(prefix: string): { net: number; len: number } {
  const [ip, lenStr] = prefix.split('/');
  return { net: ipToInt(ip) >>> 0, len: Number(lenStr) };
}

export function prefixContains(prefix: string, ip: string): boolean {
  const { net, len } = prefixToRange(prefix);
  const addr = ipToInt(ip) >>> 0;
  if (len === 0) return true;
  const mask = (0xffffffff << (32 - len)) >>> 0;
  return ((addr & mask) >>> 0) === ((net & mask) >>> 0);
}

export function longestPrefixMatch(table: Table, ip: string): Row | undefined {
  let best: Row | undefined;
  let bestLen = -1;
  for (const row of table.rows) {
    const prefix = row.cells.prefix;
    if (!prefix) continue;
    let len: number;
    try { len = prefixToRange(prefix).len; } catch { continue; }
    if (len > bestLen && prefixContains(prefix, ip)) {
      best = row;
      bestLen = len;
    }
  }
  return best;
}

export function normalizePrefix(prefix: string): string {
  const [ip, len] = prefix.split('/');
  const n = Number(len);
  const mask = n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0;
  const net = (ipToInt(ip) & mask) >>> 0;
  return `${intToIp(net)}/${n}`;
}

export function rowKey(table: TableKind, rowId: string): string {
  return `${table}:${rowId}`;
}

export { maskToPrefix };

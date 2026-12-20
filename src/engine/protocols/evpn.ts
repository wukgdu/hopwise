import type { Localized, Row } from '../types.ts';
import type { Sim } from '../sim.ts';
import { sendEvpnUpdatePacket } from './bgp.ts';
import { vxlanActions } from './vxlan.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

const ROUTE_NAMES: Record<number, string> = {
  1: 'Ethernet A-D',
  2: 'MAC/IP Advertisement',
  3: 'Inclusive Multicast Ethernet Tag',
  4: 'Ethernet Segment',
  5: 'IP Prefix (RFC 9136)',
};

function vtepIp(sim: Sim, nodeId: string): string {
  return sim.node(nodeId).ifaces.find((i) => i.ip)?.ip ?? '192.168.0.1';
}

function evpnRowId(nodeId: string, routeType: number, key: string): string {
  return `evpn.rib:${nodeId}:${routeType}:${key}`;
}

function upsertEvpnRib(sim: Sim, nodeId: string, cells: Record<string, string>, reason: Localized, rfc = 'RFC 7432 §7'): Row {
  const id = evpnRowId(nodeId, Number(cells.type.charAt(0)), `${cells.prefix}:${cells.vni}`);
  const row: Row = { id, cells, meta: { source: L('EVPN BGP 路由', 'EVPN BGP route'), rfc } };
  const table = sim.table(nodeId, 'evpn.rib');
  if (table.rows.some((r) => r.id === id)) sim.updateTableRow(nodeId, 'evpn.rib', row, reason, rfc);
  else sim.emitTable(nodeId, 'evpn.rib', row, reason, rfc);
  return row;
}

function upsertVtepForward(sim: Sim, nodeId: string, mac: string, vtep: string, vni: number, reason: Localized) {
  const id = `vxlan.vtep:${nodeId}:${mac.toLowerCase()}:${vni}`;
  const row: Row = {
    id,
    cells: { mac: mac.toLowerCase(), vtep, vni: String(vni), iface: sim.iface(nodeId)?.id ?? '' },
    meta: { source: L('EVPN 控制平面学习', 'Learned via EVPN control plane'), rfc: 'RFC 7432 §7.2' },
  };
  const table = sim.table(nodeId, 'vxlan.vtep');
  if (table.rows.some((r) => r.id === id)) sim.updateTableRow(nodeId, 'vxlan.vtep', row, reason, 'RFC 7432 §7.2');
  else sim.emitTable(nodeId, 'vxlan.vtep', row, reason, 'RFC 7432 §7.2');
}

function advertiseMacIp(sim: Sim, fromVtep: string, toVtep: string, vni: number, mac: string, ip: string, routeType: number, seq: number): void {
  const routeName = ROUTE_NAMES[routeType] ?? `Type ${routeType}`;
  const prefix = routeType === 5 ? ip : `${mac}/${ip}`;
  const rfc = routeType === 5 ? 'RFC 9136 §3' : 'RFC 7432 §7';
  // local EVPN RIB on advertising VTEP
  upsertEvpnRib(sim, fromVtep, {
    type: `${routeType} (${routeName})`,
    prefix,
    vni: String(vni),
    nextHop: vtepIp(sim, fromVtep),
    seq: String(seq),
  }, L(`本地产生 EVPN 路由类型 ${routeType}：${prefix}`, `Originate EVPN route type ${routeType}: ${prefix}`), rfc);
  // emit route type explanation
  sim.emit('proto.decision', {
    node: fromVtep,
    data: {
      kind: 'evpn.route-type',
      routeType,
      routeName,
      vni,
      mac,
      ip,
      seq,
      note: L(`EVPN 路由类型 ${routeType} = ${routeName}（${routeType === 5 ? 'RFC 9136，非 RFC 7432 定义' : 'RFC 7432'}）`, `EVPN route type ${routeType} = ${routeName} (${routeType === 5 ? 'RFC 9136, not defined by RFC 7432' : 'RFC 7432'})`),
      rfc,
    },
  });
  // send BGP EVPN UPDATE packet over TCP/179
  sendEvpnUpdatePacket(sim, fromVtep, toVtep, { routeType, routeLabel: routeName, vni, mac, ip, seq, prefix });
  // remote VTEP receives and installs route + forwarding entry
  sim.at(35, () => {
    sim.emit('app.recv', {
      node: toVtep,
      data: { action: 'evpn.update', routeType, routeName, vni, mac, ip, seq },
    });
    upsertEvpnRib(sim, toVtep, {
      type: `${routeType} (${routeName})`,
      prefix,
      vni: String(vni),
      nextHop: vtepIp(sim, fromVtep),
      seq: String(seq),
    }, L(`从 ${fromVtep} 收到 EVPN UPDATE，写入 EVPN RIB`, `EVPN UPDATE received from ${fromVtep}; install EVPN RIB`), rfc);
    if (routeType === 2) {
      const existing = sim.table(toVtep, 'vxlan.vtep').rows.find((r) => r.cells.mac.toLowerCase() === mac.toLowerCase() && Number(r.cells.vni) === vni);
      const oldSeq = existing?.meta?.evpnSeq !== undefined ? Number(existing.meta.evpnSeq) : -1;
      if (seq >= oldSeq) {
        upsertVtepForward(sim, toVtep, mac, vtepIp(sim, fromVtep), vni, L(`EVPN MAC/IP 路由安装：${mac} → ${vtepIp(sim, fromVtep)}（VNI ${vni}）`, `EVPN MAC/IP route installed: ${mac} → ${vtepIp(sim, fromVtep)} (VNI ${vni})`));
        const row = sim.table(toVtep, 'vxlan.vtep').rows.find((r) => r.cells.mac.toLowerCase() === mac.toLowerCase() && Number(r.cells.vni) === vni);
        if (row) {
          sim.emit('table.update', {
            node: toVtep,
            table: { kind: 'vxlan.vtep', rowId: row.id },
            data: { row: { ...row, meta: { ...(row.meta ?? {}), evpnSeq: seq } }, tableKind: 'vxlan.vtep' },
          });
        }
        sim.emit('proto.decision', {
          node: toVtep,
          data: {
            kind: 'evpn.mac-learn',
            vni, mac, ip, vtep: vtepIp(sim, fromVtep), seq,
            note: L(`控制平面学习：远端 VTEP 从 EVPN Type 2 路由直接安装 ${mac} → ${vtepIp(sim, fromVtep)}，无需泛洪学习`, `Control-plane learning: remote VTEP installs ${mac} → ${vtepIp(sim, fromVtep)} directly from EVPN Type 2 route; no data-plane flooding needed`),
            rfc: 'RFC 7432 §7.2',
          },
        });
      } else {
        sim.emit('proto.decision', {
          node: toVtep,
          data: {
            kind: 'evpn.seq-ignore',
            vni, mac, seq, oldSeq,
            note: L(`路由序列号 ${seq} 小于已有 ${oldSeq}，忽略旧路由`, `Route sequence ${seq} is older than existing ${oldSeq}; ignore`),
            rfc: 'RFC 7432 §7.7',
          },
        });
      }
    }
  });
}

export const evpnActions = {
  'evpn.advertise'(sim: Sim, args: any) {
    const fromVtep = String(args.fromVtep ?? args.from);
    const toVtep = String(args.toVtep ?? args.to);
    const vni = Number(args.vni ?? sim.param('evpn.vni', 100));
    const mac = String(args.mac ?? '00:aa:00:00:00:01');
    const ip = String(args.ip ?? '10.1.0.1');
    const routeType = Number(args.routeType ?? 2);
    const seq = Number(args.seq ?? 1);
    advertiseMacIp(sim, fromVtep, toVtep, vni, mac, ip, routeType, seq);
  },
  'evpn.learn'(sim: Sim, args: any) {
    evpnActions['evpn.advertise'](sim, args);
  },
  'evpn.unicast'(sim: Sim, args: any) {
    const fromVtep = String(args.fromVtep ?? args.from);
    const toVtep = String(args.toVtep ?? args.to);
    const vni = Number(args.vni ?? sim.param('evpn.vni', 100));
    const dstMac = String(args.innerDstMac ?? '00:bb:00:00:00:02');
    const srcMac = String(args.innerSrcMac ?? '00:aa:00:00:00:01');
    const entry = sim.table(fromVtep, 'vxlan.vtep').rows.find((r) => r.cells.mac.toLowerCase() === dstMac.toLowerCase() && Number(r.cells.vni) === vni);
    sim.emit('proto.decision', {
      node: fromVtep,
      data: {
        kind: 'evpn.known-unicast',
        vni, dstMac,
        known: !!entry,
        nextHopVtep: entry?.cells.vtep,
        note: entry
          ? L(`已知单播：VTEP 表命中 ${dstMac} → ${entry.cells.vtep}，直接单播 VXLAN 封装，不泛洪`, `Known unicast: VTEP table hit ${dstMac} → ${entry.cells.vtep}; direct unicast VXLAN encapsulation, no flooding`)
          : L(`VTEP 表未命中 ${dstMac}；若 EVPN 已通告则应命中`, `VTEP table miss for ${dstMac}; EVPN advertisement should have populated it`),
        rfc: 'RFC 7432 §7.2',
      },
    });
    if (entry) {
      vxlanActions['vxlan.unicast'](sim, {
        fromVtep, toVtep: args.toVtep ?? toVtep, vni,
        innerSrcMac: srcMac, innerDstMac: dstMac,
        innerSrcIp: args.innerSrcIp ?? '10.1.0.1', innerDstIp: args.innerDstIp ?? '10.1.0.2',
      });
    }
  },
  'evpn.migrate'(sim: Sim, args: any) {
    const oldVtep = String(args.oldVtep ?? args.fromVtep ?? args.from);
    const newVtep = String(args.newVtep ?? args.toVtep ?? args.to);
    const peerVtep = String(args.peerVtep ?? args.observer ?? oldVtep);
    const vni = Number(args.vni ?? sim.param('evpn.vni', 100));
    const mac = String(args.mac ?? '00:aa:00:00:00:01');
    const ip = String(args.ip ?? '10.1.0.1');
    const seq = Number(args.seq ?? 2);
    sim.emit('explain.marker', {
      node: newVtep,
      data: { text: L(`主机 ${mac} 从 ${oldVtep} 迁移到 ${newVtep}；新 VTEP 以更大序列号 ${seq} 通告 Type 2 路由`, `Host ${mac} migrated from ${oldVtep} to ${newVtep}; new VTEP advertises Type 2 route with higher sequence ${seq}`) },
    });
    // withdraw old route on old VTEP
    const oldRow = sim.table(oldVtep, 'evpn.rib').rows.find((r) => r.cells.prefix.startsWith(mac));
    if (oldRow) sim.removeTableRow(oldVtep, 'evpn.rib', oldRow.id, L('主机迁移，撤销旧路由', 'Host migrated; withdraw old route'), 'RFC 7432 §7.7');
    advertiseMacIp(sim, newVtep, peerVtep, vni, mac, ip, 2, seq);
  },
};

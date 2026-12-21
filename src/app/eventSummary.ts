import type { Scenario, SimEvent } from '../engine/types.ts';
import { pick } from '../i18n/lang.ts';
import { tableKindLabels } from '../i18n/labels.ts';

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

function reasonText(reason: unknown): string | undefined {
  if (typeof reason === 'string') return reason;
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
  switch (ev.kind) {
    case 'net.tx': {
      const from = d.fromNode ?? ev.node;
      const fromIface = ifaceLabel(sc, from, ev.iface ?? d.iface);
      const to = d.toNode ?? '?';
      parts.push('net.tx', `${from ?? '?'}${fromIface ? '·' + fromIface : ''} → ${to}`, link, packetId);
      break;
    }
    case 'net.rx': {
      const from = d.fromNode ?? '?';
      const to = ev.node ?? d.node;
      const toIface = ifaceLabel(sc, to, ev.iface ?? d.iface);
      parts.push('net.rx', `${from} → ${to ?? '?'}${toIface ? '·' + toIface : ''}`, link, packetId);
      break;
    }
    case 'net.flood': {
      const ports = Array.isArray(d.ports)
        ? d.ports.map((p: string) => ifaceLabel(sc, ev.node, p) ?? p).join(',')
        : '';
      const reason = reasonText(d.reason);
      parts.push('net.flood', `${ev.node ?? ''}${iface ? '·' + iface : ''}`, ports ? `${reason ? reason + ' ' : ''}→ ${ports}` : reason, packetId);
      break;
    }
    case 'net.drop':
      parts.push('net.drop', `${ev.node ?? ''}${iface ? '·' + iface : ''}`, reasonText(d.reason), link, packetId);
      break;
    case 'net.link':
      parts.push('net.link', link, d.up === false ? 'down' : d.up === true ? 'up' : undefined, reasonText(d.reason));
      break;
    case 'app.send':
    case 'app.recv':
      parts.push(ev.kind, `${ev.node ?? ''}${iface ? '·' + iface : ''}`, d.action, packetId);
      break;
    case 'table.insert':
    case 'table.update':
    case 'table.remove':
    case 'table.age': {
      const kind = ev.table?.kind ?? d.tableKind;
      const kindLabel = kind ? pick((tableKindLabels as Record<string, { zh: string; en: string }>)[kind]) ?? kind : undefined;
      const rowId = ev.table?.rowId ?? d.row?.id ?? d.rowId;
      parts.push(ev.kind, ev.node, kindLabel, rowId);
      break;
    }
    case 'proto.state': {
      const transition = d.to !== undefined
        ? (d.from !== undefined ? `${d.from} → ${d.to}` : String(d.to))
        : undefined;
      parts.push('proto.state', ev.node, d.machine, transition);
      break;
    }
    case 'proto.decision':
      parts.push('proto.decision', ev.node, d.kind, typeof d.winner === 'string' ? `→ ${d.winner}` : undefined);
      break;
    case 'proto.timer':
      parts.push('proto.timer', ev.node, d.timer, d.phase);
      break;
    default:
      parts.push(ev.kind, ev.node, reasonText(d.reason), d.action ?? d.kind, d.timer);
      break;
  }
  return parts.filter((p): p is string => !!p && String(p).length > 0).join(' · ');
}

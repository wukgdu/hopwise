import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import {
  scenario, simState, time, selectedPacket, selectedNode, highlight, setHighlight, setSelectedPacket,
  setSelectedNode, setDrawerTab, setSelectedTableKind, currentEvent, clearHighlight,
  userSelectNode, userSelectTable, drawerCollapsed, setDrawerCollapsed, loading,
} from '../app/store.ts';
import { pick, t } from '../i18n/lang.ts';
import { protoMeta, eventKindColors } from '../i18n/labels.ts';
import type { Link, Node, PacketState, ProtoId } from '../engine/types.ts';
import { layerFields } from '../engine/packet.ts';
import { eventLinkId, eventPacketId, eventSummary } from '../app/eventSummary.ts';

function nodePos(sc: any, id: string): { x: number; y: number } {
  const n = sc?.topology.nodes.find((x: any) => x.id === id);
  return n ? { x: n.x, y: n.y } : { x: 400, y: 260 };
}

function linkEndpoints(sc: any, linkId: string | undefined, fromNode: string | undefined): { a: { x: number; y: number }; b: { x: number; y: number } } | undefined {
  if (!linkId) return undefined;
  const l = sc?.topology.links.find((x: any) => x.id === linkId);
  if (!l) return undefined;
  const pa = edgePort(sc, l, 'a');
  const pb = edgePort(sc, l, 'b');
  const A = pa ? { x: pa.dotX, y: pa.dotY } : nodePos(sc, l.a.node);
  const B = pb ? { x: pb.dotX, y: pb.dotY } : nodePos(sc, l.b.node);
  return l.a.node === fromNode ? { a: A, b: B } : { a: B, b: A };
}

interface PortGeometry {
  nodeLabel: string;
  iface: string;
  dotX: number;
  dotY: number;
  cx: number;
  cy: number;
  w: number;
}

function edgePort(sc: any, link: any, side: 'a' | 'b'): PortGeometry | undefined {
  const ep = side === 'a' ? link.a : link.b;
  const peer = side === 'a' ? link.b : link.a;
  const node = sc?.topology?.nodes?.find((n: any) => n.id === ep.node);
  if (!node) return undefined;
  const from = nodePos(sc, ep.node);
  const to = nodePos(sc, peer.node);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  let r = 32;
  if (node.kind === 'router') r = 28;
  else if (node.kind === 'vtep') r = 30;
  else {
    const hw = node.kind === 'host' ? 34 : 30;
    const hh = node.kind === 'host' ? (uy < 0 ? 24 : 16) : (uy < 0 ? 24 : 18);
    r = Math.min(hw / Math.max(Math.abs(ux), 1e-6), hh / Math.max(Math.abs(uy), 1e-6));
  }
  r += 1;
  const dotX = from.x + ux * r;
  const dotY = from.y + uy * r;
  const cx = dotX + ux * 20 + uy * 14;
  const cy = dotY + uy * 20 - ux * 14;
  const iface = String(node.ifaces?.find((i: any) => i.id === ep.iface)?.name ?? ep.iface ?? '');
  const w = Math.max(28, iface.length * 7 + 10);
  return { nodeLabel: String(node.label ?? node.id), iface, dotX, dotY, cx, cy, w };
}

function linkPorts(sc: any, link: any): PortGeometry[] {
  const out: PortGeometry[] = [];
  const a = edgePort(sc, link, 'a');
  const b = edgePort(sc, link, 'b');
  if (a) out.push(a);
  if (b) out.push(b);
  return out;
}

function packetProto(p: PacketState): ProtoId {
  if (p.layers.some((l) => l.proto === 'vxlan')) return 'vxlan';
  const inner = [...p.layers].reverse().find((l) => l.proto !== 'ethernet' && l.proto !== 'vlan' && l.proto !== 'vxlan');
  const vlan = p.layers.find((l) => l.proto === 'vlan');
  if (vlan && !inner) return 'vlan';
  if (inner) {
    if (inner.proto === 'icmpv6') return 'icmp';
    if (inner.proto === 'bgp') return 'bgp';
    return inner.proto;
  }
  return p.layers[0]?.proto ?? 'ethernet';
}

function innerProtoAfterVxlan(p: PacketState): ProtoId {
  const idx = p.layers.findIndex((l) => l.proto === 'vxlan');
  if (idx < 0) return packetProto(p);
  const next = p.layers.slice(idx + 1).find((l) => l.proto !== 'ethernet' && l.proto !== 'vlan');
  return next?.proto ?? 'ipv4';
}

function colorOfProto(proto: ProtoId): string {
  return `var(${protoMeta[proto]?.colorVar ?? '--text-muted'})`;
}

function hashId(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

export default function Stage() {
  const [hoverNode, setHoverNode] = createSignal<string | undefined>();
  const [hoverLink, setHoverLink] = createSignal<string | undefined>();
  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [dragging, setDragging] = createSignal(false);
  let didDrag = false;
  let dragStart = { x: 0, y: 0, panX: 0, panY: 0, pointerId: -1 };

  createEffect(() => scenario()?.id, () => { setZoom(1); setPan({ x: 0, y: 0 }); });

  function resetView() { setZoom(1); setPan({ x: 0, y: 0 }); }

  function svgPoint(e: { clientX: number; clientY: number }, svg: SVGSVGElement | null): { x: number; y: number } {
    if (svg && typeof svg.createSVGPoint === 'function' && svg.getScreenCTM()) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX; pt.y = e.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
      return { x: p.x, y: p.y };
    }
    return { x: e.clientX, y: e.clientY };
  }

  function onStagePointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    // 只在空白画布上拖动平移；节点、链路和报文保持可点击
    if ((e.target as Element | null)?.closest?.('[data-stage-hit]')) return;
    didDrag = false;
    dragStart = { x: e.clientX, y: e.clientY, panX: pan().x, panY: pan().y, pointerId: e.pointerId };
    (e.currentTarget as SVGSVGElement).setPointerCapture?.(e.pointerId);
  }

  function onStagePointerMove(e: PointerEvent) {
    if (dragStart.pointerId !== e.pointerId) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    if (!didDrag && Math.hypot(dx, dy) > 3) { didDrag = true; setDragging(true); }
    if (!didDrag) return;
    const svg = e.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    const ratio = Math.min(rect.width / viewW, rect.height / viewH) || 1;
    const z = zoom();
    setPan({ x: dragStart.panX + dx / (ratio * z), y: dragStart.panY + dy / (ratio * z) });
  }

  function onStagePointerUp(e: PointerEvent) {
    if (dragStart.pointerId !== e.pointerId) return;
    dragStart.pointerId = -1;
    setDragging(false);
    (e.currentTarget as SVGSVGElement).releasePointerCapture?.(e.pointerId);
  }

  function onStageWheel(e: WheelEvent) {
    e.preventDefault();
    const svg = e.currentTarget as SVGSVGElement;
    const pos = svgPoint(e, svg);
    const old = zoom();
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const next = Math.max(0.35, Math.min(4, old * factor));
    const cur = pan();
    setPan({ x: pos.x - (pos.x - cur.x) * (next / old), y: pos.y - (pos.y - cur.y) * (next / old) });
    setZoom(next);
  }
  const sc = scenario;
  const st = simState;
  const viewW = 900;
  const viewH = 520;

  function findNodeForMachine(machine: string): string | undefined {
    const state = st();
    if (!state) return undefined;
    for (const node of Object.values(state.nodes)) {
      if (node.machines[machine]) return node.id;
    }
    const parts = machine.split(':');
    if (parts.length > 1 && state.nodes[parts[1]]) return parts[1];
    return undefined;
  }

  function isNodeHighlighted(id: string): boolean {
    const h = highlight();
    if (!h) return false;
    if (h.type === 'node') return h.id === id;
    if (h.type === 'row') return (h.nodeId ?? '') === id;
    if (h.type === 'state') return findNodeForMachine(h.machine) === id;
    return false;
  }

  function isLinkHighlighted(id: string): boolean {
    const h = highlight();
    return h?.type === 'link' && h.id === id;
  }

  function isPacketHighlighted(id: string): boolean {
    const h = highlight();
    if (h?.type === 'packet') return h.id === id;
    if ((h?.type === 'field' || h?.type === 'layer') && h.packetId === id) return true;
    return selectedPacket() === id;
  }

  function currentEventPacketId(): string | undefined {
    return eventPacketId(currentEvent());
  }

  function currentEventLinkId(): string | undefined {
    return eventLinkId(currentEvent());
  }

  function linkById(id: string): Link | undefined {
    return st()?.links[id];
  }

  function nodeKindLabel(kind: string): string {
    switch (kind) {
      case 'host': return t('hostKind');
      case 'switch': return t('switchKind');
      case 'router': return t('routerKind');
      default: return t('vtepKind');
    }
  }

  function packetPosition(p: PacketState): { x: number; y: number } | undefined {
    const eps = linkEndpoints(sc(), p.linkId, p.fromNode);
    if (!eps) {
      if (p.toNode) return nodePos(sc(), p.toNode);
      if (p.fromNode) return nodePos(sc(), p.fromNode);
      return undefined;
    }
    const prog = p.status === 'dropped' ? 0.5 : Math.max(0, Math.min(1, p.progress));
    return { x: eps.a.x + (eps.b.x - eps.a.x) * prog, y: eps.a.y + (eps.b.y - eps.a.y) * prog };
  }

  function visiblePackets(): PacketState[] {
    const state = st();
    if (!state) return [];
    const now = time();
    return Object.values(state.packets).filter((p) => {
      if (p.status === 'in-flight') return true;
      if (p.status === 'dropped') {
        const ref = p.arriveT ?? p.txT + 30;
        return now >= p.txT && now <= ref + 180;
      }
      if (p.status === 'arrived') {
        return p.arriveT !== undefined && now - p.arriveT <= 20 && now >= (p.arriveT ?? 0);
      }
      return false;
    });
  }

  const renderPackets = createMemo(() => {
    const list = visiblePackets();
    const placedLabels: Array<{ x: number; y: number }> = [];
    const out: Array<{ p: PacketState; x: number; y: number; showLabel: boolean; emphasize: boolean; proto: ProtoId; isVxlan: boolean; innerProto: ProtoId }> = [];
    const activePid = currentEventPacketId();
    const activeSel = selectedPacket();
    for (const p of list) {
      const pos = packetPosition(p);
      if (!pos) continue;
      const h = hashId(p.id);
      const jitterX = ((h % 5) - 2) * 2.5;
      const jitterY = (((h >> 3) % 3) - 1) * 5;
      const x = pos.x + jitterX;
      const y = pos.y + jitterY;
      const emphasize = p.id === activePid || p.id === activeSel;
      let showLabel = p.status === 'in-flight' || emphasize;
      if (showLabel) {
        const lx = x;
        const ly = y - 9;
        const collides = placedLabels.some((q) => Math.abs(q.x - lx) < 58 && Math.abs(q.y - ly) < 15);
        if (collides && !emphasize) showLabel = false;
        else placedLabels.push({ x: lx, y: ly });
      }
      out.push({ p, x, y, showLabel, emphasize, proto: packetProto(p), isVxlan: p.layers.some((l) => l.proto === 'vxlan'), innerProto: p.layers.some((l) => l.proto === 'vxlan') ? innerProtoAfterVxlan(p) : packetProto(p) });
    }
    return out;
  });

  function noteText(): string | undefined {
    const ev = currentEvent();
    if (!ev) return undefined;
    const d: any = ev.data ?? {};
    if (d.note && typeof d.note === 'object') return pick(d.note);
    if (d.text && typeof d.text === 'object') return pick(d.text);
    if (d.reason && typeof d.reason === 'object') return pick(d.reason);
    return undefined;
  }

  return (
    <div class="stage-wrap">
      <Show when={sc()} fallback={<div class="stage-empty">{t('loading')}</div>}>
        <div class="stage-note">
          <strong>{eventSummary(currentEvent(), sc())}</strong>
          <Show when={noteText()}>{(n) => <div>{n()}</div>}</Show>
        </div>
        <div class="stage-toolbar">
          <button class="icon-btn" title={t('zoomOut')} aria-label={t('zoomOut')} onClick={() => { const old = zoom(); const next = Math.max(0.35, old / 1.2); setZoom(next); }}>－</button>
          <span class="badge" style={{ 'align-self': 'center' }}>{Math.round(zoom() * 100)}%</span>
          <button class="icon-btn" title={t('zoomIn')} aria-label={t('zoomIn')} onClick={() => setZoom(Math.min(4, zoom() * 1.2))}>＋</button>
          <button class="icon-btn" title={t('fitView')} aria-label={t('fitView')} onClick={() => resetView()}>⤢</button>
        </div>
        <svg
          class="stage-svg"
          role="img"
          aria-label={`${t('scenario')}: ${pick(sc()!.title)}`}
          viewBox={`0 0 ${viewW} ${viewH}`}
          preserveAspectRatio="xMidYMid meet"
          style={{ cursor: dragging() ? 'grabbing' : 'grab', 'touch-action': 'none', 'user-select': 'none' }}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
          onWheel={onStageWheel}
          onClick={() => { if (!didDrag) clearHighlight(); didDrag = false; }}
        >
          <defs>
            <pattern id="vxlan-stripes" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--surface-muted)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--border)" stroke-width="1.5" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={viewW} height={viewH} fill="var(--surface)" />
          <g transform={`translate(${pan().x},${pan().y}) scale(${zoom()})`}>
          {/* links */}
          <For each={sc()!.topology.links}>
            {(l, idx) => {
              const link = () => linkById(l.id);
              const A = () => nodePos(sc(), l.a.node);
              const B = () => nodePos(sc(), l.b.node);
              const up = () => link()?.up ?? true;
              const hl = () => isLinkHighlighted(l.id) || hoverLink() === l.id || currentEventLinkId() === l.id;
              const mid = () => ({ x: (A().x + B().x) / 2, y: (A().y + B().y) / 2 });
              const label = () => {
                const parts = [l.id];
                const lk = link();
                if (lk?.cost !== undefined) parts.push(`cost ${lk.cost}`);
                else if (l.cost !== undefined) parts.push(`cost ${l.cost}`);
                if (lk && lk.loss > 0) {
                  const mode = lk.lossMode ?? 'first';
                  if (mode === 'random') parts.push(`${t('lossModeRandom')} ${(lk.loss * 100).toFixed(0)}%`);
                  else if (mode === 'every-n') parts.push(`${t('lossModeEveryN')}(${Math.max(1, Math.floor(lk.lossEvery ?? 3))})`);
                  else parts.push(t('lossModeFirst'));
                }
                if (lk && lk.mtu !== 1500) parts.push(`MTU ${lk.mtu}`);
                return parts.join(' · ');
              };
              return (
                <g>
                  <line
                    data-stage-hit="link"
                    x1={A().x} y1={A().y} x2={B().x} y2={B().y}
                    stroke={hl() ? 'var(--highlight)' : up() ? 'var(--border)' : 'var(--danger)'}
                    stroke-width={hl() ? 3 : 2}
                    stroke-dasharray={up() ? undefined : '6 5'}
                    style={{ cursor: 'pointer' }}
                    onMouseEnter={() => setHoverLink(l.id)}
                    onMouseLeave={() => setHoverLink(undefined)}
                    onClick={(e) => { e.stopPropagation(); if (didDrag) return; setHighlight({ type: 'link', id: l.id }); }}
                  />
                  <rect
                    x={mid().x - label().length * 3.2} y={mid().y + 8 + (idx() % 2) * 18}
                    width={label().length * 6.4 + 8} height="16" rx="4"
                    fill="var(--surface)" opacity="0.92"
                  />
                  <text class="link-label" x={mid().x} y={mid().y + 20 + (idx() % 2) * 18} text-anchor="middle">
                    {label()}
                  </text>
                  <Show when={!up()}>
                    <text x={mid().x + 12} y={mid().y + 44 + (idx() % 2) * 18} fill="var(--danger)" font-size="12">✕ {t('linkDown')}</text>
                  </Show>
                  <Show when={hoverLink() === l.id && !isLinkHighlighted(l.id)}>
                    <text x={mid().x} y={mid().y + 44 + (idx() % 2) * 18} text-anchor="middle" font-size="12" fill="var(--highlight)">
                      {t('clickToHighlight')}
                    </text>
                  </Show>
                </g>
              );
            }}
          </For>
          {/* nodes */}
          <For each={sc()!.topology.nodes}>
            {(n) => {
              const pos = () => nodePos(sc(), n.id);
              const stateNode = () => st()?.nodes[n.id];
              const hl = () => isNodeHighlighted(n.id) || hoverNode() === n.id;
              const sel = () => selectedNode() === n.id;
              const stroke = () => hl() ? 'var(--highlight)' : sel() ? 'var(--primary)' : 'var(--border)';
              const up = () => stateNode()?.ifaces.every((i) => i.up) ?? true;
              return (
                <g
                  data-stage-hit="node"
                  transform={`translate(${pos().x},${pos().y})`}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoverNode(n.id)}
                  onMouseLeave={() => setHoverNode(undefined)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (didDrag) return;
                    userSelectNode(n.id);
                    setHighlight({ type: 'node', id: n.id });
                    setDrawerTab('tables');
                    setDrawerCollapsed(false);
                    const tables = stateNode()?.tables ?? {};
                    const kinds = Object.keys(tables);
                    const evKind = currentEvent()?.node === n.id ? currentEvent()?.table?.kind : undefined;
                    const first = (evKind && kinds.includes(evKind) ? evKind : kinds[0]);
                    if (first) userSelectTable(first as any);
                    else setSelectedTableKind(undefined);
                  }}
                >
                  <Show when={n.kind === 'host'}>
                    <rect x="-34" y="-24" width="68" height="40" rx="8" fill="var(--surface)" stroke={stroke()} stroke-width={hl() || sel() ? 2.5 : 1.5} />
                    <rect x="-22" y="-14" width="44" height="20" rx="3" fill="var(--surface-muted)" stroke="var(--border)" />
                    <line x1="-10" y1="22" x2="10" y2="22" stroke="var(--border)" stroke-width="2" />
                  </Show>
                  <Show when={n.kind === 'switch'}>
                    <rect x="-30" y="-24" width="60" height="42" rx="4" fill="var(--surface)" stroke={stroke()} stroke-width={hl() || sel() ? 2.5 : 1.5} />
                    <path d="M-18 -10 H18 M18 -10 L12 -15 M18 -10 L12 -5 M18 4 H-18 M-18 4 L-12 -1 M-18 4 L-12 9" fill="none" stroke="var(--text-muted)" stroke-width="1.5" />
                  </Show>
                  <Show when={n.kind === 'router'}>
                    <circle cx="0" cy="-4" r="26" fill="var(--surface)" stroke={stroke()} stroke-width={hl() || sel() ? 2.5 : 1.5} />
                    <path d="M-11 -4 H11 M-11 -4 L-6 -8 M-11 -4 L-6 0 M11 -4 L6 -8 M11 -4 L6 0 M0 -15 V7 M0 -15 L-4 -10 M0 -15 L4 -10 M0 7 L-4 2 M0 7 L4 2" fill="none" stroke="var(--text-muted)" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
                  </Show>
                  <Show when={n.kind === 'vtep'}>
                    <polygon points="0,-30 28,-16 28,12 0,26 -28,12 -28,-16" fill="var(--surface)" stroke={stroke()} stroke-width={hl() || sel() ? 2.5 : 1.5} />
                    <text x="0" y="-2" text-anchor="middle" font-size="12" fill="var(--text-muted)">VTEP</text>
                  </Show>
                  <text x="0" y={n.kind === 'host' ? 38 : 44} text-anchor="middle" font-size="13" font-weight="600" fill="var(--text)">{n.label}</text>
                  <Show when={!up()}>
                    <text x="28" y="-8" fill="var(--danger)" font-size="12">✕</text>
                  </Show>
                  <title>{`${nodeKindLabel(n.kind)} ${n.label}`}</title>
                </g>
              );
            }}
          </For>
          {/* link endpoint ports */}
          <For each={sc()!.topology.links}>
            {(l) => {
              const hl = () => isLinkHighlighted(l.id) || hoverLink() === l.id || currentEventLinkId() === l.id;
              return (
                <g pointer-events="none">
                  <For each={linkPorts(sc(), l)}>
                    {(p) => (
                      <g>
                        <circle
                          cx={p.dotX} cy={p.dotY} r="3"
                          fill="var(--surface)"
                          stroke={hl() ? 'var(--highlight)' : 'var(--text-muted)'}
                          stroke-width="1.5"
                        />
                        <rect
                          x={p.cx - p.w / 2} y={p.cy - 8}
                          width={p.w} height="16" rx="4"
                          fill="var(--surface)" opacity="0.96"
                          stroke={hl() ? 'var(--highlight)' : 'var(--border)'}
                          stroke-width="0.75"
                        />
                        <text
                          x={p.cx} y={p.cy + 4}
                          text-anchor="middle" font-size="12"
                          fill={hl() ? 'var(--highlight)' : 'var(--text-muted)'}
                        >{p.iface}</text>
                        <title>{`${p.nodeLabel} · ${p.iface}`}</title>
                      </g>
                    )}
                  </For>
                </g>
              );
            }}
          </For>
          {/* packets */}
          <For each={renderPackets()}>
            {(item) => {
              const p = item.p;
              const evHl = () => currentEventPacketId() === p.id;
              const hl = () => isPacketHighlighted(p.id) || evHl();
              return (
                <g
                  data-stage-hit="packet"
                  transform={`translate(${item.x},${item.y})`}
                  style={{ cursor: 'pointer', opacity: item.emphasize ? 1 : p.status === 'dropped' ? 0.7 : p.status === 'arrived' ? 0.5 : 1 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (didDrag) return;
                    setSelectedPacket(p.id);
                    setHighlight({ type: 'packet', id: p.id });
                    setDrawerTab('inspector');
                    setDrawerCollapsed(false);
                  }}
                >
                  <Show when={item.isVxlan} fallback={
                    <>
                      <rect x="-8" y="-5" width="16" height="10" rx="2" fill={colorOfProto(item.proto)} stroke={hl() ? 'var(--highlight)' : 'var(--border)'} stroke-width={hl() ? 2 : 1} />
                      <Show when={item.showLabel}>
                        <text x="0" y="-9" text-anchor="middle" font-size="12" fill={item.emphasize ? 'var(--text)' : 'var(--text-muted)'} style={{ 'paint-order': 'stroke', stroke: 'var(--surface)', 'stroke-width': '3px' }}>{item.emphasize ? `${protoMeta[item.proto]?.abbr} · ${p.id}` : protoMeta[item.proto]?.abbr}</text>
                      </Show>
                    </>
                  }>
                    <rect x="-10" y="-7" width="20" height="14" rx="2" fill="url(#vxlan-stripes)" stroke={hl() ? 'var(--highlight)' : 'var(--text-muted)'} stroke-width={hl() ? 2 : 1} stroke-dasharray="3 2" />
                    <rect x="-5" y="-3.5" width="10" height="7" rx="1" fill={colorOfProto(item.innerProto)} />
                    <Show when={item.showLabel}>
                      <text x="0" y="-11" text-anchor="middle" font-size="12" fill={item.emphasize ? 'var(--text)' : 'var(--text-muted)'} style={{ 'paint-order': 'stroke', stroke: 'var(--surface)', 'stroke-width': '3px' }}>{item.emphasize ? `VXLAN · ${p.id}` : 'VXLAN'}</text>
                    </Show>
                  </Show>
                  <Show when={hl()}>
                    <circle cx="0" cy="0" r={item.emphasize ? 20 : 18} fill="none" stroke="var(--highlight)" stroke-width={item.emphasize ? 2 : 1.5} stroke-dasharray={evHl() ? undefined : '3 3'} />
                  </Show>
                  <Show when={p.status === 'dropped'}>
                    <text x="10" y="14" font-size="12" fill="var(--danger)">✕</text>
                  </Show>
                  <title>{`${p.id} · ${p.status}${p.dropReason ? ' · ' + p.dropReason : ''}`}</title>
                </g>
              );
            }}
          </For>
          </g>
        </svg>
        <div class="stage-legend" aria-label={t('legend')}>
          <Show when={highlight()}>
            <span class="legend-item">
              <span class="legend-dot" style={{ background: 'var(--highlight)' }} />
              {highlight()!.type}
            </span>
          </Show>
          <For each={(['ethernet', 'vlan', 'arp', 'ipv4', 'ipv6', 'icmp', 'tcp', 'udp', 'ospf', 'bgp', 'vxlan'] as ProtoId[])}>
            {(proto) => (
              <span class="legend-item">
                <span class="legend-dot" style={{ background: colorOfProto(proto) }} />
                <span>{protoMeta[proto].abbr}</span>
              </span>
            )}
          </For>
          <span class="legend-item">{t('nodeLegend')}</span>
          <span class="legend-item">{t('linkLegend')}</span>
        </div>
      </Show>
      <Show when={!sc() && loading()}>
        <div class="stage-empty">{t('loading')}</div>
      </Show>
    </div>
  );
}

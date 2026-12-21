import type {
  EventKind, Link, Localized, Node, NodeSpec, Packet, ParamSpec, Row, Scenario, ScriptAction,
  SimEvent, SimState, SimTime, StateMachineInstance, TableKind, Timeline, Iface,
} from './types.ts';
import { createRng, type Rng } from './rng.ts';
import { applyEvent, emptyState, type TimelineWithInitial } from './timeline.ts';
import { createTable, makeRow, normalizePrefix, upsertRow, removeRow } from './tables.ts';
import { ipToInt, parseIPv6, networkAddress, sameSubnet } from './packet.ts';
import { actions } from './protocols/index.ts';

export interface TransmitOptions {
  packet: Packet;
  fromNode: string;
  iface?: string;
  linkId?: string;
  /** explicit destination when flooding to a known port */
  toNode?: string;
  delayMs?: number;
  onArrive?: (sim: Sim, nodeId: string, iface: string, link: Link) => void;
  onDrop?: (sim: Sim) => void;
  /** metadata passed through */
  origin?: string;
  target?: string;
}

interface ScheduledItem { t: SimTime; seq: number; fn: () => void }

function routePrefixMatch(prefix: string, dstIp: string, dstIsV6: boolean): number | undefined {
  const slash = prefix.indexOf('/');
  if (slash <= 0) return undefined;
  const net = prefix.slice(0, slash);
  const len = Number(prefix.slice(slash + 1));
  if (!Number.isInteger(len) || len < 0) return undefined;
  if (dstIsV6) {
    if (!net.includes(':') || len > 128) return undefined;
    try {
      const a = parseIPv6(dstIp);
      const n = parseIPv6(net);
      const shift = BigInt(128 - len);
      return (a >> shift) === (n >> shift) ? len : undefined;
    } catch {
      return undefined;
    }
  }
  if (net.includes(':') || len > 32) return undefined;
  try {
    const a = ipToInt(dstIp) >>> 0;
    const n = ipToInt(net) >>> 0;
    const mask = len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0;
    return ((a & mask) >>> 0) === ((n & mask) >>> 0) ? len : undefined;
  } catch {
    return undefined;
  }
}

export interface SimOptions {
  params?: Record<string, number | string | boolean>;
  faultOverrides?: Record<string, boolean>;
  /** PRNG seed; only consumed when a link uses lossMode='random'. */
  seed?: number;
}

export class Sim {
  scenario: Scenario;
  rng: Rng;
  state: SimState;
  events: SimEvent[] = [];
  now = 0;
  private seq = 0;
  private eventSeq = 0;
  private packetSeq = 0;
  private queue: ScheduledItem[] = [];
  private hooks: Array<(sim: Sim, linkId: string) => void> = [];
  private lossSeen = new Map<string, number>();
  params: Record<string, number | string | boolean> = {};
  private faultOverrides: Record<string, boolean>;
  private setupPhase = true;

  constructor(scenario: Scenario, opts: SimOptions = {}) {
    this.scenario = scenario;
    this.faultOverrides = opts.faultOverrides ?? {};
    const seed = opts.seed ?? 0x5eed;
    this.rng = createRng(seed);
    this.params = {};
    for (const p of scenario.params) this.params[p.id] = p.default;
    Object.assign(this.params, opts.params ?? {});
    this.state = emptyState();
    this.buildTopology();
  }

  param(id: string, fallback: number | string | boolean = 0): any {
    return this.params[id] ?? fallback;
  }

  private buildTopology() {
    const nodes: Record<string, Node> = {};
    const links: Record<string, Link> = {};
    for (const ns of this.scenario.topology.nodes) {
      nodes[ns.id] = {
        id: ns.id,
        kind: ns.kind,
        label: ns.label,
        x: ns.x, y: ns.y,
        ifaces: ns.ifaces.map((i) => ({
          id: i.id,
          name: i.name,
          mac: i.mac,
          ip: i.ip,
          ipv6Prefix: i.ipv6Prefix,
          mask: i.mask,
          mtu: i.mtu ?? 1500,
          up: true,
          cost: i.cost,
          vlan: i.vlan,
          ospf: i.ospf,
        })),
        tables: {},
        machines: {},
        asn: ns.asn,
        routerId: ns.routerId,
        bridgePriority: ns.bridgePriority,
      };
    }
    for (const ls of this.scenario.topology.links) {
      links[ls.id] = {
        id: ls.id,
        a: ls.a, b: ls.b,
        layer: ls.layer ?? 'L2',
        up: true,
        delayMs: ls.delayMs ?? 10,
        loss: ls.loss ?? 0,
        lossMode: ls.lossMode ?? 'first',
        lossEvery: ls.lossEvery,
        mtu: ls.mtu ?? 1500,
        cost: ls.cost,
      };
    }
    // apply faults
    for (const f of this.scenario.faults) {
      if (!this.faultOverrides[f.id]) continue;
      switch (f.kind) {
        case 'link-down': if (links[f.target]) links[f.target].up = false; break;
        case 'iface-down': {
          const [nodeId, ifaceId] = f.target.split('.');
          const n = nodes[nodeId];
          const i = n?.ifaces.find((x) => x.id === ifaceId || x.name === ifaceId);
          if (i) i.up = false;
          break;
        }
        case 'mtu': if (links[f.target]) links[f.target].mtu = Number(f.value ?? 500); break;
        case 'loss':
          if (links[f.target]) {
            links[f.target].loss = Number(f.value ?? 0.2);
            if (f.lossMode !== undefined) links[f.target].lossMode = f.lossMode;
            if (f.lossEvery !== undefined) links[f.target].lossEvery = f.lossEvery;
          }
          break;
        case 'cost': {
          if (links[f.target]) links[f.target].cost = Number(f.value ?? 100);
          else {
            const [nodeId, ...rest] = f.target.split('.');
            const n = nodes[nodeId];
            const i = n?.ifaces.find((x) => x.id === rest.join('.') || x.name === rest.join('.'));
            if (i) i.cost = Number(f.value ?? 100);
          }
          break;
        }
        case 'param': this.params[f.target] = f.value ?? true; break;
      }
    }
    this.state.nodes = nodes;
    this.state.links = links;
  }

  packetId(prefix = 'p'): string {
    return `${prefix}-${++this.packetSeq}`;
  }

  // ---- event & scheduling primitives ----

  emit<T = any>(kind: EventKind, fields: Omit<SimEvent<T>, 'id' | 't' | 'kind' | 'data'> & { data?: T }, data?: T): SimEvent<T> {
    const ev: SimEvent<T> = {
      id: `e${++this.eventSeq}`,
      t: this.now,
      kind,
      ...fields,
      data: (data ?? fields.data ?? {}) as T,
    };
    this.events.push(ev);
    applyEvent(this.state, ev);
    return ev;
  }

  schedule(t: SimTime, fn: () => void): void {
    const item: ScheduledItem = { t: Math.max(t, this.now), seq: ++this.seq, fn };
    // insertion sort into queue
    let i = this.queue.length - 1;
    while (i >= 0 && (this.queue[i].t > item.t || (this.queue[i].t === item.t && this.queue[i].seq > item.seq))) i--;
    this.queue.splice(i + 1, 0, item);
  }

  at(delay: SimTime, fn: () => void): void {
    this.schedule(this.now + delay, fn);
  }

  run(): Timeline {
    // setup events: table initial rows and initial link state
    this.now = 0;
    this.emitInitialize();
    this.setupPhase = false;
    // schedule script actions
    for (const act of this.scenario.script) {
      const t = act.at === 'start' ? 0 : act.at;
      this.schedule(t, () => this.runAction(act));
    }
    while (this.queue.length > 0) {
      const item = this.queue.shift()!;
      this.now = Math.max(this.now, item.t);
      item.fn();
    }
    this.events.sort((a, b) => (a.t - b.t) || Number(a.id.slice(1)) - Number(b.id.slice(1)));
    // Keep the packet object accessible as an in-memory reference, but non-enumerable so
    // serialized timelines/events store only the packet id instead of duplicating every layer.
    for (const ev of this.events) {
      const d: any = ev.data;
      if (d && typeof d === 'object' && d.packet && typeof d.packet === 'object') {
        const pkt = d.packet;
        Object.defineProperty(d, 'packet', { value: pkt, enumerable: false, configurable: true, writable: true });
        if (!ev.packet && pkt.id) ev.packet = pkt.id;
      }
    }
    const duration = this.events.reduce((m, e) => Math.max(m, e.t), 0);
    const tl: TimelineWithInitial = {
      events: this.events,
      duration,
      initialState: structuredClone(this.initialStateSnapshot),
      seed: this.rng.seed,
    };
    return tl;
  }

  private initialStateSnapshot: SimState = emptyState();

  private emitInitialize() {
    // capture immutable initial topology with empty tables/machines
    this.initialStateSnapshot = structuredClone(this.state);
    for (const node of Object.values(this.state.nodes)) node.tables = {};
    for (const node of Object.values(this.state.nodes)) node.machines = {};
    this.initialStateSnapshot = {
      t: 0,
      nodes: structuredClone(this.state.nodes),
      links: structuredClone(this.state.links),
      packets: {},
    };
    // restore tables/machines in working state from original specs
    for (const ns of this.scenario.topology.nodes) {
      const node = this.state.nodes[ns.id];
      const init = ns.init;
      if (!init) continue;
      if (init.arp) {
        for (const a of init.arp) {
          const row = makeRow(`arp:${ns.id}:${a.ip}`, {
            ip: a.ip, mac: a.mac, iface: a.iface ?? '', type: 'static', age: '0',
          }, { source: { zh: '初始配置', en: 'Initial configuration' }, rfc: 'RFC 826' });
          this.emitTable(ns.id, 'arp', row, { zh: '初始 ARP 表项', en: 'Initial ARP entry' }, 'RFC 826');
        }
      }
      if (init.routes) {
        for (const r of init.routes) {
          const prefix = r.prefix.includes('/') ? normalizePrefix(r.prefix) : normalizePrefix(`${r.prefix}/32`);
          const row = makeRow(`route:${ns.id}:${prefix}`, {
            prefix, nextHop: r.nextHop, iface: r.iface, metric: String(r.metric ?? 0), source: r.source ?? 'connected',
          }, { source: { zh: r.source ?? '直连', en: r.source ?? 'connected' }, rfc: 'RFC 791 §3.1' });
          this.emitTable(ns.id, 'route', row, { zh: '初始路由表项', en: 'Initial route' }, 'RFC 791 §3.1');
        }
      }
      if (init.mac) {
        for (const m of init.mac) {
          const vlan = m.vlan ?? 1;
          const row = makeRow(`mac:${ns.id}:${m.mac}:${vlan}`, {
            mac: m.mac, port: m.port, vlan: String(vlan), type: 'static', age: '0',
          }, { source: { zh: '初始配置', en: 'Initial configuration' }, rfc: 'IEEE 802.3' });
          this.emitTable(ns.id, 'mac', row, { zh: '初始 MAC 表项', en: 'Initial MAC entry' }, 'IEEE 802.3');
        }
      }
      if (init.bgpPeers) {
        for (const p of init.bgpPeers) {
          const row = makeRow(`bgp.peer:${ns.id}:${p.peer}`, {
            peer: p.peer, remoteAs: String(p.remoteAs), state: 'Idle', holdTime: String(this.param('bgp.holdTime', 90)),
          }, { source: { zh: 'BGP 邻居配置', en: 'BGP peer configuration' }, rfc: 'RFC 4271 §4.2' });
          this.emitTable(ns.id, 'bgp.peer', row, { zh: '配置 BGP 邻居', en: 'Configure BGP peer' }, 'RFC 4271 §4.2');
        }
      }
    }
    // announce initial down links / faults
    for (const link of Object.values(this.state.links)) {
      if (!link.up) {
        this.emit('net.link', { link: link.id, data: { linkId: link.id, up: false, reason: 'fault-initial' } });
      }
    }
    this.emit('explain.marker', { data: { text: { zh: '场景初始化', en: 'Scenario initialised' } } });
  }

  private runAction(act: ScriptAction) {
    const handler = actions[act.action];
    if (!handler) {
      this.emit('explain.marker', { data: { text: { zh: `未实现动作: ${act.action}`, en: `Unknown action: ${act.action}` } } });
      return;
    }
    handler(this, act.args ?? {});
  }

  // ---- topology / table helpers ----

  node(id: string): Node {
    const n = this.state.nodes[id];
    if (!n) throw new Error(`Unknown node: ${id}`);
    return n;
  }

  link(id: string): Link {
    const l = this.state.links[id];
    if (!l) throw new Error(`Unknown link: ${id}`);
    return l;
  }

  iface(nodeId: string, key?: string): Iface | undefined {
    const n = this.state.nodes[nodeId];
    if (!n) return undefined;
    return n.ifaces.find((i) => i.id === key || i.name === key) ?? (key === undefined ? n.ifaces[0] : undefined);
  }

  linkForIface(nodeId: string, ifaceKey: string | undefined): { link: Link; peerNode: string; peerIface: Iface } | undefined {
    const n = this.state.nodes[nodeId];
    if (!n) return undefined;
    const iface = this.iface(nodeId, ifaceKey);
    for (const link of Object.values(this.state.links)) {
      for (const [side, other] of [[link.a, link.b], [link.b, link.a]] as const) {
        if (side.node === nodeId && (!iface || side.iface === iface.id || side.iface === iface.name || side.iface === ifaceKey)) {
          const peerIface = this.iface(other.node, other.iface);
          if (peerIface) return { link, peerNode: other.node, peerIface };
        }
      }
    }
    if (iface) {
      for (const link of Object.values(this.state.links)) {
        for (const [side, other] of [[link.a, link.b], [link.b, link.a]] as const) {
          if (side.node === nodeId && side.iface === iface.id) {
            const peerIface = this.iface(other.node, other.iface);
            if (peerIface) return { link, peerNode: other.node, peerIface };
          }
        }
      }
    }
    return undefined;
  }

  linksOf(nodeId: string): Link[] {
    return Object.values(this.state.links).filter((l) => l.a.node === nodeId || l.b.node === nodeId);
  }

  peerOf(link: Link, nodeId: string): { node: string; iface: string } {
    return link.a.node === nodeId ? link.b : link.a;
  }

  table(nodeId: string, kind: TableKind) {
    const n = this.state.nodes[nodeId];
    if (!n.tables[kind]) n.tables[kind] = createTable(kind);
    return n.tables[kind]!;
  }

  emitTable(
    nodeId: string,
    kind: TableKind,
    row: Row,
    reason: Localized,
    rfc: string,
    kindEvent: 'table.insert' | 'table.update' | 'table.remove' | 'table.age' = 'table.insert',
  ): SimEvent {
    const enriched: Row = { ...row, meta: { ...(row.meta ?? {}), reason, rfc, updatedAt: this.now } };
    return this.emit(kindEvent, {
      node: nodeId,
      table: { kind, rowId: row.id },
      data: { row: enriched, reason, rfc, tableKind: kind },
    });
  }

  updateTableRow(nodeId: string, kind: TableKind, row: Row, reason: Localized, rfc: string) {
    return this.emitTable(nodeId, kind, row, reason, rfc, 'table.update');
  }

  removeTableRow(nodeId: string, kind: TableKind, rowId: string, reason: Localized, rfc: string) {
    // emit then apply remove via timeline; applyEvent for table.remove uses data.remove? we use data.removeIds
    const ev = this.emit('table.remove', {
      node: nodeId,
      table: { kind, rowId },
      data: { rowId, reason, rfc, remove: [rowId], tableKind: kind },
    });
    const t = this.state.nodes[nodeId]?.tables[kind];
    if (t) removeRow(t, rowId);
    return ev;
  }

  timer(nodeId: string, name: string, durationMs: number, onExpire?: () => void, iface?: string): void {
    this.emit('proto.timer', { node: nodeId, iface, data: { timer: name, phase: 'start', durationMs } });
    const due = this.now + durationMs;
    this.schedule(due, () => {
      this.emit('proto.timer', { node: nodeId, iface, data: { timer: name, phase: 'expire', durationMs } });
      onExpire?.();
    });
  }

  changeLink(linkId: string, up: boolean, reason?: string): void {
    const link = this.state.links[linkId];
    if (!link) return;
    link.up = up;
    this.emit('net.link', { link: linkId, data: { linkId, up, reason } });
    if (!up) for (const hook of this.hooks) hook(this, linkId);
  }

  onLinkDown(hook: (sim: Sim, linkId: string) => void): void {
    this.hooks.push(hook);
  }

  // ---- packet transmission ----

  private shouldDropForLoss(link: Link): boolean {
    const mode = link.lossMode ?? 'first';
    if (mode === 'random') return this.rng.chance(link.loss);
    const seen = (this.lossSeen.get(link.id) ?? 0) + 1;
    this.lossSeen.set(link.id, seen);
    if (mode === 'every-n') {
      const n = Math.max(1, Math.floor(link.lossEvery ?? 3));
      return seen % n === 0;
    }
    return seen === 1;
  }

  transmit(opts: TransmitOptions): boolean {
    const { packet, fromNode } = opts;
    let resolved = opts.linkId
      ? (() => {
          const link = this.link(opts.linkId);
          const peer = this.peerOf(link, fromNode);
          return { link, peerNode: peer.node, peerIface: this.iface(peer.node, peer.iface) };
        })()
      : this.linkForIface(fromNode, opts.iface);
    if (!resolved || !resolved.peerIface) {
      this.emit('net.drop', { node: fromNode, iface: opts.iface, packet: packet.id, data: { packetId: packet.id, reason: 'no-route', packet } });
      return false;
    }
    const { link, peerNode, peerIface } = resolved;
    const toNode = opts.toNode ?? peerNode;
    const outIf = this.iface(fromNode, opts.iface);
    if (!link.up) {
      this.emit('net.drop', { node: fromNode, iface: outIf?.id, link: link.id, packet: packet.id, data: { packetId: packet.id, reason: 'link-down', packet, linkId: link.id } });
      return false;
    }
    if (outIf && !outIf.up) {
      this.emit('net.drop', { node: fromNode, iface: outIf.id, packet: packet.id, data: { packetId: packet.id, reason: 'iface-down', packet } });
      return false;
    }
    const delay = opts.delayMs ?? link.delayMs;
    const arriveT = this.now + delay;
    this.emit('net.tx', {
      node: fromNode, iface: outIf?.id, link: link.id, packet: packet.id,
      data: { packet, fromNode, toNode, linkId: link.id, iface: outIf?.id, arriveT, origin: opts.origin, target: opts.target },
    });
    if (link.loss > 0 && this.shouldDropForLoss(link)) {
      this.schedule(this.now + Math.max(1, delay / 2), () => {
        this.emit('net.drop', {
          node: fromNode, link: link.id, packet: packet.id,
          data: { packetId: packet.id, reason: 'loss', packet, linkId: link.id, toNode },
        });
        opts.onDrop?.(this);
      });
      return true;
    }
    this.schedule(arriveT, () => {
      this.emit('net.rx', {
        node: toNode, iface: peerIface.id, link: link.id, packet: packet.id,
        data: { packetId: packet.id, packet, node: toNode, iface: peerIface.id, fromNode, linkId: link.id, arriveT },
      });
      opts.onArrive?.(this, toNode, peerIface.id, link);
    });
    return true;
  }

  /** Find a node by IP address (interface IP). */
  nodeByIp(ip: string): Node | undefined {
    return Object.values(this.state.nodes).find((n) => n.ifaces.some((i) => i.ip === ip));
  }

  /** Route lookup on node for destination IP, returns {nextHop, iface, matched}. */
  routeLookup(nodeId: string, dstIp: string): { nextHop: string; iface: string; row?: Row } | undefined {
    const node = this.state.nodes[nodeId];
    if (!node) return undefined;
    const dstIsV6 = dstIp.includes(':');
    const table = node.tables.route;
    if (table) {
      let best: Row | undefined;
      let bestLen = -1;
      for (const row of table.rows) {
        const prefix = row.cells.prefix;
        if (!prefix) continue;
        const matchedLen = routePrefixMatch(prefix, dstIp, dstIsV6);
        if (matchedLen !== undefined && matchedLen > bestLen) {
          best = row;
          bestLen = matchedLen;
        }
      }
      if (best) {
        const nextHop = best.cells.nextHop === 'connected' || best.cells.nextHop === '直连' ? dstIp : best.cells.nextHop;
        return { nextHop, iface: best.cells.iface, row: best };
      }
    }
    // fall back to directly connected IPv4 subnet
    if (!dstIsV6) {
      for (const iface of node.ifaces) {
        if (!iface.ip || !iface.mask || iface.ip.includes(':')) continue;
        try {
          if (sameSubnet(iface.ip, dstIp, iface.mask)) {
            return { nextHop: dstIp, iface: iface.id };
          }
        } catch { /* ignore malformed interface address */ }
      }
    }
    return undefined;
  }

  /** Resolve egress interface for next hop (by finding neighbor with that IP or default route iface). */
  resolveNextHopInterface(nodeId: string, nextHop: string, routeIface?: string): string | undefined {
    const peer = this.nodeByIp(nextHop);
    if (peer) {
      for (const link of this.linksOf(nodeId)) {
        const other = this.peerOf(link, nodeId);
        if (other.node === peer.id) return this.iface(nodeId, routeIface)?.id ?? (link.a.node === nodeId ? link.a.iface : link.b.iface);
      }
    }
    return this.iface(nodeId, routeIface)?.id;
  }

  /** Deterministic MAC lookup for a node's interface (fallback synthetic). */
  macOf(nodeId: string, ifaceKey?: string): string {
    const i = this.iface(nodeId, ifaceKey);
    if (i?.mac) return i.mac;
    let h = 0;
    for (const c of nodeId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `02:00:00:${((h >> 16) & 255).toString(16).padStart(2, '0')}:${((h >> 8) & 255).toString(16).padStart(2, '0')}:${(h & 255).toString(16).padStart(2, '0')}`;
  }

  ipOf(nodeId: string, ifaceKey?: string): string | undefined {
    return this.iface(nodeId, ifaceKey)?.ip;
  }

  maskOf(nodeId: string, ifaceKey?: string): string | undefined {
    return this.iface(nodeId, ifaceKey)?.mask;
  }
}

export function runScenario(scenario: Scenario, opts: SimOptions = {}): Timeline {
  const sim = new Sim(scenario, opts);
  return sim.run();
}

export function schemaError(msg: string): never {
  throw new Error(msg);
}

export type { TimelineWithInitial };

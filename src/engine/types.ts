// Core data model — pure TypeScript, no DOM / no Solid imports.
// Mirrors docs/hopwise-requirements.md §5.

export type NodeId = string;
export type LinkId = string;
export type IfaceId = string;
export type PacketId = string;
export type StepId = string;
export type EventId = string;
export type SimTime = number; // logical time, milliseconds
export type Lang = 'zh' | 'en';
export type Localized<T = string> = { zh: T; en: T };

export type ProtoId =
  | 'ethernet' | 'vlan' | 'arp' | 'ipv4' | 'ipv6' | 'icmp' | 'icmpv6'
  | 'udp' | 'tcp' | 'dhcp' | 'ospf' | 'ospfv3' | 'bgp' | 'rip' | 'isis' | 'vxlan' | 'bpdu' | 'lacp';

export interface Packet {
  id: PacketId;
  layers: Layer[]; // outer -> inner; layers[0] is outermost
  /** switches already traversed by this flooded copy (loop protection) */
  floodVisited?: string[];
}

export interface Layer {
  proto: ProtoId;
  fields: Field[];
  payload: Layer | null;
  bitOffset: number;
  bitLength: number;
  /** key into packetDefs for serialization / field metadata */
  defKey?: string;
  /** raw opaque payload bytes carried by this layer (e.g. UDP/TCP/ICMP data, OSPF LSA body) */
  payloadBytes?: number[];
}

export interface Field {
  id: string;
  name: Localized;
  bits: number;
  value: number | string;
  display: string;
  desc: Localized;
  rfc: string;
  computed?: boolean;
}

export type NodeKind = 'host' | 'switch' | 'router' | 'vtep';

export interface Node {
  id: NodeId;
  kind: NodeKind;
  label: string;
  x: number;
  y: number;
  ifaces: Iface[];
  tables: TableMap;
  machines: Record<string, StateMachineInstance>;
  asn?: number;
  routerId?: string;
  bridgePriority?: number;
}

export interface Iface {
  id: IfaceId;
  name: string;
  mac?: string;
  ip?: string;
  ipv6Prefix?: string;
  mask?: string;
  mtu: number;
  up: boolean;
  cost?: number;
  vlan?: { mode: 'access' | 'trunk'; access?: number; allowed?: number[]; native?: number };
  ospf?: { area?: string; priority?: number; hello?: number; dead?: number };
}

export interface StateMachineInstance {
  proto: ProtoId;
  states: string[];
  current: string;
  history: Array<{ t: SimTime; from: string; to: string; reason: Localized; eventId: EventId }>;
}

export type LossMode = 'first' | 'every-n' | 'random';

export interface Link {
  id: LinkId;
  a: { node: NodeId; iface: IfaceId };
  b: { node: NodeId; iface: IfaceId };
  layer: 'L2' | 'L3';
  up: boolean;
  delayMs: number;
  loss: number;
  /** Deterministic teaching default: 'first' drops the first packet; 'every-n' drops every Nth; 'random' uses the seeded PRNG. */
  lossMode: LossMode;
  /** Interval for lossMode='every-n' (default 3). */
  lossEvery?: number;
  mtu: number;
  cost?: number;
}

export type TableKind =
  | 'mac'
  | 'arp'
  | 'route'
  | 'ospf.neighbor'
  | 'ospf.lsdb'
  | 'bgp.adjRibIn'
  | 'bgp.locRib'
  | 'bgp.adjRibOut'
  | 'bgp.peer'
  | 'vxlan.vtep'
  | 'evpn.rib'
  | 'tcp.conn'
  | 'ipv6.neighbor'
  | 'stp.port'
  | 'stp.bpdu'
  | 'lacp.port'
  | 'isis.neighbor'
  | 'isis.lsdb';

export type TableMap = Partial<Record<TableKind, Table>>;

export interface Table {
  kind: TableKind;
  columns: Column[];
  rows: Row[];
}

export interface Column {
  id: string;
  name: Localized;
  width?: number;
  mono?: boolean;
}

export interface Row {
  id: string;
  cells: Record<string, string>;
  meta?: {
    source?: Localized;
    reason?: Localized;
    rfc?: string;
    updatedAt?: SimTime;
    /** optional protocol-specific structured data (e.g. BGP attributes) */
    attrs?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

export type EventKind =
  | 'app.send'
  | 'app.recv'
  | 'net.tx'
  | 'net.rx'
  | 'net.flood'
  | 'net.drop'
  | 'net.link'
  | 'table.insert' | 'table.update' | 'table.remove' | 'table.age'
  | 'proto.state'
  | 'proto.timer'
  | 'proto.decision'
  | 'explain.marker';

export interface SimEvent<T = any> {
  id: EventId;
  t: SimTime;
  kind: EventKind;
  node?: NodeId;
  iface?: IfaceId;
  link?: LinkId;
  packet?: PacketId;
  table?: { kind: TableKind; rowId?: string };
  data: T;
  step?: StepId;
}

export interface Timeline {
  events: readonly SimEvent[];
  duration: SimTime;
}

export interface PacketState {
  id: PacketId;
  status: 'in-flight' | 'arrived' | 'dropped';
  fromNode?: NodeId;
  toNode?: NodeId;
  linkId?: LinkId;
  txT: SimTime;
  arriveT?: SimTime;
  progress: number;
  layers: Layer[];
  dropReason?: string;
  /** packet metadata */
  origin?: string;
  target?: string;
}

export interface SimState {
  t: SimTime;
  nodes: Record<NodeId, Node>;
  links: Record<LinkId, Link>;
  packets: Record<PacketId, PacketState>;
}

// ---- Scenario / content model (§7.2–7.4) ----

export interface Scenario {
  id: string;
  chapter: ChapterId;
  title: Localized;
  summary: Localized;
  difficulty?: 'basic' | 'standard' | 'deep';
  topology: { nodes: NodeSpec[]; links: LinkSpec[] };
  params: ParamSpec[];
  faults: FaultSpec[];
  script: ScriptAction[];
  steps: ExplainStep[];
  rfcRefs: string[];
}

export type ChapterId =
  | 'l2.ethernet' | 'l2.vlan' | 'l2.stp' | 'l2.lacp'
  | 'l3.arp' | 'l3.ipv4' | 'l3.icmp' | 'l3.ipv6' | 'l3.dhcp'
  | 'rt.ospfv3' | 'rt.rip' | 'rt.isis'
  | 'l4.udp' | 'l4.tcp'
  | 'rt.ospf' | 'rt.bgp'
  | 'dc.vxlan' | 'dc.evpn';

export interface NodeSpec {
  id: NodeId;
  kind: NodeKind;
  label: string;
  x: number;
  y: number;
  asn?: number;
  routerId?: string;
  bridgePriority?: number;
  ifaces: IfaceSpec[];
  /** initial table rows (structured helpers) */
  init?: InitTables;
}

export interface IfaceSpec {
  id: IfaceId;
  name: string;
  mac?: string;
  ip?: string;
  ipv6Prefix?: string;
  mask?: string;
  mtu?: number;
  cost?: number;
  vlan?: Iface['vlan'];
  ospf?: { area?: string; priority?: number; hello?: number; dead?: number };
}

export interface InitTables {
  arp?: Array<{ ip: string; mac: string; iface?: string }>;
  routes?: Array<{ prefix: string; nextHop: string; iface: string; metric?: number; source?: string }>;
  mac?: Array<{ mac: string; port: string; vlan?: number }>;
  bgpPeers?: Array<{ peer: string; remoteAs: number; localAs?: number; localIp?: string }>;
}

export interface LinkSpec {
  id: LinkId;
  a: { node: NodeId; iface: IfaceId };
  b: { node: NodeId; iface: IfaceId };
  layer?: 'L2' | 'L3';
  delayMs?: number;
  loss?: number;
  lossMode?: LossMode;
  lossEvery?: number;
  mtu?: number;
  cost?: number;
}

export interface ParamSpec {
  id: string;
  label: Localized;
  kind: 'number' | 'select' | 'boolean';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: Localized }>;
  default: number | string | boolean;
  affects: Localized;
}

export interface FaultSpec {
  id: string;
  label: Localized;
  kind: 'link-down' | 'iface-down' | 'mtu' | 'loss' | 'cost' | 'param';
  target: string;
  description: Localized;
  /** optional values for mtu/loss/cost/param faults */
  value?: number | string | boolean;
  /** For kind='loss': deterministic 'first' default, or 'every-n' / explicit 'random'. */
  lossMode?: LossMode;
  /** Interval for lossMode='every-n' (default 3). */
  lossEvery?: number;
}

export interface ScriptAction {
  at: SimTime | 'start';
  action: string;
  args: Record<string, unknown>;
}

export interface StepCondition {
  param?: string;
  equals?: string | number | boolean;
  notEquals?: string | number | boolean;
  in?: Array<string | number | boolean>;
  /** Optional fault override condition (active defaults to true). */
  fault?: string;
  active?: boolean;
  /** Additional fault conditions (all must match); used when a fault is masked by another fault. */
  alsoFaults?: Record<string, boolean>;
}

export interface ExplainStep {
  id: StepId;
  title: Localized;
  bind: { eventId?: EventId; eventKind?: EventKind; at?: SimTime; occurrence?: number };
  body: Localized<string>;
  focus: FocusRef[];
  drawer?: 'inspector' | 'tables' | 'fsm';
  notes?: Localized<string>;
  /** Optional visibility condition for parameter variants; hidden steps are skipped by navigation and validation. */
  when?: StepCondition;
}

export type FocusRef =
  | { type: 'packet'; id: PacketId }
  | { type: 'field'; id: string }
  | { type: 'row'; table: TableKind; id: string }
  | { type: 'state'; machine: string; state: string }
  | { type: 'node'; id: NodeId }
  | { type: 'link'; id: LinkId }
  | { type: 'layer'; proto: ProtoId };

// ---- protocol definition types (single source of truth) ----

export type FieldFormat = 'dec' | 'hex' | 'ip' | 'ipv6' | 'mac' | 'bin' | 'enum' | 'text' | 'bytes';

export interface FieldDef {
  id: string;
  name: Localized;
  bits: number;
  desc: Localized;
  rfc: string;
  fmt?: FieldFormat;
  enumLabels?: Record<string, string>;
  computed?: boolean;
  /** trailer field (e.g. Ethernet FCS) stored after payload */
  trailer?: boolean;
  /** derived/display only field not counted in fixed header */
  derived?: boolean;
}

export interface MessageTypeDef {
  proto: ProtoId;
  code: number;
  name: string;
  desc: Localized;
  rfc: string;
}

export interface ProtocolDef {
  proto: ProtoId;
  name: Localized;
  fields: FieldDef[];
  /** fixed header length in bits (excluding trailer/derived/variable fields) */
  headerBits: number;
  trailerBits?: number;
  rfc: string;
  /** human note for validation/docs */
  layoutNote?: Localized;
}

export interface StateDef {
  name: string;
  desc: Localized;
  rfc: string;
}

export interface TransitionDef {
  from: string;
  to: string;
  condition: Localized;
  actions: Localized;
  rfc: string;
}

export interface StateMachineDef {
  proto: ProtoId;
  id: string;
  name: Localized;
  states: StateDef[];
  transitions: TransitionDef[];
  initial: string;
  rfc: string;
}

export interface DecisionStep {
  rule: string;
  label: Localized;
  rfc: string;
  eliminated: Array<{ id: string; reason: Localized }>;
  remaining: string[];
}

export interface TimerState {
  name: string;
  dueT?: SimTime;
  durationMs?: number;
}

export interface Term {
  id: string;
  zh: string;
  en: string;
  rfc?: string;
  note?: Localized;
}

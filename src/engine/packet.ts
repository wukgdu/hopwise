import type { Field, FieldDef, Layer, Packet, ProtoId } from './types.ts';
import { packetDefs, protocolDefs } from './defs.ts';

// ---- address helpers ----

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function intToIp(n: number): string {
  const v = n >>> 0;
  return `${(v >>> 24) & 255}.${(v >>> 16) & 255}.${(v >>> 8) & 255}.${v & 255}`;
}

export function macToBytes(mac: string): number[] {
  const clean = mac.trim().replace(/[-:]/g, '');
  if (!/^[0-9a-fA-F]{12}$/.test(clean)) throw new Error(`Invalid MAC address: ${mac}`);
  const out: number[] = [];
  for (let i = 0; i < 12; i += 2) out.push(parseInt(clean.slice(i, i + 2), 16));
  return out;
}

export function bytesToMac(b: number[]): string {
  return b.map((x) => x.toString(16).padStart(2, '0')).join(':');
}

/** Locale-independent code-unit comparison for deterministic ordering. */
export function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare MAC addresses by their 48-bit byte value (deterministic, locale-independent). */
export function compareMac(a: string, b: string): number {
  try {
    const ba = macToBytes(a);
    const bb = macToBytes(b);
    for (let i = 0; i < 6; i++) if (ba[i] !== bb[i]) return ba[i] - bb[i];
    return 0;
  } catch {
    return compareAscii(a.toLowerCase(), b.toLowerCase());
  }
}

export function parseIPv6(ip: string): bigint {
  const addr = ip.trim();
  if (addr === '::') return 0n;
  const [left, right] = addr.includes('::') ? addr.split('::') : [addr, undefined];
  const l = left ? left.split(':') : [];
  const r = right ? right.split(':') : [];
  const fill = right !== undefined ? 8 - l.length - r.length : 0;
  const groups = [...l, ...Array(fill).fill('0'), ...r];
  if (groups.length !== 8) throw new Error(`Invalid IPv6 address: ${ip}`);
  let v = 0n;
  for (const g of groups) v = (v << 16n) | BigInt(parseInt(g || '0', 16));
  return v;
}

export function formatIPv6(v: bigint): string {
  const groups: string[] = [];
  for (let i = 7; i >= 0; i--) groups.push(((v >> BigInt(16 * i)) & 0xffffn).toString(16));
  // compress longest zero run
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] === '0') {
      let j = i;
      while (j < 8 && groups[j] === '0') j++;
      if (j - i > bestLen) { bestStart = i; bestLen = j - i; }
      i = j;
    } else i++;
  }
  if (bestLen > 1) {
    const head = groups.slice(0, bestStart).join(':');
    const tail = groups.slice(bestStart + bestLen).join(':');
    if (!head && !tail) return '::';
    return `${head}::${tail}`;
  }
  return groups.join(':');
}

export function intToMask(prefix: number): string {
  return intToIp(prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);
}

export function prefixToMask(prefix: number): string {
  return intToMask(prefix);
}

export function maskToPrefix(mask: string): number {
  const n = ipToInt(mask);
  let count = 0;
  for (let i = 31; i >= 0; i--) {
    if ((n >>> i) & 1) count++;
    else break;
  }
  return count;
}

export function networkAddress(ip: string, mask: string): string {
  return intToIp((ipToInt(ip) & ipToInt(mask)) >>> 0);
}

export function sameSubnet(ipA: string, ipB: string, mask: string): boolean {
  return networkAddress(ipA, mask) === networkAddress(ipB, mask);
}

// ---- checksum helpers (RFC 1071 one's complement) ----

export function onesComplementSum(bytes: number[]): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    const hi = bytes[i] & 0xff;
    const lo = i + 1 < bytes.length ? bytes[i + 1] & 0xff : 0;
    sum += (hi << 8) | lo;
    while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  }
  return sum;
}

export function checksum16(bytes: number[]): number {
  return (~onesComplementSum(bytes)) & 0xffff;
}

export function crc32(bytes: number[]): number {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b & 0xff;
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (~crc) >>> 0;
}

// ---- bit packing / serialization ----

function writeBits(out: number[], value: bigint, bits: number): void {
  for (let i = bits - 1; i >= 0; i--) {
    const bit = Number((value >> BigInt(i)) & 1n);
    out.push(bit);
  }
}

function packBits(bits: number[]): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] ?? 0);
    bytes.push(v);
  }
  return bytes;
}

function parseBytesValue(v: number | string, bits: number): bigint {
  if (typeof v === 'number') return BigInt(v >>> 0) & ((1n << BigInt(bits)) - 1n);
  const s = v.trim();
  if (s.startsWith('0x') || s.startsWith('0X')) return BigInt(s);
  if (s.includes(':')) {
    const parts = s.split(':').map((x) => parseInt(x, 16));
    let r = 0n;
    for (const p of parts) r = (r << 8n) | BigInt(p & 0xff);
    return r;
  }
  // ascii text
  let r = 0n;
  for (const ch of s) r = (r << 8n) | BigInt(ch.charCodeAt(0) & 0xff);
  return r;
}

export function fieldValueToBigInt(def: FieldDef, value: number | string): bigint {
  const bits = def.bits;
  if (bits === 0) return 0n;
  if (def.fmt === 'ip') {
    return typeof value === 'string' ? BigInt(ipToInt(value)) : BigInt(value >>> 0);
  }
  if (def.fmt === 'mac') {
    if (typeof value === 'string') {
      const b = macToBytes(value);
      let r = 0n;
      for (const x of b) r = (r << 8n) | BigInt(x);
      return r;
    }
    return BigInt(value);
  }
  if (def.fmt === 'ipv6') {
    if (typeof value === 'string') return parseIPv6(value);
    return BigInt(value);
  }
  if (def.fmt === 'hex') {
    if (typeof value === 'string') return BigInt(value);
    return BigInt(value >>> 0);
  }
  if (def.fmt === 'bytes') return parseBytesValue(value, bits);
  if (typeof value === 'string') {
    if (def.fmt === 'enum' || def.fmt === 'dec' || def.fmt === 'bin') {
      const m = /^(-?\d+)/.exec(value);
      if (m) return BigInt(Number(m[1])) & ((1n << BigInt(bits)) - 1n);
    }
    return parseBytesValue(value, bits);
  }
  return BigInt(Math.trunc(value)) & ((1n << BigInt(bits)) - 1n);
}

export function formatFieldValue(def: FieldDef, value: number | string): string {
  if (def.bits === 0) {
    if (def.fmt === 'enum' && value !== undefined && value !== '') {
      const key = String(value);
      const label = def.enumLabels?.[key];
      return label ? `${key} (${label})` : key;
    }
    if (def.fmt === 'bytes' && typeof value === 'string' && value) return value;
    return value !== undefined && value !== '' && def.fmt !== 'bytes' ? String(value) : '—';
  }
  switch (def.fmt) {
    case 'ip':
      return typeof value === 'number' ? intToIp(value) : String(value);
    case 'mac':
      return typeof value === 'number' ? formatMacNumber(value) : String(value);
    case 'ipv6':
      return typeof value === 'number' ? formatIPv6(BigInt(value)) : String(value);
    case 'hex': {
      const n = typeof value === 'number' ? BigInt(value >>> 0) : (typeof value === 'string' && value.startsWith('0x') ? BigInt(value) : BigInt(Math.trunc(Number(value) || 0)));
      const width = Math.ceil(def.bits / 4);
      return '0x' + n.toString(16).padStart(width, '0');
    }
    case 'bin': {
      const n = typeof value === 'number' ? value : Number(value);
      return '0b' + (n >>> 0).toString(2).padStart(def.bits, '0');
    }
    case 'enum': {
      const key = String(value);
      const label = def.enumLabels?.[key];
      return label ? `${key} (${label})` : key;
    }
    case 'bytes':
      return String(value);
    default:
      return String(value);
  }
}

function formatMacNumber(n: number): string {
  const b: number[] = [];
  for (let i = 5; i >= 0; i--) b.push(Math.floor(n / 2 ** (i * 8)) & 0xff);
  return bytesToMac(b);
}

export function serializeFields(defKey: string, values: Record<string, number | string>, extra?: { includeDerived?: boolean }): number[] {
  const def = packetDefs[defKey];
  if (!def) throw new Error(`Unknown packet def: ${defKey}`);
  const bits: number[] = [];
  for (const fd of def.fields) {
    if ((fd.trailer || fd.derived) && !extra?.includeDerived) continue;
    if (fd.bits === 0) continue;
    const value = values[fd.id] ?? defaultValueFor(fd);
    const n = fieldValueToBigInt(fd, value);
    writeBits(bits, n, fd.bits);
  }
  return packBits(bits);
}

function defaultValueFor(fd: FieldDef): number | string {
  switch (fd.fmt) {
    case 'mac': return '00:00:00:00:00:00';
    case 'ip': return '0.0.0.0';
    case 'ipv6': return '::';
    case 'bytes': return '';
    default: return 0;
  }
}

export function protocolHeaderBytes(protoKey: string, values: Record<string, number | string>): number[] {
  return serializeFields(protoKey, values);
}

// ---- packet builder ----

export interface LayerSpec {
  /** key into packetDefs, e.g. 'ethernet', 'ipv4', 'bgp.open' */
  defKey: string;
  /** ProtoId override (defaults to packetDefs[defKey].proto) */
  proto?: ProtoId;
  values?: Record<string, number | string>;
  /** payload bytes not represented as a nested Layer (e.g. ICMP data, TCP payload) */
  payloadBytes?: number[];
  /** fixed extra payload length used for length fields / bit offsets if no payload bytes */
  payloadBits?: number;
  /** computed field overrides */
  computed?: Record<string, number | string>;
}

function makeField(fd: FieldDef, value: number | string, computed: boolean): Field {
  const field: Field = {
    id: fd.id,
    bits: fd.bits,
    value,
    display: formatFieldValue(fd, value),
    ...(computed ? { computed: true } : {}),
  } as Field;
  // Static bilingual metadata is shared from defs; keep it accessible but non-enumerable so
  // state/timeline JSON snapshots don't duplicate the same descriptions per packet field.
  Object.defineProperties(field, {
    name: { value: fd.name, enumerable: false, configurable: true },
    desc: { value: fd.desc, enumerable: false, configurable: true },
    rfc: { value: fd.rfc, enumerable: false, configurable: true },
  });
  return field;
}

function cloneField(f: Field): Field {
  const out: Field = {
    id: f.id,
    bits: f.bits,
    value: f.value,
    display: f.display,
    ...(f.computed ? { computed: true } : {}),
  } as Field;
  Object.defineProperties(out, {
    name: { value: f.name, enumerable: false, configurable: true },
    desc: { value: f.desc, enumerable: false, configurable: true },
    rfc: { value: f.rfc, enumerable: false, configurable: true },
  });
  return out;
}

export function buildPacket(id: string, specs: LayerSpec[]): Packet {
  if (specs.length === 0) return { id, layers: [] };
  const layers: Layer[] = [];
  // compute inner-to-outer bit lengths and offsets
  let runningOffset = 0;
  const offsets: number[] = [];
  for (let i = 0; i < specs.length; i++) {
    offsets.push(runningOffset);
    const def = packetDefs[specs[i].defKey];
    runningOffset += def.headerBits;
  }
  // build from inner to outer so we know payload length
  let payloadLayer: Layer | null = null;
  let payloadBitsOverride: number | undefined;
  for (let i = specs.length - 1; i >= 0; i--) {
    const spec = specs[i];
    const def = packetDefs[spec.defKey];
    const provided = spec.values ?? {};
    const values: Record<string, number | string> = { ...provided };
    // compute trailer/derived fields defaults
    for (const fd of def.fields) {
      if (fd.id in values) continue;
      if (fd.derived) continue;
      values[fd.id] = defaultValueFor(fd);
    }
    // auto IPv4 checksum unless explicitly supplied
    if (spec.defKey === 'ipv4' && provided['ipv4.checksum'] === undefined) {
      values['ipv4.checksum'] = 0;
      values['ipv4.checksum'] = checksum16(serializeFields('ipv4', values));
    }
    if (spec.defKey === 'icmp' && provided['icmp.checksum'] === undefined) {
      values['icmp.checksum'] = 0;
      const header = serializeFields('icmp', values);
      values['icmp.checksum'] = checksum16([...header, ...(spec.payloadBytes ?? [])]);
    }
    if (spec.defKey === 'udp' && provided['udp.checksum'] === undefined) {
      values['udp.checksum'] = 0;
    }
    if (spec.defKey === 'tcp' && provided['tcp.checksum'] === undefined) {
      values['tcp.checksum'] = 0;
    }
    for (const [k, v] of Object.entries(spec.computed ?? {})) values[k] = v;

    const fields: Field[] = def.fields.map((fd) => {
      const value = fd.id in values ? values[fd.id] : defaultValueFor(fd);
      const isComputed = !!fd.computed || fd.id in (spec.computed ?? {});
      return makeField(fd, value, isComputed);
    });
    const innerPayloadBits = payloadLayer
      ? payloadLayer.bitLength
      : (spec.payloadBytes ? spec.payloadBytes.length * 8 : (spec.payloadBits ?? payloadBitsOverride ?? 0));
    const trailerBits = def.trailerBits ?? 0;
    const totalBits = def.headerBits + innerPayloadBits + trailerBits;
    const layer: Layer = {
      proto: spec.proto ?? def.proto,
      fields,
      payload: payloadLayer,
      bitOffset: offsets[i],
      bitLength: totalBits,
      defKey: spec.defKey,
      payloadBytes: spec.payloadBytes ? [...spec.payloadBytes] : undefined,
    };
    // compute FCS trailer for ethernet
    if (spec.defKey === 'ethernet') {
      const headerBytes = serializeFields('ethernet', values);
      const payloadBytes = payloadLayer ? packetContentBytes(payloadLayer) : (spec.payloadBytes ?? []);
      const fcs = crc32([...headerBytes, ...payloadBytes]);
      const fcsField = fields.find((x) => x.id === 'eth.fcs');
      if (fcsField) {
        fcsField.value = `0x${fcs.toString(16).padStart(8, '0')}`;
        fcsField.display = fcsField.value as string;
        fcsField.computed = true;
      }
    }
    layers.unshift(layer);
    payloadLayer = layer;
    payloadBitsOverride = innerPayloadBits;
  }
  return { id, layers };
}

export function layerDefKey(layer: Layer): string {
  return layer.defKey ?? layer.proto;
}

export function layerFields(layer: Layer): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const f of layer.fields) out[f.id] = f.value;
  return out;
}

export function layerHeaderBytes(layer: Layer): number[] {
  return serializeFields(layerDefKey(layer), layerFields(layer));
}

/** Serialize the entire layer including nested payload; omits trailers (FCS). */
export function packetContentBytes(layer: Layer): number[] {
  const bytes = layerHeaderBytes(layer);
  if (layer.payload) bytes.push(...packetContentBytes(layer.payload));
  if (layer.payloadBytes?.length) bytes.push(...layer.payloadBytes);
  return bytes;
}

/** Trailer fields (e.g. Ethernet FCS) are stored after the payload in the frame. */
export function layerTrailerBytes(layer: Layer): number[] {
  const def = packetDefs[layerDefKey(layer)];
  const trailerFields = def.fields.filter((fd) => fd.trailer && fd.bits > 0);
  if (trailerFields.length === 0) return [];
  const bits: number[] = [];
  for (const fd of trailerFields) {
    const value = layer.fields.find((f) => f.id === fd.id)?.value ?? defaultValueFor(fd);
    writeBits(bits, fieldValueToBigInt(fd, value), fd.bits);
  }
  return packBits(bits);
}

/** Complete frame bytes including nested payload and per-layer trailers (Ethernet FCS). */
export function packetFrameBytes(layer: Layer): number[] {
  const bytes = layerHeaderBytes(layer);
  if (layer.payload) bytes.push(...packetFrameBytes(layer.payload));
  if (layer.payloadBytes?.length) bytes.push(...layer.payloadBytes);
  bytes.push(...layerTrailerBytes(layer));
  return bytes;
}

/** Recompute Ethernet FCS over the current frame content (after any post-build field changes). */
export function recomputeEthernetFcs(packet: Packet): void {
  const eth = packet.layers.find((l) => l.proto === 'ethernet');
  if (!eth) return;
  const fcs = crc32(packetContentBytes(eth));
  const field = eth.fields.find((f) => f.id === 'eth.fcs');
  if (field) {
    field.value = `0x${fcs.toString(16).padStart(8, '0')}`;
    field.display = field.value as string;
    field.computed = true;
  }
}

export function clonePacket(packet: Packet, newId?: string): Packet {
  const cloneLayer = (l: Layer): Layer => ({
    ...l,
    fields: l.fields.map(cloneField),
    payload: l.payload ? cloneLayer(l.payload) : null,
    payloadBytes: l.payloadBytes ? [...l.payloadBytes] : undefined,
  });
  const layers = packet.layers.map(cloneLayer);
  // relink payload chain in cloned flat list
  for (let i = 0; i < layers.length; i++) layers[i].payload = i + 1 < layers.length ? layers[i + 1] : null;
  return { id: newId ?? packet.id, layers };
}

export function findLayer(packet: Packet, proto: ProtoId, occurrence = 0): Layer | undefined {
  let n = 0;
  for (const l of packet.layers) {
    if (l.proto === proto) {
      if (n === occurrence) return l;
      n++;
    }
  }
  return undefined;
}

export function findField(packet: Packet, fieldId: string): { layer: Layer; field: Field } | undefined {
  for (const layer of packet.layers) {
    const field = layer.fields.find((f) => f.id === fieldId);
    if (field) return { layer, field };
  }
  return undefined;
}

export function setField(layer: Layer, fieldId: string, value: number | string): void {
  const f = layer.fields.find((x) => x.id === fieldId);
  if (!f) throw new Error(`Field ${fieldId} not found`);
  f.value = value;
  const def = protocolDefs[layer.proto];
  const defs = layer.defKey ? packetDefs[layer.defKey] : def;
  const fd = defs?.fields.find((x) => x.id === fieldId);
  if (fd) f.display = formatFieldValue(fd, value);
  else f.display = String(value);
}

export function recomputeIPv4Checksum(layer: Layer): void {
  setField(layer, 'ipv4.checksum', 0);
  const bytes = serializeFields('ipv4', layerFields(layer));
  setField(layer, 'ipv4.checksum', checksum16(bytes));
}

export function transportChecksum(
  proto: 'tcp' | 'udp' | 'icmp',
  fields: Record<string, number | string>,
  pseudo?: { src: string; dst: string; protocol: number },
  payloadBytes: number[] = [],
): number {
  const header = serializeFields(proto, { ...fields, [`${proto}.checksum`]: 0 });
  if (proto === 'icmp') {
    return checksum16([...header, ...payloadBytes]);
  }
  if (!pseudo) return 0;
  const pseudoBytes = [
    ...intToIpBytes(ipToInt(pseudo.src)),
    ...intToIpBytes(ipToInt(pseudo.dst)),
    0,
    pseudo.protocol,
    (header.length + payloadBytes.length) >> 8,
    (header.length + payloadBytes.length) & 0xff,
  ];
  let sum = checksum16([...pseudoBytes, ...header, ...payloadBytes]);
  if (proto === 'udp' && sum === 0) sum = 0xffff; // RFC 768
  return sum;
}

function intToIpBytes(n: number): number[] {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

/** Verify an IPv4 TCP/UDP checksum over pseudo-header + transport header + payload. */
export function verifyTransportChecksum(layer: Layer, srcIp: string, dstIp: string, proto: number): boolean {
  const key = layer.proto === 'tcp' ? 'tcp' : 'udp';
  const values = layerFields(layer);
  const stored = Number(values[`${key}.checksum`] ?? 0);
  if (key === 'udp' && stored === 0) return true; // RFC 768: checksum 0 means not computed
  const body = packetContentBytes(layer);
  const src = ipToInt(srcIp) >>> 0;
  const dst = ipToInt(dstIp) >>> 0;
  const pseudo = [
    ...intToIpBytes(src), ...intToIpBytes(dst),
    0, proto, ((body.length) >> 8) & 0xff, body.length & 0xff,
  ];
  return checksum16([...pseudo, ...body]) === 0;
}

export function recomputeTransportChecksum(layer: Layer, src: string, dst: string, payloadBytes: number[] = []): void {
  const proto = layer.proto === 'tcp' ? 'tcp' : layer.proto === 'udp' ? 'udp' : 'icmp';
  const protoNum = proto === 'tcp' ? 6 : proto === 'udp' ? 17 : 1;
  const values = layerFields(layer);
  delete values[`${proto}.checksum`];
  values[`${proto}.checksum`] = 0;
  const sum = transportChecksum(proto, values, proto === 'icmp' ? undefined : { src, dst, protocol: protoNum }, payloadBytes);
  setField(layer, `${proto}.checksum`, sum);
}

// Export helpers for tests
export const packetBytes = {
  header: layerHeaderBytes,
  content: packetContentBytes,
  fields: serializeFields,
};

/** Convenience: bit length of a packet (sum of outermost layer bitLength). */
export function packetBitLength(packet: Packet): number {
  if (packet.layers.length === 0) return 0;
  const outer = packet.layers[0];
  return outer.bitOffset + outer.bitLength;
}

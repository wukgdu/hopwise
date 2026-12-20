import type { Localized, Packet, Row } from '../types.ts';
import { findLayer, layerFields, clonePacket, setField, recomputeIPv4Checksum, verifyTransportChecksum } from '../packet.ts';
import { stateMachines } from '../defs.ts';
import type { Sim } from '../sim.ts';
import { sendIPv4L3 } from './ipv4.ts';
import { payloadBytesForText } from './helpers.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

/** RFC 5681 §3.1 initial congestion window (IW) as a function of SMSS. */
export function initialCongestionWindow(smss: number): number {
  if (smss > 2190) return 2 * smss;
  if (smss > 1095) return 3 * smss;
  return 4 * smss;
}

export interface TcpSession {
  key: string;
  clientNode: string;
  serverNode: string;
  clientIp: string;
  serverIp: string;
  clientPort: number;
  serverPort: number;
  clientSeq: number;
  serverSeq: number;
  clientAcked: number;
  serverAcked: number;
  clientState: string;
  serverState: string;
  cwnd: number;
  ssthresh: number;
  mss: number;
  window: number;
  established: boolean;
}

const sessionsBySim = new WeakMap<Sim, Map<string, TcpSession>>();
const packetMeta = new WeakMap<Sim, Map<string, { key: string; fromClient: boolean; dataLen: number }>>();

function sessionMap(sim: Sim) {
  let m = sessionsBySim.get(sim);
  if (!m) { m = new Map(); sessionsBySim.set(sim, m); }
  return m;
}
function packetMetaMap(sim: Sim) {
  let m = packetMeta.get(sim);
  if (!m) { m = new Map(); packetMeta.set(sim, m); }
  return m;
}

export function getSession(sim: Sim, key?: string): TcpSession | undefined {
  const m = sessionMap(sim);
  if (key) return m.get(key);
  return m.values().next().value;
}

const retransmitEpoch = new WeakMap<TcpSession, number>();
function bumpRetransmitEpoch(session: TcpSession): number {
  const next = (retransmitEpoch.get(session) ?? 0) + 1;
  retransmitEpoch.set(session, next);
  return next;
}
function retransmitCurrent(session: TcpSession, token: number): boolean {
  return (retransmitEpoch.get(session) ?? 0) === token;
}
function machineKey() { return 'tcp.conn'; }

function emitState(sim: Sim, nodeId: string, from: string, to: string, zh: string, en: string): void {
  if (from === to) return;
  sim.emit('proto.state', {
    node: nodeId,
    data: {
      machine: machineKey(),
      proto: 'tcp',
      states: stateMachines['tcp.conn'].states.map((s) => s.name),
      from, to,
      reason: L(zh, en),
      rfc: 'RFC 9293 §3.3.2',
    },
  });
}

function rowId(session: TcpSession, nodeId: string): string {
  if (nodeId === session.clientNode) {
    return `tcp.conn:${session.clientNode}:${session.clientPort}:${session.serverIp}:${session.serverPort}`;
  }
  return `tcp.conn:${session.serverNode}:${session.serverPort}:${session.clientIp}:${session.clientPort}`;
}

function updateTcpTables(sim: Sim, session: TcpSession, reason: Localized): void {
  const make = (nodeId: string, localPort: number, remoteIp: string, remotePort: number, state: string, seq: number, ack: number): Row => ({
    id: rowId(session, nodeId),
    cells: {
      local: `${sim.ipOf(nodeId)}:${localPort}`,
      remote: `${remoteIp}:${remotePort}`,
      state,
      seq: String(seq),
      ack: String(ack),
      window: String(session.window),
      cwnd: String(session.cwnd),
    },
    meta: { source: L('TCP 状态机', 'TCP state machine'), rfc: 'RFC 9293 §3.3.2' },
  });
  const nodes = [
    { nodeId: session.clientNode, row: make(session.clientNode, session.clientPort, session.serverIp, session.serverPort, session.clientState, session.clientSeq, session.serverSeq) },
    { nodeId: session.serverNode, row: make(session.serverNode, session.serverPort, session.clientIp, session.clientPort, session.serverState, session.serverSeq, session.clientSeq) },
  ];
  for (const { nodeId, row } of nodes) {
    if (!sim.state.nodes[nodeId]) continue;
    const table = sim.table(nodeId, 'tcp.conn');
    const exists = table.rows.some((r) => r.id === row.id);
    if (exists) sim.updateTableRow(nodeId, 'tcp.conn', row, reason, 'RFC 9293 §3.3.2');
    else sim.emitTable(nodeId, 'tcp.conn', row, reason, 'RFC 9293 §3.3.2');
  }
}

function ensureSession(sim: Sim, args: any): TcpSession {
  const m = sessionMap(sim);
  const key = `${args.client ?? args.from}|${args.server ?? args.to}|${args.clientPort ?? 40000}|${args.serverPort ?? 80}`;
  let s = m.get(key);
  if (s) return s;
  const clientNode = String(args.client ?? args.from);
  const serverNode = String(args.server ?? args.to);
  const clientIp = sim.ipOf(clientNode) ?? '10.0.0.1';
  const serverIp = sim.ipOf(serverNode) ?? '10.0.0.2';
  const mss = Number(sim.param('tcp.mss', 1460));
  const initialCwnd = initialCongestionWindow(mss);
  s = {
    key,
    clientNode, serverNode, clientIp, serverIp,
    clientPort: Number(args.clientPort ?? 40000),
    serverPort: Number(args.serverPort ?? 80),
    clientSeq: Number(args.clientIsn ?? 1000),
    serverSeq: Number(args.serverIsn ?? 5000),
    clientAcked: 0, serverAcked: 0,
    clientState: 'CLOSED', serverState: 'CLOSED',
    cwnd: initialCwnd,
    ssthresh: Number(sim.param('tcp.ssthresh', 8 * mss)),
    mss,
    window: Number(sim.param('tcp.window', 65535)),
    established: false,
  };
  m.set(key, s);
  return s;
}

export function sendTcpSegment(
  sim: Sim,
  session: TcpSession,
  fromClient: boolean,
  opts: {
    flags: { syn?: boolean; ack?: boolean; fin?: boolean; psh?: boolean; rst?: boolean; urg?: boolean; ece?: boolean; cwr?: boolean };
    seq?: number; ack?: number; dataLen?: number; payloadBytes?: number[]; options?: string;
    dropBeforeArrive?: boolean; ttl?: number;
  },
): string {
  const payload = opts.payloadBytes ?? (opts.dataLen ? new Array(opts.dataLen).fill(0x41) : []);
  const srcIp = fromClient ? session.clientIp : session.serverIp;
  const dstIp = fromClient ? session.serverIp : session.clientIp;
  const srcPort = fromClient ? session.clientPort : session.serverPort;
  const dstPort = fromClient ? session.serverPort : session.clientPort;
  const seq = opts.seq ?? (fromClient ? session.clientSeq : session.serverSeq);
  const ack = opts.ack ?? (fromClient ? session.serverSeq : session.clientSeq);
  const f = opts.flags;
  const packetId = sim.packetId('tcp');
  // need to build via sendIPv4L3; beforeBuild hook to know packet id? We'll assign meta after build by overriding afterBuild
  let assignedId = packetId;
  sendIPv4L3(sim, {
    fromNode: fromClient ? session.clientNode : session.serverNode,
    dstIp,
    proto: 6,
    ttl: opts.ttl ?? Number(sim.param('ipv4.ttl', 64)),
    dropBeforeArrive: opts.dropBeforeArrive,
    origin: fromClient ? session.clientNode : session.serverNode,
    target: dstIp,
    inner: [{
      defKey: 'tcp',
      values: {
        'tcp.srcPort': srcPort,
        'tcp.dstPort': dstPort,
        'tcp.seq': seq >>> 0,
        'tcp.ackNum': ack >>> 0,
        'tcp.dataOffset': 5,
        'tcp.reserved': 0,
        'tcp.cwr': f.cwr ? 1 : 0,
        'tcp.ece': f.ece ? 1 : 0,
        'tcp.urg': f.urg ? 1 : 0,
        'tcp.ack': f.ack ? 1 : 0,
        'tcp.psh': f.psh ? 1 : 0,
        'tcp.rst': f.rst ? 1 : 0,
        'tcp.syn': f.syn ? 1 : 0,
        'tcp.fin': f.fin ? 1 : 0,
        'tcp.window': session.window,
        'tcp.checksum': 0,
        'tcp.urgent': 0,
        'tcp.options': opts.options ?? '',
      },
      payloadBytes: payload,
    }],
    afterBuild: (packet) => {
      assignedId = packet.id;
      packetMetaMap(sim).set(packet.id, { key: session.key, fromClient, dataLen: opts.dataLen ?? 0 });
    },
  });
  return assignedId;
}

function findSessionForPacket(sim: Sim, fields: Record<string, any>, srcIp: string, dstIp: string): TcpSession | undefined {
  for (const s of sessionMap(sim).values()) {
    const forward = srcIp === s.clientIp && dstIp === s.serverIp && Number(fields['tcp.srcPort']) === s.clientPort && Number(fields['tcp.dstPort']) === s.serverPort;
    const reverse = srcIp === s.serverIp && dstIp === s.clientIp && Number(fields['tcp.srcPort']) === s.serverPort && Number(fields['tcp.dstPort']) === s.clientPort;
    if (forward || reverse) return s;
  }
  return undefined;
}

function enterTimeWait(sim: Sim, session: TcpSession, fromState: string, zh: string, en: string): void {
  emitState(sim, session.clientNode, fromState, 'TIME_WAIT', zh, en);
  session.clientState = 'TIME_WAIT';
  updateTcpTables(sim, session, L('进入 TIME_WAIT（2×MSL）', 'Enter TIME_WAIT (2×MSL)'));
  const msl = Number(sim.param('tcp.mslMs', 120000));
  sim.timer(session.clientNode, 'TIME_WAIT (2×MSL)', 2 * msl, () => {
    emitState(sim, session.clientNode, 'TIME_WAIT', 'CLOSED', '2×MSL 超时，删除 TCB', '2×MSL expired; delete TCB');
    session.clientState = 'CLOSED';
    session.established = false;
    updateTcpTables(sim, session, L('连接完全关闭', 'Connection fully closed'));
  });
}

export function handleTcpFrame(sim: Sim, nodeId: string, ifaceId: string, packet: Packet): void {
  const tcp = findLayer(packet, 'tcp', 0);
  const ip = findLayer(packet, 'ipv4', 0);
  if (!tcp || !ip) return;
  const f = layerFields(tcp);
  const ipf = layerFields(ip);
  const srcIp = String(ipf['ipv4.src']);
  const dstIp = String(ipf['ipv4.dst']);
  if (!verifyTransportChecksum(tcp, srcIp, dstIp, 6)) {
    sim.emit('net.drop', { node: nodeId, iface: ifaceId, packet: packet.id, data: { packetId: packet.id, reason: 'bad-tcp-checksum', src: srcIp, dst: dstIp } });
    return;
  }
  const session = findSessionForPacket(sim, f, srcIp, dstIp);
  const flags = {
    syn: Number(f['tcp.syn']) === 1,
    ack: Number(f['tcp.ack']) === 1,
    fin: Number(f['tcp.fin']) === 1,
    rst: Number(f['tcp.rst']) === 1,
    psh: Number(f['tcp.psh']) === 1,
  };
  const seq = Number(f['tcp.seq']);
  const ackNum = Number(f['tcp.ackNum']);
  sim.emit('app.recv', {
    node: nodeId, iface: ifaceId, packet: packet.id,
    data: {
      action: 'tcp.recv', srcIp, dstIp,
      srcPort: Number(f['tcp.srcPort']), dstPort: Number(f['tcp.dstPort']),
      seq, ack: ackNum, flags,
    },
  });
  if (!session) return;
  const atClient = nodeId === session.clientNode;
  const atServer = nodeId === session.serverNode;
  const meta = packetMetaMap(sim).get(packet.id);

  if (flags.rst) {
    if (atClient) { emitState(sim, session.clientNode, session.clientState, 'CLOSED', '收到 RST，异常终止', 'RST received; abort connection'); session.clientState = 'CLOSED'; }
    if (atServer) { emitState(sim, session.serverNode, session.serverState, 'CLOSED', '收到 RST，异常终止', 'RST received; abort connection'); session.serverState = 'CLOSED'; }
    session.established = false;
    updateTcpTables(sim, session, L('RST 异常终止', 'Aborted by RST'));
    return;
  }

  // Handshake
  if (flags.syn && !flags.ack && atServer) {
    session.clientSeq = (seq + 1) >>> 0;
    session.clientAcked = (seq + 1) >>> 0;
    emitState(sim, session.serverNode, session.serverState, 'SYN_RCVD', '收到 SYN，发送 SYN/ACK', 'SYN received; send SYN/ACK');
    session.serverState = 'SYN_RCVD';
    updateTcpTables(sim, session, L('收到 SYN', 'SYN received'));
    const serverIsn = session.serverSeq;
    session.serverSeq = (serverIsn + 1) >>> 0;
    sendTcpSegment(sim, session, false, { flags: { syn: true, ack: true }, seq: serverIsn, ack: (seq + 1) >>> 0, options: `MSS=${session.mss}` });
    return;
  }
  if (flags.syn && flags.ack && atClient) {
    if (session.clientState === 'SYN_SENT') {
      session.serverSeq = (seq + 1) >>> 0;
      session.serverAcked = (seq + 1) >>> 0;
      emitState(sim, session.clientNode, 'SYN_SENT', 'ESTABLISHED', '收到 SYN/ACK，发送 ACK', 'SYN/ACK received; send ACK');
      session.clientState = 'ESTABLISHED';
      updateTcpTables(sim, session, L('三次握手完成（客户端）', 'Handshake complete (client)'));
      sendTcpSegment(sim, session, true, { flags: { ack: true }, seq: session.clientSeq, ack: (seq + 1) >>> 0 });
    }
    return;
  }
  if (flags.ack && !flags.syn && !flags.fin && atServer && session.serverState === 'SYN_RCVD') {
    session.serverAcked = ackNum;
    emitState(sim, session.serverNode, 'SYN_RCVD', 'ESTABLISHED', '收到 ACK，连接建立', 'ACK received; connection established');
    session.serverState = 'ESTABLISHED';
    session.established = true;
    updateTcpTables(sim, session, L('三次握手完成（服务器）', 'Handshake complete (server)'));
    return;
  }

  // Data
  if (meta && meta.dataLen > 0 && ackNum === undefined) { /* unreachable */ }
  if (meta && meta.dataLen > 0) {
    // receiver gets data
    const newAck = (seq + meta.dataLen) >>> 0;
    if (atServer) {
      session.serverAcked = newAck;
      sim.emit('app.recv', { node: nodeId, iface: ifaceId, packet: packet.id, data: { action: 'tcp.data', bytes: meta.dataLen, seq } });
    } else {
      session.clientAcked = newAck;
    }
    updateTcpTables(sim, session, L(`收到 ${meta.dataLen} 字节数据`, `Received ${meta.dataLen} bytes`));
    // The receiver of the data segment sends the ACK back: server (atClient=false) or client (atClient=true).
    sendTcpSegment(sim, session, atClient, { flags: { ack: true }, ack: newAck });
    return;
  }
  if (flags.ack && !flags.fin && meta && meta.dataLen === 0) {
    // pure ACK: update acked counters / congestion window
    if (atClient) {
      if (ackNum > session.clientAcked) {
        session.clientAcked = ackNum;
        bumpRetransmitEpoch(session); // stop pending RTO backoff chain for this data
        if (session.cwnd < session.ssthresh) session.cwnd += session.mss;
        else session.cwnd += Math.max(1, Math.floor(session.mss * session.mss / session.cwnd));
        updateTcpTables(sim, session, L('收到 ACK，窗口推进', 'ACK received; window advances'));
      }
      if (session.clientState === 'CLOSING' && ackNum >= ((session.clientSeq) >>> 0)) {
        enterTimeWait(sim, session, 'CLOSING', '收到对端 FIN 的 ACK，进入 TIME_WAIT', 'ACK of peer FIN received; enter TIME_WAIT');
      } else if (session.clientState === 'FIN_WAIT_1' && ackNum >= ((session.clientSeq) >>> 0)) {
        emitState(sim, session.clientNode, 'FIN_WAIT_1', 'FIN_WAIT_2', '收到对 FIN 的 ACK', 'ACK of FIN received');
        session.clientState = 'FIN_WAIT_2';
        updateTcpTables(sim, session, L('进入 FIN_WAIT_2', 'Enter FIN_WAIT_2'));
      }
    } else if (atServer) {
      if (ackNum > session.serverAcked) session.serverAcked = ackNum;
      if (session.serverState === 'LAST_ACK') {
        emitState(sim, session.serverNode, 'LAST_ACK', 'CLOSED', '收到最后 ACK', 'Final ACK received');
        session.serverState = 'CLOSED';
        session.established = false;
        updateTcpTables(sim, session, L('连接关闭', 'Connection closed'));
      }
    }
    return;
  }

  // Teardown
  if (flags.fin) {
    if (atServer) {
      session.clientSeq = (seq + 1) >>> 0;
      const prev = session.serverState;
      if (prev === 'ESTABLISHED') {
        emitState(sim, session.serverNode, 'ESTABLISHED', 'CLOSE_WAIT', '收到 FIN，发送 ACK', 'FIN received; send ACK');
        session.serverState = 'CLOSE_WAIT';
      }
      updateTcpTables(sim, session, L('收到 FIN', 'FIN received'));
      sendTcpSegment(sim, session, false, { flags: { ack: true }, ack: (seq + 1) >>> 0 });
      return;
    }
    if (atClient) {
      session.serverSeq = (seq + 1) >>> 0;
      if (session.clientState === 'FIN_WAIT_2') {
        sendTcpSegment(sim, session, true, { flags: { ack: true }, ack: (seq + 1) >>> 0 });
        enterTimeWait(sim, session, 'FIN_WAIT_2', '收到 FIN，发送 ACK，等待 2×MSL', 'FIN received; send ACK, wait 2×MSL');
      } else if (session.clientState === 'FIN_WAIT_1') {
        emitState(sim, session.clientNode, 'FIN_WAIT_1', 'CLOSING', '同时收到 FIN', 'FIN received simultaneously');
        session.clientState = 'CLOSING';
        sendTcpSegment(sim, session, true, { flags: { ack: true }, ack: (seq + 1) >>> 0 });
      }
      return;
    }
  }
}

export const tcpActions = {
  'tcp.handshake'(sim: Sim, args: any) {
    const session = ensureSession(sim, args);
    // initial states
    emitState(sim, session.serverNode, 'CLOSED', 'LISTEN', '被动打开，监听端口', 'Passive open; listen');
    session.serverState = 'LISTEN';
    emitState(sim, session.clientNode, 'CLOSED', 'SYN_SENT', '主动打开，发送 SYN', 'Active open; send SYN');
    session.clientState = 'SYN_SENT';
    updateTcpTables(sim, session, L('初始化 TCP 连接表', 'Initialise TCP connection table'));
    const isn = session.clientSeq;
    session.clientSeq = (isn + 1) >>> 0;
    sendTcpSegment(sim, session, true, {
      flags: { syn: true }, seq: isn, ack: 0,
      options: `MSS=${session.mss},WS=7,SACK_PERM`,
    });
  },
  'tcp.data'(sim: Sim, args: any) {
    const session = getSession(sim);
    if (!session || !session.established) {
      sim.emit('explain.marker', { data: { text: L('TCP 尚未建立，先执行握手', 'TCP not established; run handshake first') } });
      return;
    }
    const count = Number(args.segments ?? 2);
    const bytes = Number(args.bytes ?? 100);
    for (let i = 0; i < count; i++) {
      sim.at(i * 40, () => {
        if (!session.established) return;
        const seq = session.clientSeq;
        session.clientSeq = (seq + bytes) >>> 0;
        sendTcpSegment(sim, session, true, {
          flags: { ack: true, psh: true }, seq, ack: session.serverSeq,
          dataLen: bytes, payloadBytes: new Array(bytes).fill(0x41),
        });
        updateTcpTables(sim, session, L(`发送 ${bytes} 字节数据`, `Send ${bytes} bytes of data`));
      });
    }
  },
  'tcp.teardown'(sim: Sim, args: any) {
    const session = getSession(sim);
    if (!session || !session.established) return;
    emitState(sim, session.clientNode, 'ESTABLISHED', 'FIN_WAIT_1', '应用关闭，发送 FIN', 'Application close; send FIN');
    session.clientState = 'FIN_WAIT_1';
    const seq = session.clientSeq;
    session.clientSeq = (seq + 1) >>> 0;
    updateTcpTables(sim, session, L('主动关闭：FIN_WAIT_1', 'Active close: FIN_WAIT_1'));
    sendTcpSegment(sim, session, true, { flags: { fin: true, ack: true }, seq, ack: session.serverSeq });
    // passive side closes application shortly after receiving FIN
    sim.at(120, () => {
      if (session.serverState !== 'CLOSE_WAIT') {
        // ensure state transition if FIN arrival was delayed
        return;
      }
      emitState(sim, session.serverNode, 'CLOSE_WAIT', 'LAST_ACK', '应用关闭，发送 FIN', 'Application close; send FIN');
      session.serverState = 'LAST_ACK';
      const sseq = session.serverSeq;
      session.serverSeq = (sseq + 1) >>> 0;
      updateTcpTables(sim, session, L('被动关闭：LAST_ACK', 'Passive close: LAST_ACK'));
      sendTcpSegment(sim, session, false, { flags: { fin: true, ack: true }, seq: sseq, ack: session.clientSeq });
    });
  },
  'tcp.retransmit'(sim: Sim, args: any) {
    const session = getSession(sim);
    if (!session || !session.established) return;
    const seq = session.clientSeq;
    const bytes = Number(args.bytes ?? 100);
    session.clientSeq = (seq + bytes) >>> 0;
    sim.emit('proto.decision', {
      node: session.clientNode,
      data: { kind: 'tcp.send', seq, bytes, note: L('发送数据段，等待 ACK', 'Send data segment; wait for ACK'), rfc: 'RFC 9293 §3.3.2' },
    });
    sendTcpSegment(sim, session, true, {
      flags: { ack: true, psh: true }, seq, ack: session.serverSeq,
      dataLen: bytes, payloadBytes: new Array(bytes).fill(0x41),
      dropBeforeArrive: args.dropFirst !== false,
    });
    const rto = Number(sim.param('tcp.rtoMs', 300));
    const maxAttempts = Number(args.maxRetransmits ?? sim.param('tcp.maxRetransmits', 4));
    const maxRto = Number(sim.param('tcp.maxRtoMs', 60000));
    const token = bumpRetransmitEpoch(session);
    const endSeq = (seq + bytes) >>> 0;
    const scheduleAttempt = (attempt: number, timeoutMs: number) => {
      sim.emit('proto.timer', { node: session.clientNode, data: { timer: 'TCP Retransmission', phase: 'start', durationMs: timeoutMs, attempt } });
      sim.at(timeoutMs, () => {
        if (!retransmitCurrent(session, token)) return;
        sim.emit('proto.timer', { node: session.clientNode, data: { timer: 'TCP Retransmission', phase: 'expire', durationMs: timeoutMs, attempt } });
        if (session.clientAcked >= endSeq) {
          sim.emit('explain.marker', { data: { text: L('已收到 ACK，无需重传', 'ACK already received; no retransmission') } });
          return;
        }
        const nextRto = Math.min(maxRto, timeoutMs * 2);
        sim.emit('proto.decision', {
          node: session.clientNode,
          data: {
            kind: 'tcp.retransmit', seq, bytes, attempt, rtoMs: timeoutMs, nextRtoMs: nextRto,
            note: L(`RTO=${timeoutMs}ms 超时（第 ${attempt} 次，指数退避），重传 seq=${seq}`, `RTO=${timeoutMs}ms expired (attempt ${attempt}, exponential backoff); retransmit seq=${seq}`),
            rfc: 'RFC 9293 §3.8.1 / RFC 6298 §5.5',
          },
        });
        sendTcpSegment(sim, session, true, {
          flags: { ack: true, psh: true }, seq, ack: session.serverSeq,
          dataLen: bytes, payloadBytes: new Array(bytes).fill(0x41),
        });
        if (attempt < maxAttempts) scheduleAttempt(attempt + 1, nextRto);
        else sim.emit('explain.marker', { data: { text: L(`达到最大重传次数 ${maxAttempts}，停止重传`, `Reached maximum retransmissions (${maxAttempts}); stop`) } });
      });
    };
    scheduleAttempt(1, rto);
  },
  'tcp.congestion'(sim: Sim, args: any) {
    const session = getSession(sim);
    if (!session) return;
    const mss = session.mss;
    const iw = initialCongestionWindow(mss);
    const iwSegs = Math.floor(iw / mss);
    const steps: Array<{ phase: string; cwndSegs: number; ssthreshSegs: number; zh: string; en: string; rfc: string }> = [];
    const ssthreshSegs = Number(args.ssthreshSegs ?? 8);
    steps.push({ phase: 'initial', cwndSegs: iwSegs, ssthreshSegs, zh: `初始拥塞窗口按 RFC 5681 §3.1：SMSS>2190→2×SMSS，1095<SMSS≤2190→3×SMSS，SMSS≤1095→4×SMSS；当前 ${iw} 字节（${iwSegs} MSS）`, en: `Initial window per RFC 5681 §3.1: SMSS>2190→2×SMSS, 1095<SMSS≤2190→3×SMSS, SMSS≤1095→4×SMSS; current ${iw} bytes (${iwSegs} MSS)`, rfc: 'RFC 5681 §3.1' });
    for (let c = iwSegs + 1; c <= ssthreshSegs; c++) {
      steps.push({ phase: 'slow-start', cwndSegs: c, ssthreshSegs, zh: `慢启动：每收到一个 ACK，cwnd += SMSS → ${c} MSS（< ssthresh=${ssthreshSegs}）`, en: `Slow start: each ACK increases cwnd by SMSS → ${c} MSS (< ssthresh=${ssthreshSegs})`, rfc: 'RFC 5681 §3.1' });
    }
    steps.push({ phase: 'congestion-avoidance', cwndSegs: ssthreshSegs + 1, ssthreshSegs, zh: `拥塞避免：cwnd ≥ ssthresh，每个 RTT 约增加 1 MSS → ${ssthreshSegs + 1} MSS`, en: `Congestion avoidance: cwnd ≥ ssthresh, +1 MSS per RTT → ${ssthreshSegs + 1} MSS`, rfc: 'RFC 5681 §3.1' });
    const newSsthresh = Math.max(Math.floor(ssthreshSegs / 2), 2);
    steps.push({ phase: 'fast-retransmit', cwndSegs: newSsthresh + 3, ssthreshSegs: newSsthresh, zh: `3 个重复 ACK：快速重传丢失段，ssthresh = max(FlightSize/2, 2·SMSS) = ${newSsthresh} MSS，cwnd = ssthresh + 3·SMSS`, en: `3 duplicate ACKs: fast retransmit; ssthresh = max(FlightSize/2, 2·SMSS) = ${newSsthresh} MSS, cwnd = ssthresh + 3·SMSS`, rfc: 'RFC 5681 §3.2' });
    steps.push({ phase: 'fast-recovery', cwndSegs: newSsthresh, ssthreshSegs: newSsthresh, zh: `快速恢复：收到新 ACK 后 cwnd 降为 ssthresh = ${newSsthresh} MSS，转入拥塞避免`, en: `Fast recovery: on new ACK cwnd = ssthresh = ${newSsthresh} MSS; enter congestion avoidance`, rfc: 'RFC 5681 §3.2' });
    steps.forEach((st, i) => {
      sim.at(i * 80, () => {
        session.cwnd = st.cwndSegs * mss;
        session.ssthresh = st.ssthreshSegs * mss;
        sim.emit('proto.decision', {
          node: session.clientNode,
          data: {
            kind: 'tcp.congestion',
            phase: st.phase,
            cwndMss: st.cwndSegs,
            ssthreshMss: st.ssthreshSegs,
            mss,
            note: L(st.zh, st.en),
            rfc: st.rfc,
          },
        });
        updateTcpTables(sim, session, L(`拥塞控制：${st.phase}`, `Congestion control: ${st.phase}`));
      });
    });
  },
  'tcp.rst'(sim: Sim, args: any) {
    const session = getSession(sim);
    if (!session) return;
    const fromClient = args.from === 'client';
    sendTcpSegment(sim, session, fromClient, {
      flags: { rst: true, ack: true }, seq: fromClient ? session.clientSeq : session.serverSeq,
      ack: fromClient ? session.serverSeq : session.clientSeq,
    });
    if (fromClient) {
      emitState(sim, session.clientNode, session.clientState, 'CLOSED', '应用注入 RST，异常终止', 'Application injects RST; abort');
      session.clientState = 'CLOSED';
    }
    session.established = false;
    updateTcpTables(sim, session, L('RST 异常终止', 'Aborted with RST'));
  },
};

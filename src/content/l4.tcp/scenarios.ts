import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const tcpTopology = {
  nodes: [
    { id: 'PC-A', kind: 'host' as const, label: 'PC-A', x: 120, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }] },
    { id: 'PC-B', kind: 'host' as const, label: 'PC-B', x: 580, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }] },
  ],
  links: [{ id: 'L-AB', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 20 }],
};

const baseParams = [
  { id: 'tcp.window', label: L('接收窗口（字节）', 'Receive window (bytes)'), kind: 'number' as const, min: 1024, max: 65535, step: 1024, default: 65535, affects: L('TCP 首部 Window 字段通告的接收窗口。', 'Receive window advertised in the TCP Window field.') },
  { id: 'tcp.mss', label: L('MSS（字节）', 'MSS (bytes)'), kind: 'number' as const, min: 536, max: 1460, step: 4, default: 1460, affects: L('最大段大小；1460 = 1500 MTU - 20 IPv4 - 20 TCP（常见以太网值）。', 'Maximum segment size; 1460 = 1500 MTU - 20 IPv4 - 20 TCP (common Ethernet value).') },
];

export const chapter: ChapterModule = {
  meta: {
    id: 'l4.tcp',
    title: L('TCP', 'TCP'),
    summary: L('连接状态机、三次握手、四次挥手、TIME_WAIT=2×MSL、重传与拥塞控制（RFC 9293 / 5681）', 'Connection FSM, handshake, teardown, TIME_WAIT=2×MSL, retransmission and congestion control (RFC 9293 / 5681)'),
  },
  scenarios: [
    defineScenario({
      id: 'tcp.handshake-data',
      chapter: 'l4.tcp',
      title: L('三次握手与数据传输', 'Three-way handshake and data transfer'),
      summary: L('完整展示 SYN、SYN/ACK、ACK 的序号/确认号变化，随后发送两段数据并确认。', 'Show SYN, SYN/ACK, ACK sequence/acknowledgment changes, then send two data segments and acknowledge.'),
      difficulty: 'basic',
      topology: tcpTopology,
      params: baseParams,
      faults: [
        { id: 'fault.link.loss', label: L('L-AB 链路丢包（首包必丢）', 'L-AB link loss (first packet dropped)'), kind: 'loss', target: 'L-AB', value: 0.2, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L-AB 的 ARP 请求，PC-A 无法解析链路层地址，握手无法开始。', 'Deterministic first-packet loss: drop the first ARP request on L-AB; PC-A cannot resolve the link-layer address and the handshake cannot start.') },
      ],
      script: [
        { at: 'start', action: 'tcp.handshake', args: { client: 'PC-A', server: 'PC-B', clientPort: 40000, serverPort: 80, clientIsn: 1000, serverIsn: 5000 } },
        { at: 200, action: 'tcp.data', args: { segments: 2, bytes: 100 } },
      ],
      steps: [
        {
          id: 'tcp.syn', title: L('SYN：客户端发起连接', 'SYN: client opens connection'),
          bind: { eventKind: 'app.send', occurrence: 3 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: 'PC-A 主动打开：状态 CLOSED → SYN_SENT，发送 SYN=1、seq=1000 的段，通告 [[field:tcp.window]] 与选项 MSS/Window Scale/SACK。注意 RFC 9293 首部 Reserved 为 4 位，控制位依次 CWR/ECE/URG/ACK/PSH/RST/SYN/FIN。',
            en: 'PC-A opens actively: CLOSED → SYN_SENT, sends SYN=1 with seq=1000, advertising [[field:tcp.window|Window]] and MSS/Window Scale/SACK options. In RFC 9293 the header Reserved field is 4 bits and control bits are CWR/ECE/URG/ACK/PSH/RST/SYN/FIN.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'tcp.syn' }, { type: 'field', id: 'tcp.seq' }, { type: 'field', id: 'tcp.window' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 9293 §3.1（首部格式/标志位）、§3.3.2（状态机）。', en: 'Sources: RFC 9293 §3.1 (header/flags), §3.3.2 (state machine).' },
        },
        {
          id: 'tcp.synack', title: L('SYN/ACK：服务端确认并同步', 'SYN/ACK: server acknowledges and synchronizes'),
          bind: { eventKind: 'app.send', occurrence: 4 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: 'PC-B 从 LISTEN → SYN_RCVD，回送 SYN=1、ACK=1：seq=5000（服务端 ISN）、ack=1001（客户端 seq+1，SYN 消耗一个序号）。',
            en: 'PC-B moves LISTEN → SYN_RCVD and replies SYN=1, ACK=1 with seq=5000 (server ISN) and ack=1001 (client seq+1; SYN consumes one sequence number).',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'tcp.syn' }, { type: 'field', id: 'tcp.ack' }, { type: 'field', id: 'tcp.ackNum' }],
          drawer: 'inspector',
        },
        {
          id: 'tcp.ack', title: L('ACK：连接建立', 'ACK: connection established'),
          bind: { eventKind: 'proto.state', occurrence: 4 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: 'PC-A 发送 ACK=1（seq=1001、ack=5001）进入 ESTABLISHED；PC-B 收到后也从 SYN_RCVD → ESTABLISHED。连接表记录四元组、状态、序号和窗口。',
            en: 'PC-A sends ACK=1 (seq=1001, ack=5001) and enters ESTABLISHED; on receipt PC-B also moves SYN_RCVD → ESTABLISHED. The connection table records the 4-tuple, state, sequence numbers and window.',
          },
          focus: [{ type: 'row', table: 'tcp.conn', id: 'tcp.conn:PC-A:40000:10.0.0.2:80' }, { type: 'state', machine: 'tcp.conn', state: 'ESTABLISHED' }],
          drawer: 'tables',
        },
        {
          id: 'tcp.data', title: L('数据传输与累积确认', 'Data transfer and cumulative ACK'),
          bind: { eventKind: 'app.recv', occurrence: 7 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '客户端发送 100 字节数据段（PSH+ACK），服务端回复 ACK：ack = seq + 长度（累积确认）。两个数据段后客户端 cwnd 随 ACK 增长。',
            en: 'The client sends a 100-byte data segment (PSH+ACK); the server replies ACK with ack = seq + length (cumulative acknowledgment). After two segments the client cwnd grows with ACKs.',
          },
          focus: [{ type: 'field', id: 'tcp.psh' }, { type: 'field', id: 'tcp.seq' }, { type: 'field', id: 'tcp.ackNum' }, { type: 'row', table: 'tcp.conn', id: 'tcp.conn:PC-B:80:10.0.0.1:40000' }],
          drawer: 'tables',
        },
        {
          id: 'tcp.synack-loss', title: L('链路丢包：首个 ARP 请求被丢弃，握手无法开始', 'Link loss: first ARP request dropped; handshake cannot start'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 为把三次握手 SYN 发往 PC-B 而发出的 ARP 请求是 L-AB 上第一个报文，被丢弃（net.drop 原因 loss）；PC-A 无法解析 PC-B 的链路层地址，SYN 未发出，也就没有 SYN/ACK、ACK 或后续数据段，连接未建立。',
            en: 'With the deterministic first-packet default (lossMode=first), PC-A\'s ARP request for reaching PC-B with the SYN is the first packet on L-AB and is dropped (net.drop reason loss); PC-A cannot resolve PC-B\'s link-layer address, the SYN is never sent, and there is no SYN/ACK, ACK or data segment—the connection is not established.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'node', id: 'PC-B' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 9293 §3.1', 'RFC 9293 §3.3.2', 'RFC 9293 §3.7.1', 'RFC 7323 §2.2', 'RFC 2018 §2'],
    }),
    defineScenario({
      id: 'tcp.teardown',
      chapter: 'l4.tcp',
      title: L('四次挥手与 TIME_WAIT（2×MSL）', 'Four-way teardown and TIME_WAIT (2×MSL)'),
      summary: L('主动关闭方经 FIN_WAIT_1/2、被动方经 CLOSE_WAIT/LAST_ACK，客户端在 TIME_WAIT 等待 2×MSL。', 'Active closer passes FIN_WAIT_1/2, passive side CLOSE_WAIT/LAST_ACK, and the client waits 2×MSL in TIME_WAIT.'),
      difficulty: 'standard',
      topology: tcpTopology,
      params: [
        ...baseParams,
        { id: 'tcp.mslMs', label: L('MSL（毫秒）', 'MSL (ms)'), kind: 'number', min: 100, max: 120000, step: 100, default: 120000, affects: L('最大段生存时间；RFC 9293 §3.4.2 取 MSL=2 分钟=120000ms，TIME_WAIT=2×MSL=4 分钟。', 'Maximum Segment Lifetime; RFC 9293 §3.4.2 takes MSL = 2 minutes = 120000 ms, so TIME_WAIT = 2×MSL = 4 minutes.') },
      ],
      faults: [
        { id: 'fault.fast-msl', label: L('MSL 缩短为 1000ms', 'Set MSL to 1000 ms'), kind: 'param', target: 'tcp.mslMs', value: 1000, description: L('缩短演示的 TIME_WAIT 等待（仅用于观察，实际 RFC 值为 2 分钟）。', 'Shorten demo TIME_WAIT wait (for observation only; actual RFC value is 2 minutes).') },
      ],
      script: [
        { at: 'start', action: 'tcp.handshake', args: { client: 'PC-A', server: 'PC-B', clientPort: 40000, serverPort: 80 } },
        { at: 200, action: 'tcp.teardown', args: {} },
      ],
      steps: [
        {
          id: 'fin.active', title: L('主动关闭发送 FIN', 'Active close sends FIN'),
          bind: { eventKind: 'proto.state', occurrence: 6 },
          body: {
            zh: '应用关闭连接，PC-A 从 ESTABLISHED → FIN_WAIT_1 并发送 FIN=1（FIN 也消耗一个序号）。',
            en: 'The application closes; PC-A moves ESTABLISHED → FIN_WAIT_1 and sends FIN=1 (FIN also consumes one sequence number).',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'tcp.fin' }],
          drawer: 'fsm',
        },
        {
          id: 'fin.closewait', title: L('被动方进入 CLOSE_WAIT', 'Passive side enters CLOSE_WAIT'),
          bind: { eventKind: 'proto.state', occurrence: 8 },
          body: {
            zh: 'PC-B 收到 FIN 后回 ACK，进入 CLOSE_WAIT，等待本地应用关闭；PC-A 收到该 ACK 后进入 FIN_WAIT_2。',
            en: 'PC-B receives FIN, replies ACK and enters CLOSE_WAIT waiting for its application; PC-A receives that ACK and enters FIN_WAIT_2.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'state', machine: 'tcp.conn', state: 'CLOSE_WAIT' }],
          drawer: 'fsm',
        },
        {
          id: 'fin.timewait', title: L('TIME_WAIT 等待 2×MSL', 'TIME_WAIT waits 2×MSL'),
          bind: { eventKind: 'proto.state', occurrence: 11 },
          body: {
            zh: 'PC-B 应用关闭发出 FIN 后进入 LAST_ACK；PC-A 收到 FIN 回 ACK 并进入 [[term:tcp.timewait|TIME_WAIT]]。RFC 9293 要求保持 2×MSL：确保最后一个 ACK 能到达对端并让旧重复段在网络中消亡。MSL 取 2 分钟（RFC 9293 §3.4.2），所以 TIME_WAIT = 4 分钟 = 240000ms。',
            en: 'PC-B\'s application closes, sends FIN and enters LAST_ACK; PC-A receives FIN, ACKs and enters [[term:tcp.timewait|TIME_WAIT]]. RFC 9293 requires staying 2×MSL to ensure the final ACK arrives and old duplicates expire. With MSL = 2 minutes (RFC 9293 §3.4.2), TIME_WAIT = 4 minutes = 240000 ms.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'tcp.fin' }, { type: 'field', id: 'tcp.ack' }],
          drawer: 'fsm',
          notes: { zh: '出处：RFC 9293 §3.3.2（状态机）、§3.4.2（MSL=2 分钟）、§3.6 与 §3.10.8（TIME-WAIT 2MSL 定时器）。', en: 'Sources: RFC 9293 §3.3.2 (state machine), §3.4.2 (MSL = 2 minutes), §3.10.7.4 (TIME-WAIT 2MSL timer).' },
        },
        {
          id: 'fin.closed', title: L('2MSL 超时删除 TCB', '2MSL expires; TCB deleted'),
          bind: { eventKind: 'proto.state', occurrence: 13 },
          body: {
            zh: '2×MSL 定时器到期后 PC-A 进入 CLOSED 删除 TCB；服务器收到最后 ACK 后从 LAST_ACK → CLOSED。',
            en: 'When the 2×MSL timer expires PC-A goes to CLOSED and deletes the TCB; the server receives the final ACK and moves LAST_ACK → CLOSED.',
          },
          focus: [{ type: 'state', machine: 'tcp.conn', state: 'CLOSED' }, { type: 'row', table: 'tcp.conn', id: 'tcp.conn:PC-A:40000:10.0.0.2:80' }],
          drawer: 'fsm',
        },
      ],
      rfcRefs: ['RFC 9293 §3.3.2', 'RFC 9293 §3.4.2', 'RFC 9293 §3.6', 'RFC 9293 §3.10.8'],
    }),
    defineScenario({
      id: 'tcp.retransmit',
      chapter: 'l4.tcp',
      title: L('超时重传', 'Retransmission timeout'),
      summary: L('数据段丢失后，发送方在 RTO 定时器到期时以相同序号重传，随后收到 ACK。', 'After a lost data segment, the sender retransmits with the same sequence number when the RTO timer expires, then receives the ACK.'),
      difficulty: 'standard',
      topology: tcpTopology,
      params: [
        ...baseParams,
        { id: 'tcp.rtoMs', label: L('RTO（毫秒）', 'RTO (ms)'), kind: 'number', min: 100, max: 5000, step: 50, default: 300, affects: L('演示用重传超时时间（实际 RTO 由 RTT 估算，RFC 6298）。', 'Demo retransmission timeout (real RTO is estimated from RTT, RFC 6298).') },
      ],
      faults: [
        { id: 'fault.link.down', label: L('断开链路', 'Bring link down'), kind: 'link-down', target: 'L-AB', description: L('观察持续丢包/无 ACK。', 'Observe persistent loss/no ACK.') },
      ],
      script: [
        { at: 'start', action: 'tcp.handshake', args: { client: 'PC-A', server: 'PC-B', clientPort: 40000, serverPort: 80 } },
        { at: 200, action: 'tcp.retransmit', args: { bytes: 100, dropFirst: true } },
      ],
      steps: [
        {
          id: 'rto.send', title: L('发送数据并启动重传定时器', 'Send data and start retransmission timer'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: 'PC-A 发送 seq=1001、100 字节数据，同时启动重传定时器（[[field:tcp.seq]] 占用的序号范围是 1001–1100）。',
            en: 'PC-A sends seq=1001 with 100 bytes of data and starts the retransmission timer ([[field:tcp.seq|sequence number]] 1001–1100).',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'tcp.seq' }],
          drawer: 'inspector',
        },
        {
          id: 'rto.loss', title: L('数据段在链路丢失', 'Data segment lost on the link'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '该 TCP 数据段在途中丢失，丢弃事件记录原因 loss；服务端未收到因此不会发送 ACK。',
            en: 'The TCP data segment is lost in transit and the drop event records reason loss; the server receives nothing and sends no ACK.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'field', id: 'tcp.ackNum' }],
          drawer: 'inspector',
        },
        {
          id: 'rto.expire', title: L('RTO 到期重传', 'RTO expires and retransmits'),
          bind: { eventKind: 'proto.timer', occurrence: 2 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '重传定时器到期仍未收到 ACK，PC-A 以相同序号重传同一数据段。TCP 用序号和累积确认保证幂等交付。',
            en: 'The retransmission timer expires without an ACK; PC-A retransmits the same data with the same sequence number. TCP uses sequence numbers and cumulative ACKs for idempotent delivery.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'tcp.seq' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 9293 §3.8.1（重传超时与 RTO 计算参考 RFC 6298）；累积确认见 §3.4。', en: 'Sources: RFC 9293 §3.8.1 (retransmission timeout, RTO computation per RFC 6298); cumulative ACK in §3.4.' },
        },
        {
          id: 'rto.ack', title: L('重传后收到 ACK', 'ACK received after retransmission'),
          bind: { eventKind: 'app.recv', occurrence: 8 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '服务器收到重传段后回复 ACK，ack=1101 确认全部 100 字节；客户端停止定时器并推进发送窗口。',
            en: 'The server receives the retransmitted segment and replies ACK with ack=1101 acknowledging all 100 bytes; the client stops the timer and advances its window.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'tcp.ackNum' }],
          drawer: 'inspector',
        },
        {
          id: 'rto.link-down', title: L('链路断开：握手与数据均无法发送', 'Link down: handshake and data cannot be sent'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.down', active: true },
          body: {
            zh: 'L-AB 在场景开始即断开（fault.link.down），连 ARP 请求也在本地被丢弃，三次握手无法开始；因此不会进入数据发送阶段，也不会启动 RTO 重传定时器。恢复链路后可观察 RTO 重传与 ACK。',
            en: 'L-AB is down from the start (fault.link.down), so even the ARP request is dropped locally and the three-way handshake cannot begin; the data-transfer phase never starts and no RTO retransmission timer runs. Restore the link to observe RTO retransmission and ACK.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 9293 §3.1', 'RFC 9293 §3.8.1', 'RFC 6298'],
    }),
    defineScenario({
      id: 'tcp.congestion',
      chapter: 'l4.tcp',
      title: L('拥塞控制：慢启动、拥塞避免、快速恢复', 'Congestion control: slow start, avoidance, fast recovery'),
      summary: L('按 RFC 5681 展示初始窗口、慢启动增长到 ssthresh、拥塞避免、3 个重复 ACK 触发快速重传/恢复。', 'Per RFC 5681: initial window, slow-start growth to ssthresh, congestion avoidance, and 3 duplicate ACKs triggering fast retransmit/recovery.'),
      difficulty: 'deep',
      topology: tcpTopology,
      params: [
        ...baseParams,
        { id: 'tcp.ssthresh', label: L('ssthresh 初值（字节）', 'Initial ssthresh (bytes)'), kind: 'number', min: 2920, max: 43800, step: 1460, default: 11680, affects: L('慢启动阈值；默认 8×1460=11680 字节。', 'Slow start threshold; default 8×1460 = 11680 bytes.') },
      ],
      faults: [
        { id: 'fault.ssthresh4', label: L('ssthresh 改为 4 MSS', 'Set ssthresh to 4 MSS'), kind: 'param', target: 'tcp.ssthresh', value: 5840, description: L('更早进入拥塞避免。', 'Enter congestion avoidance sooner.') },
      ],
      script: [
        { at: 'start', action: 'tcp.handshake', args: { client: 'PC-A', server: 'PC-B', clientPort: 40000, serverPort: 80 } },
        { at: 200, action: 'tcp.congestion', args: { ssthreshSegs: 8 } },
      ],
      steps: [
        {
          id: 'cc.iw', title: L('初始窗口 IW', 'Initial window IW'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: 'RFC 5681 §3.1：SMSS > 2190 字节时 IW = 2×SMSS；1095 < SMSS ≤ 2190 时 IW = 3×SMSS；SMSS ≤ 1095 时 IW = 4×SMSS。对 SMSS=1460，IW=3×1460=4380 字节（3 MSS）。',
            en: 'RFC 5681 §3.1: IW = 2×SMSS if SMSS > 2190; IW = 3×SMSS if 1095 < SMSS ≤ 2190; IW = 4×SMSS if SMSS ≤ 1095. For SMSS=1460, IW=3×1460=4380 bytes (3 MSS).',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'row', table: 'tcp.conn', id: 'tcp.conn:PC-A:40000:10.0.0.2:80' }],
          drawer: 'tables',
        },
        {
          id: 'cc.slow-start', title: L('慢启动', 'Slow start'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          body: {
            zh: '当 cwnd < ssthresh 时进入慢启动：每收到一个覆盖新数据的 ACK，cwnd 增加至多 SMSS 字节（每 RTT 近似翻倍）。',
            en: 'While cwnd < ssthresh, slow start increments cwnd by at most SMSS bytes per ACK covering new data (roughly doubling per RTT).',
          },
          focus: [{ type: 'row', table: 'tcp.conn', id: 'tcp.conn:PC-A:40000:10.0.0.2:80' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 5681 §3.1（Slow Start and Congestion Avoidance）。', en: 'Source: RFC 5681 §3.1 (Slow Start and Congestion Avoidance).' },
        },
        {
          id: 'cc.avoidance', title: L('拥塞避免', 'Congestion avoidance'),
          bind: { eventKind: 'proto.decision', occurrence: 7 },
          body: {
            zh: '当 cwnd ≥ ssthresh，每收到 ACK 只小幅增加 cwnd（约每个 RTT 增加 1 SMSS），避免过快占满瓶颈链路。',
            en: 'When cwnd ≥ ssthresh, each ACK increases cwnd only slightly (about 1 SMSS per RTT), avoiding rapid saturation of the bottleneck.',
          },
          focus: [{ type: 'node', id: 'PC-A' }],
          drawer: 'tables',
        },
        {
          id: 'cc.fast', title: L('快速重传与快速恢复', 'Fast retransmit and fast recovery'),
          bind: { eventKind: 'proto.decision', occurrence: 8 },
          body: {
            zh: '收到 3 个重复 ACK 时不等超时：ssthresh 设为 max(FlightSize/2, 2×SMSS)，立即重传丢失段；快速恢复期间 cwnd = ssthresh + 3×SMSS，收到新 ACK 后 cwnd=ssthresh 并进入拥塞避免。',
            en: 'After 3 duplicate ACKs without waiting for a timeout: set ssthresh = max(FlightSize/2, 2×SMSS) and retransmit immediately; during fast recovery cwnd = ssthresh + 3×SMSS, and on a new ACK set cwnd = ssthresh and enter congestion avoidance.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'row', table: 'tcp.conn', id: 'tcp.conn:PC-A:40000:10.0.0.2:80' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 5681 §3.2（Fast Retransmit/Fast Recovery）；CUBIC 见 RFC 9438（可选扩展）。', en: 'Sources: RFC 5681 §3.2 (Fast Retransmit/Fast Recovery); CUBIC in RFC 9438 (optional extension).' },
        },
      ],
      rfcRefs: ['RFC 9293 §3.1', 'RFC 5681 §3.1', 'RFC 5681 §3.2'],
    }),
    defineScenario({
      id: 'tcp.rst',
      chapter: 'l4.tcp',
      title: L('RST 异常终止', 'Abort with RST'),
      summary: L('注入 RST 段后连接立即进入 CLOSED，不经过正常四次挥手。', 'Injecting an RST moves the connection immediately to CLOSED without the normal four-way close.'),
      difficulty: 'basic',
      topology: tcpTopology,
      params: baseParams,
      faults: [
        { id: 'fault.link.down', label: L('断开链路', 'Bring link down'), kind: 'link-down', target: 'L-AB', description: L('模拟链路中断。', 'Simulate link outage.') },
      ],
      script: [
        { at: 'start', action: 'tcp.handshake', args: { client: 'PC-A', server: 'PC-B', clientPort: 40000, serverPort: 80 } },
        { at: 200, action: 'tcp.rst', args: { from: 'client' } },
      ],
      steps: [
        {
          id: 'rst.send', title: L('发送 RST', 'Send RST'),
          bind: { eventKind: 'proto.state', occurrence: 6 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '客户端发送 RST=1 的段，本地状态从 ESTABLISHED 直接变为 CLOSED，丢弃未发送数据与定时器。',
            en: 'The client sends a segment with RST=1; local state goes ESTABLISHED → CLOSED immediately, discarding unsent data and timers.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'tcp.rst' }],
          drawer: 'fsm',
        },
        {
          id: 'rst.recv', title: L('对端收到 RST 后关闭', 'Peer closes on RST'),
          bind: { eventKind: 'proto.state', occurrence: 7 },
          when: { fault: 'fault.link.down', active: false },
          body: {
            zh: '服务端收到 RST 后也立即进入 CLOSED，不发送 ACK，也不经历 FIN_WAIT/CLOSE_WAIT。',
            en: 'The server receives RST and also moves immediately to CLOSED; it sends no ACK and does not traverse FIN_WAIT/CLOSE_WAIT.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'state', machine: 'tcp.conn', state: 'CLOSED' }],
          drawer: 'fsm',
        },
        {
          id: 'rst.link-down', title: L('链路断开：RST 无法送达对端', 'Link down: RST cannot reach the peer'),
          bind: { eventKind: 'proto.state', at: 200 },
          when: { fault: 'fault.link.down', active: true },
          body: {
            zh: 'L-AB 在场景开始即断开，三次握手没有完成；200ms 时应用注入 RST，客户端本地连接直接异常终止并进入 CLOSED，但 RST 报文无法发到 PC-B，对端不会经历“收到 RST 后关闭”。',
            en: 'L-AB is down from the start, so the handshake never completes; at 200 ms the application injects RST and the client connection aborts locally to CLOSED, but the RST cannot reach PC-B, so the peer never goes through "close on receiving RST".',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 9293 §3.1', 'RFC 9293 §3.3.2'],
    }),
  ],
};

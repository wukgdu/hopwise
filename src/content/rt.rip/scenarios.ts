import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const rif = (id: string, name: string, ip: string, mask: string, mac: string) => ({ id, name, ip, mask, mac, mtu: 1500 });

export const chapter: ChapterModule = {
  meta: {
    id: 'rt.rip',
    title: L('RIP / RIPv2', 'RIP / RIPv2'),
    summary: L('距离向量路由：RIPv1 有类广播与 RIPv2 无类/组播/认证（RFC 1058 / RFC 2453）', 'Distance-vector routing: classful RIPv1 broadcast and classless RIPv2 with multicast/authentication (RFC 1058 / RFC 2453)'),
  },
  scenarios: [
    defineScenario({
      id: 'rip.v1-basic',
      chapter: 'rt.rip',
      title: L('RIPv1：请求/响应与跳数收敛', 'RIPv1: request/response and hop-count convergence'),
      summary: L('RIPv1 运行在 UDP 520，使用 4 字节首部 + 20 字节路由条目；展示 metric 加 1、30/180/120 秒定时器与 infinity=16 撤销。', 'RIPv1 runs on UDP 520 with a 4-byte header and 20-byte route entries; shows metric +1, 30/180/120 s timers and infinity=16 withdrawal.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'R1', kind: 'router', label: 'R1', x: 200, y: 220, routerId: '1.1.1.1', ifaces: [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:11:00:00:00:01'), rif('eth1', 'eth1', '192.168.1.1', '255.255.255.0', '00:11:00:00:00:02')] },
          { id: 'R2', kind: 'router', label: 'R2', x: 460, y: 220, routerId: '2.2.2.2', ifaces: [rif('eth0', 'eth0', '10.0.0.2', '255.255.255.0', '00:22:00:00:00:01'), rif('eth1', 'eth1', '10.0.1.1', '255.255.255.0', '00:22:00:00:00:02')] },
          { id: 'R3', kind: 'router', label: 'R3', x: 720, y: 220, routerId: '3.3.3.3', ifaces: [rif('eth0', 'eth0', '10.0.1.2', '255.255.255.0', '00:33:00:00:00:01')] },
          { id: 'H1', kind: 'host', label: 'H1', x: 200, y: 400, ifaces: [rif('eth0', 'eth0', '192.168.1.10', '255.255.255.0', '00:aa:00:00:00:01')] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20 },
          { id: 'L-H1', a: { node: 'R1', iface: 'eth1' }, b: { node: 'H1', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'rip.updateSeconds', label: L('更新间隔（秒）', 'Update interval (s)'), kind: 'number', min: 1, max: 60, step: 1, default: 30, affects: L('周期 Response 间隔；RFC 1058 §3.3 为 30 秒。', 'Periodic Response interval; 30 s in RFC 1058 §3.3.') },
        { id: 'rip.timeoutSeconds', label: L('超时（秒）', 'Timeout (s)'), kind: 'number', min: 10, max: 600, step: 10, default: 180, affects: L('路由失效超时；RFC 1058 §3.3 / RFC 2453 §3.8 为 180 秒。', 'Route timeout; 180 s in RFC 1058 §3.3 / RFC 2453 §3.8.') },
        { id: 'rip.gcSeconds', label: L('垃圾回收时间（秒）', 'Garbage collection (s)'), kind: 'number', min: 10, max: 600, step: 10, default: 120, affects: L('metric=16 后保留用于通告不可达的时间；RFC 1058 §3.3 / RFC 2453 §3.8 为 120 秒。', 'Time to retain metric=16 before deletion; 120 s in RFC 1058 §3.3 / RFC 2453 §3.8.') },
      ],
      faults: [
        { id: 'fault.l12.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('R2 无法从 R1 学习路由。', 'R2 cannot learn routes from R1.') },
        { id: 'fault.l12.loss', label: L('R1–R2 链路丢包（首包必丢）', 'R1–R2 link loss (first packet dropped)'), kind: 'loss', target: 'L12', value: 0.3, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L12 的 RIPv1 更新（R1→R2），后续更新正常转发。', 'Deterministic first-packet loss: drop the first RIPv1 update on L12 (R1→R2); later updates pass normally.') },
      ],
      script: [
        { at: 'start', action: 'rip.v1-send', args: { from: 'R1', to: 'R2', command: 2, entries: [{ ip: '192.168.1.0', metric: 1 }] } },
        { at: 200, action: 'rip.v1-send', args: { from: 'R2', to: 'R3', command: 2, entries: [{ ip: '192.168.1.0', metric: 2 }] } },
        { at: 400, action: 'rip.v1-send', args: { from: 'R1', to: 'R2', command: 2, entries: [{ ip: '192.168.1.0', metric: 16 }] } },
        { at: 600, action: 'rip.v1-send', args: { from: 'R2', to: 'R3', command: 2, entries: [{ ip: '192.168.1.0', metric: 16 }] } },
      ],
      steps: [
        {
          id: 'rip.hdr', title: L('RIP 首部 4 字节', '4-byte RIP header'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'RIP 封装在 UDP 目的端口 520 中。首部 4 字节：[[field:rip.command]]（1 Request / 2 Response）、[[field:rip.version]]（RIPv1 为 1）与 [[field:rip.reserved]]（must be zero）。RIP 报文最大 512 字节（不含 IP/UDP 首部）。',
            en: 'RIP is carried in UDP destination port 520. The 4-byte header has [[field:rip.command|Command]] (1 Request / 2 Response), [[field:rip.version|Version]] (1 for RIPv1) and [[field:rip.reserved|must-be-zero]]. A RIP datagram is at most 512 octets excluding IP/UDP headers.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'link', id: 'L12' }, { type: 'field', id: 'rip.command' }, { type: 'field', id: 'rip.version' }, { type: 'field', id: 'udp.dstPort' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 1058 §3.1（Message formats：UDP 端口 520、命令 1/2、版本 1、最大 512 字节）。', en: 'Source: RFC 1058 §3.1 (Message formats: UDP port 520, commands 1/2, version 1, max 512 octets).' },
        },
        {
          id: 'rip.v1-entry', title: L('RIPv1 路由条目 20 字节', '20-byte RIPv1 route entry'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: '每个路由条目 20 字节：[[field:ripv1.entry.afi]]=2（AF_INET）、[[field:ripv1.entry.zero1]]/zero2/zero3 必须为 0、[[field:ripv1.entry.ip]] 目的网络、[[field:ripv1.entry.metric]]=1（1–15 有效，16 为不可达）。RIPv1 没有子网掩码字段，按有类网络解释（192.168.1.0 为 C 类 /24）。',
            en: 'Each route entry is 20 octets: [[field:ripv1.entry.afi|AFI]]=2 (AF_INET), [[field:ripv1.entry.zero1|must-be-zero]] fields, [[field:ripv1.entry.ip|IP Address]], and [[field:ripv1.entry.metric|Metric]]=1 (1–15 valid, 16 unreachable). RIPv1 has no subnet mask field and uses classful interpretation (192.168.1.0 is class C /24).',
          },
          focus: [{ type: 'field', id: 'ripv1.entry.afi' }, { type: 'field', id: 'ripv1.entry.ip' }, { type: 'field', id: 'ripv1.entry.metric' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 1058 §3.1（address family identifier、IP address、metric 1–15/16）。', en: 'Source: RFC 1058 §3.1 (address family identifier, IP address, metric 1–15/16).' },
        },
        {
          id: 'rip.loss', title: L('链路丢包：首个 RIP Response 被丢弃', 'Link loss: first RIP Response dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.l12.loss', active: true, alsoFaults: { 'fault.l12.down': false } },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：R1 的首个 RIPv1 Response（p-1，UDP 520→520、cmd=2、目的 255.255.255.255）是 L12 上第一个报文，在链路上被丢弃（net.drop 原因 loss）。R2 没收到这次更新，路由表不更新，因此 R2 从 R1 的学习被延后一个更新周期；R1 在下一更新时刻重发（p-3）后，R2 收到本次内容。R2 发往 R3 的更新在 t=220 已被 R3 收到并安装（见下一步）。',
            en: 'With the deterministic first-packet default (lossMode=first), the first RIPv1 Response from R1 (p-1, UDP 520→520, cmd=2, destination 255.255.255.255) is the first packet on L12 and is dropped (net.drop reason loss). R2 receives no update and does not update its routing table, so R2 learning from R1 is delayed by one update interval; when R1 retransmits at the next update time (p-3), R2 receives it. R2\'s update toward R3 was already received and installed at t=220 (see the next step).',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 1058 §3.3（Timers：30 秒周期更新、180 秒超时、120 秒垃圾回收）、§3.4.2（Response 处理）。', en: 'Sources: RFC 1058 §3.3 (Timers: 30 s periodic updates, 180 s timeout, 120 s garbage collection), §3.4.2 (Response processing).' },
        },
        {
          id: 'rip.loss-down', title: L('链路断开时丢包故障被遮蔽', 'Link-down masks the loss fault'),
          bind: { eventKind: 'net.rx', occurrence: 1 },
          when: { fault: 'fault.l12.loss', active: true, alsoFaults: { 'fault.l12.down': true } },
          body: {
            zh: '同时开启 R1–R2 链路断开和 L12 丢包时，L12 已处于 down：R1 的 RIP 更新根本不会发出，因此不会产生 L12 上的 net.drop(loss) 事件，丢包故障被链路断开遮蔽；此变体中仍能看到的网络接收是 R2→R3 的更新（本步骤定位到该 net.rx 事件），而非 L12 报文。只开启丢包而不断开链路时，可看到首个 RIPv1 Response 被丢弃的步骤。',
            en: 'When both the R1–R2 link-down fault and L12 loss fault are active, L12 is already down: R1 never sends its RIP update, so no net.drop(loss) event occurs on L12 and link-down masks the loss fault; the network reception still visible in this variant is R2→R3\'s update (which this step anchors to), not L12 traffic. Enable loss without link-down to see the first RIPv1 Response dropped.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
        },
        {
          id: 'rip.metric', title: L('距离向量：metric 加 1', 'Distance vector: metric increments by 1'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: 'R2 从 R1 收到 192.168.1.0 的 [[term:rip.metric|RIP 度量]] metric=1，安装时加 1 跳为 metric=2，下一跳为 R1 接口 10.0.0.1。R2 再向 R3 通告时携带 metric=2，R3 安装为 metric=3。RIP 以跳数为度量，最大有效值 15，16 表示不可达。',
            en: 'R2 receives 192.168.1.0 with [[term:rip.metric|RIP metric]]=1 from R1 and installs it as metric=2 (+1 hop) via next hop 10.0.0.1. R2 advertises metric=2 to R3, which installs metric=3. RIP uses hop count: max valid metric 15, 16 means unreachable.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'route', id: 'route:R2:192.168.1.0/24' }, { type: 'row', table: 'route', id: 'route:R3:192.168.1.0/24' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 1058 §3.4.2（Response 处理与 metric 计算）；RIPv1 有类寻址限制见 §3.1 与 RFC 2453 §3.7。', en: 'Sources: RFC 1058 §3.4.2 (Response processing and metric); classful RIPv1 limitation in §3.1 and RFC 2453 §3.7.' },
        },
        {
          id: 'rip.timers', title: L('RIP 定时器：30 / 180 / 120 秒', 'RIP timers: 30 / 180 / 120 s'),
          bind: { eventKind: 'proto.timer', at: 400 },
          body: {
            zh: 'RIP 有三个定时器：每 30 秒发送一次完整 Response（为避免同步可加 0–5 秒抖动）；路由 180 秒未更新则超时进入删除流程；删除后以 metric=16 保留 120 秒（垃圾回收）再彻底移除。',
            en: 'RIP has three timers: every 30 s send a full Response (with 0–5 s jitter to avoid synchronization); a route times out after 180 s without update and enters deletion; it is retained with metric=16 for 120 s (garbage collection) before removal.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'node', id: 'R2' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 1058 §3.3（Timers：30 秒更新、180 秒超时、120 秒垃圾回收）；RFC 2453 §3.8 相同。', en: 'Source: RFC 1058 §3.3 (Timers: 30 s update, 180 s timeout, 120 s garbage collection); same values in RFC 2453 §3.8.' },
        },
        {
          id: 'rip.withdraw', title: L('metric=16 撤销路由', 'Withdraw with metric=16'),
          bind: { eventKind: 'table.remove', occurrence: 1 },
          body: {
            zh: '当收到 metric=16（infinity）的更新（或 180 秒超时）时，路由进入删除流程：metric 置为 16 并触发更新通告邻居，垃圾回收定时器到期后从表中删除。本步展示 metric=16 使 R2/R3 撤销 192.168.1.0/24 路由。',
            en: 'On receiving metric=16 (infinity) or after the 180 s timeout, the route enters deletion: metric is set to 16 and neighbors are notified; it is removed after garbage collection. Here metric=16 withdraws 192.168.1.0/24 from R2/R3.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'route', id: 'route:R2:192.168.1.0/24' }, { type: 'row', table: 'route', id: 'route:R3:192.168.1.0/24' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 1058 §3.3/§3.4.2（metric 16 与删除流程）；RIPv2 相同见 RFC 2453 §3.8/§3.9.2。', en: 'Sources: RFC 1058 §3.3/§3.4.2 (metric 16 and deletion); equivalent RIPv2 behavior in RFC 2453 §3.8/§3.9.2.' },
        },
      ],
      rfcRefs: ['RFC 1058 §3.1', 'RFC 1058 §3.3', 'RFC 1058 §3.4', 'RFC 1058 §3.4.2', 'RFC 2453 §3.7', 'RFC 2453 §3.8'],
    }),
    defineScenario({
      id: 'rip.v2-update',
      chapter: 'rt.rip',
      title: L('RIPv2：无类路由、组播与毒化反转', 'RIPv2: classless routes, multicast and poison reverse'),
      summary: L('RIPv2 增加 Route Tag / Subnet Mask / Next Hop 字段，支持 224.0.0.9 组播、无类 /23 前缀、简单密码认证与水平分割/毒化反转。', 'RIPv2 adds Route Tag / Subnet Mask / Next Hop, supports 224.0.0.9 multicast, classless /23 prefixes, simple-password auth and split horizon/poison reverse.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'R1', kind: 'router', label: 'R1', x: 200, y: 220, routerId: '1.1.1.1', ifaces: [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:11:00:00:00:01')] },
          { id: 'R2', kind: 'router', label: 'R2', x: 460, y: 220, routerId: '2.2.2.2', ifaces: [rif('eth0', 'eth0', '10.0.0.2', '255.255.255.0', '00:22:00:00:00:01'), rif('eth1', 'eth1', '10.0.1.1', '255.255.255.0', '00:22:00:00:00:02')] },
          { id: 'R3', kind: 'router', label: 'R3', x: 720, y: 220, routerId: '3.3.3.3', ifaces: [rif('eth0', 'eth0', '10.0.1.2', '255.255.255.0', '00:33:00:00:00:01')] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'rip.updateSeconds', label: L('更新间隔（秒）', 'Update interval (s)'), kind: 'number', min: 1, max: 60, step: 1, default: 30, affects: L('周期 Response 间隔；RFC 2453 §3.8 为 30 秒（可加 0–5 秒抖动）。', 'Periodic Response interval; 30 s in RFC 2453 §3.8 (with 0–5 s jitter).') },
      ],
      faults: [
        { id: 'fault.l23.down', label: L('断开 R2–R3', 'Bring R2–R3 down'), kind: 'link-down', target: 'L23', description: L('R3 无法学习 R2 通告的前缀。', 'R3 cannot learn prefixes advertised by R2.') },
      ],
      script: [
        { at: 'start', action: 'rip.v2-send', args: { from: 'R1', to: 'R2', command: 2, entries: [{ ip: '10.10.0.0', mask: '255.255.254.0', routeTag: 100, nextHop: '0.0.0.0', metric: 1 }] } },
        { at: 200, action: 'rip.v2-send', args: { from: 'R2', to: 'R3', command: 2, entries: [{ ip: '10.10.0.0', mask: '255.255.254.0', routeTag: 100, nextHop: '0.0.0.0', metric: 2 }] } },
        { at: 400, action: 'rip.v2-send', args: { from: 'R2', to: 'R1', command: 2, poisonReverse: true, entries: [{ ip: '10.10.0.0', mask: '255.255.254.0', routeTag: 100, metric: 16 }] } },
      ],
      steps: [
        {
          id: 'ripv2.hdr-entry', title: L('RIPv2 首部与 20 字节路由条目', 'RIPv2 header and 20-byte route entry'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'RIPv2 使用相同 4 字节首部（[[field:rip.command]]、[[field:rip.version]]=2），但路由条目扩展为 20 字节：[[field:rip.entry.afi]]=2、[[field:rip.entry.routeTag]]=100、[[field:rip.entry.ip]]=10.10.0.0、[[field:rip.entry.subnetMask]]=255.255.254.0（/23）、[[field:rip.entry.nextHop]]（0.0.0.0 表示使用发送方地址）、[[field:rip.entry.metric]]=1。',
            en: 'RIPv2 uses the same 4-byte header ([[field:rip.command|Command]], [[field:rip.version|Version]]=2) but 20-byte route entries with [[field:rip.entry.afi|AFI]]=2, [[field:rip.entry.routeTag|Route Tag]]=100, [[field:rip.entry.ip|IP Address]]=10.10.0.0, [[field:rip.entry.subnetMask|Subnet Mask]]=255.255.254.0 (/23), [[field:rip.entry.nextHop|Next Hop]] (0.0.0.0 means sender address), and [[field:rip.entry.metric|Metric]]=1.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'rip.version' }, { type: 'field', id: 'rip.entry.routeTag' }, { type: 'field', id: 'rip.entry.subnetMask' }, { type: 'field', id: 'rip.entry.nextHop' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2453 §3.6（Message Format）与 §4（RIPv2 扩展：Route Tag §4.2、Subnet Mask §4.3、Next Hop §4.4）。', en: 'Sources: RFC 2453 §3.6 (Message Format) and §4 (RIPv2 extensions: Route Tag §4.2, Subnet Mask §4.3, Next Hop §4.4).' },
        },
        {
          id: 'ripv2.mcast', title: L('组播 224.0.0.9 与 UDP 520', 'Multicast 224.0.0.9 and UDP 520'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'RIPv2 周期更新发往 IP 组播地址 [[field:ipv4.dst]]=224.0.0.9，对应以太网组播 MAC 01:00:5e:00:00:09，UDP 源/目的端口均为 [[field:udp.dstPort]]=520。相比 RIPv1 的 255.255.255.255 广播，组播减少了对不监听 RIP 主机的打扰。',
            en: 'Periodic RIPv2 updates are sent to IP multicast [[field:ipv4.dst|destination]]=224.0.0.9, mapped to Ethernet multicast MAC 01:00:5e:00:00:09, with UDP source/destination port [[field:udp.dstPort|520]]. Compared with RIPv1 broadcast 255.255.255.255, multicast reduces load on hosts not listening to RIP.',
          },
          focus: [{ type: 'link', id: 'L12' }, { type: 'field', id: 'ipv4.dst' }, { type: 'field', id: 'eth.dst' }, { type: 'field', id: 'udp.dstPort' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2453 §4.5（Multicasting：224.0.0.9）；端口 520 见 §3.6。', en: 'Source: RFC 2453 §4.5 (Multicasting: 224.0.0.9); port 520 in §3.6.' },
        },
        {
          id: 'ripv2.classless', title: L('无类前缀 /23 与下一跳', 'Classless /23 prefix and next hop'),
          bind: { eventKind: 'proto.decision', at: 20 },
          body: {
            zh: 'R2 收到 10.10.0.0/23（Subnet Mask 255.255.254.0），metric+1 后安装为 metric=2，下一跳为 10.0.0.1；R2 再向 R3 通告 metric=2，R3 安装 metric=3，下一跳 10.0.1.1。RIP [[term:rip.metric|度量]] 仍为跳数，但 RIPv2 通过 Subnet Mask 支持 VLSM/CIDR 无类前缀（10.10.0.0 是 A 类网络，RIPv1 无法表达 /23）。',
            en: 'R2 receives 10.10.0.0/23 (Subnet Mask 255.255.254.0), adds 1 hop and installs metric=2 via 10.0.0.1; R2 advertises metric=2 to R3, which installs metric=3 via 10.0.1.1. RIP [[term:rip.metric|metric]] is still hop count, but RIPv2 Subnet Mask enables VLSM/CIDR classless prefixes (10.10.0.0 is class A; RIPv1 cannot express /23).',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'route', id: 'route:R2:10.10.0.0/23' }, { type: 'row', table: 'route', id: 'route:R3:10.10.0.0/23' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 2453 §3.7（Addressing Considerations）、§3.9.2（Response 处理）、§4.3（Subnet Mask）、§4.4（Next Hop）。', en: 'Sources: RFC 2453 §3.7 (Addressing Considerations), §3.9.2 (Response processing), §4.3 (Subnet Mask), §4.4 (Next Hop).' },
        },
        {
          id: 'ripv2.poison', title: L('水平分割与毒化反转', 'Split horizon and poison reverse'),
          bind: { eventKind: 'proto.decision', at: 400 },
          body: {
            zh: 'R2 从 R1 学到 10.10.0.0/23；向学来路由的接口 R1 方向回告时，[[term:rip.split-horizon|水平分割]]可抑制该路由，[[term:rip.poison-reverse|毒化反转]]则显式通告 metric=16（infinity）以加速坏路由清除、避免计数到无穷。',
            en: 'R2 learned 10.10.0.0/23 from R1; when advertising back toward R1 on the interface it was learned from, [[term:rip.split-horizon|split horizon]] omits the route, while [[term:rip.poison-reverse|poison reverse]] advertises metric=16 (infinity) to speed bad-route removal and prevent counting to infinity.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'node', id: 'R1' }, { type: 'field', id: 'rip.entry.metric' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 2453 §3.4.3（Split horizon）；RFC 1058 也讨论水平分割/毒化反转与计数到无穷。', en: 'Source: RFC 2453 §3.4.3 (Split horizon); RFC 1058 also discusses split horizon/poison reverse and counting to infinity.' },
        },
        {
          id: 'ripv2.auth', title: L('RIPv2 简单密码认证（选项说明）', 'RIPv2 simple-password auth (note)'),
          bind: { eventKind: 'app.send', at: 400 },
          body: {
            zh: 'RIPv2 认证占用第一个路由条目：[[field:rip.entry.afi]]=0xFFFF，Authentication Type=2 表示明文简单口令，后 16 字节为口令（不足 16 字节右补 0）。含认证条目时最多可再带 24 条路由。',
            en: 'RIPv2 authentication occupies the first route entry: [[field:rip.entry.afi|AFI]]=0xFFFF, Authentication Type=2 for simple plain-text password, followed by 16 octets of password (null-padded on the right). With an authentication entry at most 24 routes remain.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'field', id: 'rip.entry.afi' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2453 §4.1（Authentication：AFI 0xFFFF、Authentication Type 2 simple password、16 字节口令）；本演示报文不携带口令条目，仅说明字段语义。', en: 'Source: RFC 2453 §4.1 (Authentication: AFI 0xFFFF, Authentication Type 2 simple password, 16-octet password); demo packets omit the password entry and explain its semantics.' },
        },
      ],
      rfcRefs: ['RFC 2453 §3.4.3', 'RFC 2453 §3.6', 'RFC 2453 §3.7', 'RFC 2453 §3.8', 'RFC 2453 §3.9.2', 'RFC 2453 §4.1', 'RFC 2453 §4.2', 'RFC 2453 §4.3', 'RFC 2453 §4.4', 'RFC 2453 §4.5'],
    }),
  ],
};

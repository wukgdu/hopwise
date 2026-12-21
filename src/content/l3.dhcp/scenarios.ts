import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l3.dhcp',
    title: L('DHCP', 'DHCP'),
    summary: L('DORA 交互、租期续租与 DHCP 中继（RFC 2131 / 2132）', 'DORA exchange, lease renewal and DHCP relay (RFC 2131 / 2132)'),
  },
  scenarios: [
    defineScenario({
      id: 'dhcp.dora',
      chapter: 'l3.dhcp',
      title: L('DHCP DORA 与续租', 'DHCP DORA and renewal'),
      summary: L('客户端通过 Discover/Offer/Request/Ack 获取地址与选项，并在 T1 续租。', 'Client obtains address/options via Discover/Offer/Request/Ack and renews at T1.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 120, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', mtu: 1500 }] },
          { id: 'DHCP', kind: 'host', label: 'DHCP Server', x: 560, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:dd:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [{ id: 'L-AD', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'DHCP', iface: 'eth0' }, delayMs: 30 }],
      },
      params: [
        { id: 'dhcp.leaseSeconds', label: L('演示租期（秒）', 'Demo lease time (s)'), kind: 'number', min: 2, max: 60, step: 1, default: 4, affects: L('服务器在 DHCPOFFER/ACK 选项 51 中给出的租期；租期由服务器配置，非 RFC 固定默认值。本演示默认 4 秒便于观察 T1=2 秒续租。', 'Lease time in server options 51; configured by the server (no RFC fixed default). Defaults to 4 s in this demo so T1 = 2 s renewal is observable.') },
        { id: 'dhcp.offeredIp', label: L('分配地址', 'Offered IP address'), kind: 'select', options: [{ value: '10.0.0.50', label: L('10.0.0.50', '10.0.0.50') }, { value: '10.0.0.60', label: L('10.0.0.60', '10.0.0.60') }], default: '10.0.0.50', affects: L('地址池中提供给客户端的地址。', 'Address offered from the pool.') },
      ],
      faults: [
        { id: 'fault.link.loss', label: L('L-AD 链路丢包（首包必丢）', 'L-AD link loss (first packet dropped)'), kind: 'loss', target: 'L-AD', value: 0.2, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L-AD 的 DHCPDISCOVER，地址获取流程无法完成。', 'Deterministic first-packet loss: drop the first DHCPDISCOVER on L-AD so address acquisition cannot complete.') },
      ],
      script: [
        { at: 'start', action: 'dhcp.dora', args: { client: 'PC-A', server: 'DHCP', offeredIp: '10.0.0.50', gateway: '10.0.0.1', dns: '10.0.0.1', mask: '255.255.255.0' } },
        { at: 500, action: 'dhcp.renew', args: { client: 'PC-A', server: 'DHCP' } },
      ],
      steps: [
        {
          id: 'dhcp.discover', title: L('DHCPDISCOVER', 'DHCPDISCOVER'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: '客户端还没有 IP，从 0.0.0.0:68 向 255.255.255.255:67 广播 DHCPDISCOVER（[[field:dhcp.msgType]]=1，以太网目的广播）；[[field:dhcp.xid]] 用于匹配事务，[[field:dhcp.chaddr]] 携带客户端 MAC。',
            en: 'With no IP yet, the client broadcasts DHCPDISCOVER from 0.0.0.0:68 to 255.255.255.255:67 ([[field:dhcp.msgType|message type]]=1, broadcast Ethernet); [[field:dhcp.xid|xid]] matches the transaction and [[field:dhcp.chaddr|chaddr]] carries the client MAC.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'dhcp.msgType' }, { type: 'field', id: 'dhcp.chaddr' }, { type: 'field', id: 'dhcp.xid' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 2131 §2（报文格式）、§3.1（地址分配）；端口 67/68 见 RFC 2131 §3；选项 53 见 RFC 2132 §9.6。', en: 'Sources: RFC 2131 §2 (message format), §3.1 (address allocation); ports 67/68 in RFC 2131 §3; option 53 in RFC 2132 §9.6.' },
        },
        {
          id: 'dhcp.offer', title: L('DHCPOFFER', 'DHCPOFFER'),
          bind: { eventKind: 'app.recv', occurrence: 4 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '服务器回复 OFFER（Type 2）：[[field:dhcp.yiaddr]] 提供地址，op=2（BOOTREPLY），并携带选项 54 服务器标识、51 租期、1 子网掩码、3 网关、6 DNS。',
            en: 'The server returns OFFER (Type 2): [[field:dhcp.yiaddr|yiaddr]] offers the address, op=2 (BOOTREPLY), with options 54 server ID, 51 lease time, 1 subnet mask, 3 router, 6 DNS.',
          },
          focus: [{ type: 'node', id: 'DHCP' }, { type: 'field', id: 'dhcp.yiaddr' }, { type: 'field', id: 'dhcp.leaseTime' }, { type: 'field', id: 'dhcp.serverId' }],
          drawer: 'inspector',
        },
        {
          id: 'dhcp.request', title: L('DHCPREQUEST', 'DHCPREQUEST'),
          bind: { eventKind: 'app.send', occurrence: 3 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '客户端广播 REQUEST（Type 3），用选项 50 请求该地址、选项 54 指明所选服务器；广播让其他服务器知道其 Offer 未被选中。',
            en: 'The client broadcasts REQUEST (Type 3) with option 50 requested IP and option 54 selected server; broadcasting tells other servers their offers were not selected.',
          },
          focus: [{ type: 'field', id: 'dhcp.requestedIp' }, { type: 'field', id: 'dhcp.serverId' }],
          drawer: 'inspector',
        },
        {
          id: 'dhcp.ack', title: L('DHCPACK 与地址生效', 'DHCPACK and address activation'),
          bind: { eventKind: 'explain.marker', occurrence: 2 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '服务器返回 ACK（Type 5），客户端确认地址可用，配置接口地址/掩码/网关/DNS，并启动租期计时器（T1 = 租期/2 时续租，T2 = 租期×0.875 时重绑定；RFC 2131 §4.4.5 建议）。',
            en: 'The server returns ACK (Type 5); the client configures address/mask/gateway/DNS and starts lease timers (T1 = lease/2 for renewal, T2 = lease×0.875 for rebinding; recommended in RFC 2131 §4.4.5).',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'dhcp.msgType' }, { type: 'field', id: 'dhcp.router' }],
          drawer: 'tables',
        },
        {
          id: 'dhcp.loss', title: L('链路丢包：首个 DHCPDISCOVER 被丢弃', 'Link loss: first DHCPDISCOVER dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 发出的 DHCPDISCOVER 是 L-AD 上第一个报文，被丢弃（net.drop 原因 loss）；DHCP 服务器收不到 DISCOVER，不会发送 OFFER，后续 REQUEST/ACK 也不存在，PC-A 因此无法获得 10.0.0.50/255.255.255.0 与网关/DNS 配置。',
            en: 'With the deterministic first-packet default (lossMode=first), PC-A\'s DHCPDISCOVER is the first packet on L-AD and is dropped (net.drop reason loss); the DHCP server receives no DISCOVER, sends no OFFER, and no REQUEST/ACK follows, so PC-A never obtains 10.0.0.50/255.255.255.0, gateway or DNS configuration.',
          },
          focus: [{ type: 'link', id: 'L-AD' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
        },
        {
          id: 'dhcp.renew', title: L('T1 续租', 'Renewal at T1'),
          bind: { eventKind: 'proto.timer', occurrence: 2 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: 'T1 到期时客户端向原服务器单播 DHCPREQUEST 续租（ciaddr 已配置，不再需要 Discover/Offer），服务器以 ACK 延长租期。',
            en: 'At T1 the client unicasts DHCPREQUEST to its server to renew (ciaddr set, no Discover/Offer needed); the server extends the lease with ACK.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'dhcp.ciaddr' }],
          drawer: 'inspector',
        },
      ],
      rfcRefs: ['RFC 2131 §2', 'RFC 2131 §3.1', 'RFC 2132 §3.3', 'RFC 2132 §9.6'],
    }),
    defineScenario({
      id: 'dhcp.relay',
      chapter: 'l3.dhcp',
      title: L('DHCP 中继', 'DHCP relay'),
      summary: L('客户端与服务器不在同一广播域时，中继代理把广播转为单播并设置 giaddr。', 'When client and server are in different broadcast domains, a relay converts broadcast to unicast and sets giaddr.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 80, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', mtu: 1500 }] },
          { id: 'R1', kind: 'router', label: 'Relay R1', x: 360, y: 200, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }] } },
          { id: 'DHCP', kind: 'host', label: 'DHCP Server', x: 660, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:dd:00:00:00:01', ip: '10.0.1.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.0.0/24', nextHop: '10.0.1.1', iface: 'eth0', metric: 0, source: 'static' }, { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }] } },
        ],
        links: [
          { id: 'L-CR', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 20 },
          { id: 'L-RS', a: { node: 'R1', iface: 'eth1' }, b: { node: 'DHCP', iface: 'eth0' }, delayMs: 20 },
        ],
      },
      params: [
        { id: 'dhcp.leaseSeconds', label: L('演示租期（秒）', 'Demo lease time (s)'), kind: 'number', min: 2, max: 60, step: 1, default: 4, affects: L('服务器配置的租期（非 RFC 固定默认值）。', 'Server-configured lease time (no RFC fixed default).') },
      ],
      faults: [
        { id: 'fault.rs.down', label: L('断开 R1–DHCP 链路', 'Bring R1–DHCP down'), kind: 'link-down', target: 'L-RS', description: L('观察中继转发失败。', 'Observe relay forwarding failure.') },
      ],
      script: [
        { at: 'start', action: 'dhcp.dora', args: { client: 'PC-A', server: 'DHCP', relay: 'R1', offeredIp: '10.0.0.50', gateway: '10.0.0.1', dns: '10.0.1.2', mask: '255.255.255.0' } },
      ],
      steps: [
        {
          id: 'relay.broadcast', title: L('广播被限制在本地链路', 'Broadcast is confined to the local link'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'DHCPDISCOVER 是 255.255.255.255 广播，不能跨路由器转发；因此需要在客户端所在网段配置 DHCP 中继。',
            en: 'DHCPDISCOVER uses 255.255.255.255 broadcast, which routers do not forward; a DHCP relay is needed on the client subnet.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'node', id: 'R1' }],
          drawer: 'inspector',
        },
        {
          id: 'relay.giaddr', title: L('中继设置 giaddr 并单播转发', 'Relay sets giaddr and unicasts'),
          bind: { eventKind: 'app.recv', occurrence: 1 },
          body: {
            zh: 'R1 收到广播后把入接口地址 10.0.0.1 写入 [[field:dhcp.giaddr]]、hops+1，然后以单播 UDP 67 发给服务器 10.0.1.2；服务器据此从对应地址池分配地址。',
            en: 'R1 receives the broadcast, writes its ingress interface IP 10.0.0.1 into [[field:dhcp.giaddr|giaddr]], increments hops, and unicasts UDP port 67 to server 10.0.1.2; the server uses giaddr to pick the client subnet pool.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'dhcp.giaddr' }, { type: 'link', id: 'L-RS' }],
          drawer: 'inspector',
        },
        {
          id: 'relay.reply', title: L('服务器单播回中继，中继广播给客户端', 'Server replies to relay, relay broadcasts to client'),
          bind: { eventKind: 'app.recv', occurrence: 2 },
          body: {
            zh: '服务器把 OFFER/ACK 发回 giaddr（R1），R1 在客户端网段以广播/单播转交给客户端；最终客户端获得 10.0.0.50/24。',
            en: 'The server sends OFFER/ACK back to giaddr (R1); R1 forwards it on the client subnet, and the client finally receives 10.0.0.50/24.',
          },
          focus: [{ type: 'node', id: 'DHCP' }, { type: 'node', id: 'PC-A' }, { type: 'field', id: 'dhcp.yiaddr' }],
          drawer: 'inspector',
          notes: { zh: '出处：中继行为见 RFC 2131 §4.1（Relay agent）；giaddr 字段见 RFC 2131 §2。', en: 'Sources: relay behavior in RFC 2131 §4.1; giaddr field in RFC 2131 §2.' },
        },
      ],
      rfcRefs: ['RFC 2131 §2', 'RFC 2131 §4.1', 'RFC 2132 §9.6'],
    }),
  ],
};

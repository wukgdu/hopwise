import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

export const chapter: ChapterModule = {
  meta: {
    id: 'l3.arp',
    title: L('ARP', 'ARP'),
    summary: L('IP 到 MAC 的解析、ARP 缓存老化、免费 ARP 与代理 ARP（RFC 826 / 5227 / 1027）', 'IP-to-MAC resolution, cache aging, gratuitous ARP and proxy ARP (RFC 826 / 5227 / 1027)'),
  },
  scenarios: [
    defineScenario({
      id: 'arp.request-reply',
      chapter: 'l3.arp',
      title: L('ARP 请求与应答', 'ARP request and reply'),
      summary: L('两台主机在同一网段，观察 ARP 请求广播、应答单播、缓存写入与老化。', 'Two hosts on one subnet: observe broadcast request, unicast reply, cache insertion and aging.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 140, y: 220, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 560, y: 220, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [{ id: 'L-AB', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 50 }],
      },
      params: [
        { id: 'arp.ageSeconds', label: L('ARP 缓存老化时间（秒）', 'ARP cache aging (s)'), kind: 'number', min: 1, max: 3600, step: 1, default: 300, affects: L('动态 ARP 表项老化阈值；RFC 826 未规定具体时间，属实现/厂商行为。', 'Dynamic ARP entry aging threshold; RFC 826 does not mandate a value (implementation/vendor behavior).') },
        { id: 'arp.retryMs', label: L('请求重试间隔（毫秒）', 'Request retry interval (ms)'), kind: 'number', min: 0, max: 5000, step: 100, default: 0, affects: L('0 表示不自动重试；大于 0 时按间隔重发 ARP 请求。', '0 disables retry; otherwise retransmit ARP requests at this interval.') },
      ],
      faults: [
        { id: 'fault.link.loss', label: L('L-AB 链路丢包（首包必丢）', 'L-AB link loss (first packet dropped)'), kind: 'loss', target: 'L-AB', value: 0.5, lossMode: 'first', description: L('确定性首包丢包：丢弃首个经过 L-AB 的 ARP 请求，其余报文正常转发，便于稳定观察丢包后果。', 'Deterministic first-packet loss: drop the first ARP request on L-AB and pass later packets, giving a stable teaching timeline.') },
        { id: 'fault.arp.age10', label: L('老化时间改为 10 秒', 'Set aging to 10 s'), kind: 'param', target: 'arp.ageSeconds', value: 10, description: L('覆盖 ARP 老化参数。', 'Override ARP aging parameter.') },
      ],
      script: [
        { at: 'start', action: 'arp.request', args: { from: 'PC-A', to: 'PC-B' } },
        { at: 500, action: 'arp.cache-hit', args: { from: 'PC-A', to: 'PC-B' } },
        { at: 301000, action: 'arp.age', args: { node: 'PC-A' } },
      ],
      steps: [
        {
          id: 'arp.req-fields', title: L('构造 ARP 请求', 'Build ARP request'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'PC-A 需要 10.0.0.2 的 MAC。它发出以太网广播（[[field:eth.dst]]=ff:ff:ff:ff:ff:ff）里的 ARP 请求：[[field:arp.htype|HTYPE]]=1、[[field:arp.ptype|PTYPE]]=0x0800、[[field:arp.hlen|HLEN]]=6、[[field:arp.plen|PLEN]]=4、[[field:arp.oper|OPER]]=1，目标硬件地址 [[field:arp.tha]] 填全 0。',
            en: 'PC-A needs 10.0.0.2\'s MAC. It sends an ARP request inside an Ethernet broadcast ([[field:eth.dst]]=ff:ff:ff:ff:ff:ff): [[field:arp.htype|HTYPE]]=1, [[field:arp.ptype|PTYPE]]=0x0800, [[field:arp.hlen|HLEN]]=6, [[field:arp.plen|PLEN]]=4, [[field:arp.oper|OPER]]=1; [[field:arp.tha|THA]] is all zeros.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'arp.oper' }, { type: 'field', id: 'arp.tha' }, { type: 'field', id: 'arp.tpa' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 826 Packet format；固定 28 字节（以太网/IPv4）。', en: 'Source: RFC 826 Packet format; fixed 28 bytes for Ethernet/IPv4.' },
        },
        {
          id: 'arp.req-broadcast', title: L('ARP 请求以广播发送', 'ARP request sent as broadcast'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'ARP 请求的目的 MAC 是广播地址，因此同一广播域内所有主机都会收到；但只有 [[field:arp.tpa|TPA]] 等于本机 IP 的主机会回答。',
            en: 'The request\'s destination MAC is broadcast, so every host in the broadcast domain receives it; only the host whose IP equals [[field:arp.tpa|TPA]] replies.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'field', id: 'eth.dst' }, { type: 'field', id: 'arp.tpa' }],
          drawer: 'inspector',
        },
        {
          id: 'arp.learn', title: L('接收方先学习发送方', 'Receiver learns sender first'),
          bind: { eventKind: 'table.insert', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '收到 ARP 后，主机先把 [[field:arp.spa]] → [[field:arp.sha]] 写入 [[term:arp.cache|ARP 缓存]]（“合并”步骤先于查看操作码），然后检查 OPER=1 且 TPA 是自己，于是准备应答。',
            en: 'On receiving ARP, the host first merges [[field:arp.spa|SPA]] → [[field:arp.sha|SHA]] into its [[term:arp.cache|ARP cache]] (merging precedes opcode handling), then sees OPER=1 and TPA is local, so it replies.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'row', table: 'arp', id: 'arp:PC-B:10.0.0.1' }],
          drawer: 'tables',
        },
        {
          id: 'arp.reply', title: L('单播 ARP 应答', 'Unicast ARP reply'),
          bind: { eventKind: 'app.recv', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: 'PC-B 发送应答：[[field:arp.oper]]=2，[[field:arp.sha]]=PC-B 的 MAC，[[field:arp.spa]]=10.0.0.2，目标为 PC-A 的 MAC/IP。应答以单播以太网帧发回。',
            en: 'PC-B replies with [[field:arp.oper|OPER]]=2, [[field:arp.sha|SHA]]=PC-B\'s MAC, [[field:arp.spa|SPA]]=10.0.0.2, targeting PC-A\'s MAC/IP. The reply is a unicast Ethernet frame.',
          },
          focus: [{ type: 'node', id: 'PC-B' }, { type: 'field', id: 'arp.oper' }, { type: 'field', id: 'arp.sha' }],
          drawer: 'inspector',
        },
        {
          id: 'arp.cache-hit', title: L('ARP 缓存命中', 'ARP cache hit'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '再次访问同一目标时，PC-A 的 [[term:arp.cache|ARP 缓存]] 直接命中 10.0.0.2 → 00:bb:00:00:00:02，不必再发广播请求。',
            en: 'On the next lookup, PC-A\'s [[term:arp.cache|ARP cache]] hits 10.0.0.2 → 00:bb:00:00:00:02 directly; no new broadcast is needed.',
          },
          focus: [{ type: 'row', table: 'arp', id: 'arp:PC-A:10.0.0.2' }, { type: 'node', id: 'PC-A' }],
          drawer: 'tables',
        },
        {
          id: 'arp.loss', title: L('链路丢包：首个 ARP 请求被丢弃', 'Link loss: first ARP request dropped'),
          bind: { eventKind: 'net.drop', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: true },
          body: {
            zh: '默认确定性首包丢包（lossMode=first）：PC-A 发出的首个 ARP 请求是 L-AB 上第一个报文，被丢弃（net.drop 原因 loss）；PC-B 收不到请求，既不学习发送方也不回 ARP 应答，PC-A 的 ARP 缓存不会写入 10.0.0.2 表项。',
            en: 'With the deterministic first-packet default (lossMode=first), the first ARP request sent by PC-A is the first packet on L-AB and is dropped (net.drop reason loss); PC-B receives no request, learns nothing and sends no reply, and PC-A never installs the 10.0.0.2 cache entry.',
          },
          focus: [{ type: 'link', id: 'L-AB' }, { type: 'node', id: 'PC-A' }],
          drawer: 'inspector',
        },
        {
          id: 'arp.age', title: L('ARP 缓存老化', 'ARP cache aging'),
          bind: { eventKind: 'table.age', occurrence: 1 },
          when: { fault: 'fault.link.loss', active: false },
          body: {
            zh: '超过老化阈值（本场景默认 300 秒，可调）后动态表项被删除，后续通信会重新触发 ARP 请求。RFC 826 没有规定老化定时器值。',
            en: 'After the aging threshold (300 s default here, adjustable) the dynamic entry is removed and later traffic triggers ARP again. RFC 826 specifies no aging timer value.',
          },
          focus: [{ type: 'row', table: 'arp', id: 'arp:PC-A:10.0.0.2' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 826'],
    }),
    defineScenario({
      id: 'arp.gateway',
      chapter: 'l3.arp',
      title: L('跨网段解析网关 MAC', 'Resolve gateway MAC across subnets'),
      summary: L('PC-A 访问其他网段时，ARP 请求的目标是默认网关 10.0.0.1，而不是远端主机。', 'When PC-A reaches another subnet, ARP targets the default gateway 10.0.0.1, not the remote host.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.2', mask: '255.255.255.0', mtu: 1500 }], init: { arp: [], routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.0.1', iface: 'eth0', metric: 0, source: 'static' }] } },
          { id: 'R1', kind: 'router', label: 'R1', x: 400, y: 200, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.255.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500 }], init: { arp: [], routes: [{ prefix: '10.0.0.0/24', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }] } },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 720, y: 200, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.1.2', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '0.0.0.0/0', nextHop: '10.0.1.1', iface: 'eth0', metric: 0, source: 'static' }] } },
        ],
        links: [
          { id: 'L-A', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 30 },
          { id: 'L-B', a: { node: 'R1', iface: 'eth1' }, b: { node: 'PC-B', iface: 'eth0' }, delayMs: 30 },
        ],
      },
      params: [
        { id: 'arp.ageSeconds', label: L('ARP 缓存老化时间（秒）', 'ARP cache aging (s)'), kind: 'number', min: 1, max: 3600, step: 1, default: 300, affects: L('ARP 缓存老化阈值。', 'ARP cache aging threshold.') },
      ],
      faults: [
        { id: 'fault.gateway.down', label: L('断开 R1–PC-B 链路', 'Bring R1–PC-B link down'), kind: 'link-down', target: 'L-B', description: L('模拟远端网段不可达。', 'Simulate remote subnet unreachable.') },
      ],
      script: [
        { at: 'start', action: 'arp.request', args: { from: 'PC-A', to: 'PC-B' } },
        { at: 400, action: 'arp.cache-hit', args: { from: 'PC-A', to: 'PC-B' } },
        { at: 600, action: 'ping', args: { from: 'PC-A', to: 'PC-B', count: 1 } },
      ],
      steps: [
        {
          id: 'arp.gw-route', title: L('路由决定下一跳是网关', 'Routing chooses the gateway'),
          bind: { eventKind: 'table.insert', occurrence: 1 },
          body: {
            zh: '目的 10.0.1.2 不在 PC-A 的 10.0.0.0/24 子网内，查路由表命中默认路由 0.0.0.0/0，下一跳 10.0.0.1。因此 ARP 要解析的是网关的 MAC，而不是 10.0.1.2。',
            en: 'Destination 10.0.1.2 is outside PC-A\'s 10.0.0.0/24 subnet; the default route 0.0.0.0/0 selects next hop 10.0.0.1. So ARP must resolve the gateway MAC, not 10.0.1.2.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'row', table: 'route', id: 'route:PC-A:0.0.0.0/0' }],
          drawer: 'tables',
        },
        {
          id: 'arp.gw-request', title: L('询问网关 MAC', 'Ask for gateway MAC'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: 'ARP 请求里的 [[field:arp.tpa|TPA]] 是 10.0.0.1（网关），不是目的主机 10.0.1.2。帧的目的 IP 仍然是 10.0.1.2，只有目的 MAC 是网关 MAC。',
            en: 'The ARP request\'s [[field:arp.tpa|TPA]] is 10.0.0.1 (the gateway), not the final destination 10.0.1.2. The IP packet still targets 10.0.1.2; only its Ethernet destination is the gateway MAC.',
          },
          focus: [{ type: 'link', id: 'L-A' }, { type: 'node', id: 'R1' }, { type: 'field', id: 'arp.tpa' }],
          drawer: 'inspector',
        },
        {
          id: 'arp.gw-cache', title: L('缓存网关映射', 'Cache gateway mapping'),
          bind: { eventKind: 'table.insert', occurrence: 6 },
          body: {
            zh: 'PC-A 缓存 10.0.0.1 → 00:11:00:00:00:01。R1 收到 ARP 请求后发现 TPA 是自己的接口地址，于是回应自己的 MAC。',
            en: 'PC-A caches 10.0.0.1 → 00:11:00:00:00:01. R1 sees TPA is its own interface address and replies with its MAC.',
          },
          focus: [{ type: 'row', table: 'arp', id: 'arp:PC-A:10.0.0.1' }, { type: 'node', id: 'R1' }],
          drawer: 'tables',
        },
        {
          id: 'arp.gw-ping', title: L('逐跳转发开始', 'Hop-by-hop forwarding begins'),
          bind: { eventKind: 'proto.decision', occurrence: 4 },
          body: {
            zh: '拿到网关 MAC 后，PC-A 把 ICMP Echo 请求发给 R1；R1 再为下一跳 10.0.1.2 做 ARP 查找并转发。',
            en: 'With the gateway MAC, PC-A sends the ICMP Echo Request to R1; R1 then ARPs for 10.0.1.2 and forwards.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'link', id: 'L-B' }],
          drawer: 'tables',
        },
      ],
      rfcRefs: ['RFC 826', 'RFC 791'],
    }),
    defineScenario({
      id: 'arp.gratuitous-proxy',
      chapter: 'l3.arp',
      title: L('免费 ARP 与代理 ARP', 'Gratuitous ARP and proxy ARP'),
      summary: L('主机广播免费 ARP 宣告地址；路由器可代替远端网段应答代理 ARP。', 'A host broadcasts a gratuitous ARP; a router can answer proxy ARP for remote subnets.'),
      difficulty: 'standard',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 180, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:aa:00:00:00:01', ip: '10.0.0.2', mask: '255.255.0.0', mtu: 1500 }] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 100, y: 360, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:bb:00:00:00:02', ip: '10.0.0.3', mask: '255.255.0.0', mtu: 1500 }] },
          { id: 'R1', kind: 'router', label: 'R1', x: 420, y: 260, routerId: '1.1.1.1', ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:11:00:00:00:01', ip: '10.0.0.1', mask: '255.255.0.0', mtu: 1500 }, { id: 'eth1', name: 'eth1', mac: '00:11:00:00:00:02', ip: '10.0.1.1', mask: '255.255.255.0', mtu: 1500 }], init: { routes: [{ prefix: '10.0.0.0/16', nextHop: 'connected', iface: 'eth0', metric: 0, source: 'connected' }, { prefix: '10.0.1.0/24', nextHop: 'connected', iface: 'eth1', metric: 0, source: 'connected' }] } },
          { id: 'Remote', kind: 'host', label: 'Remote', x: 720, y: 260, ifaces: [{ id: 'eth0', name: 'eth0', mac: '00:cc:00:00:00:03', ip: '10.0.1.2', mask: '255.255.255.0', mtu: 1500 }] },
        ],
        links: [
          { id: 'L-A', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 30 },
          { id: 'L-B', a: { node: 'PC-B', iface: 'eth0' }, b: { node: 'R1', iface: 'eth0' }, delayMs: 30 },
          { id: 'L-R', a: { node: 'R1', iface: 'eth1' }, b: { node: 'Remote', iface: 'eth0' }, delayMs: 30 },
        ],
      },
      params: [
        { id: 'arp.proxy', label: L('启用代理 ARP', 'Enable proxy ARP'), kind: 'boolean', default: true, affects: L('路由器为可路由的远端目标用自己的 MAC 应答 ARP 请求（RFC 1027）。', 'Router answers ARP for routable remote targets with its own MAC (RFC 1027).') },
      ],
      faults: [
        { id: 'fault.proxy.off', label: L('关闭代理 ARP', 'Disable proxy ARP'), kind: 'param', target: 'arp.proxy', value: false, description: L('观察无代理 ARP 时 ARP 请求无人应答。', 'Observe no reply without proxy ARP.') },
      ],
      script: [
        { at: 'start', action: 'arp.gratuitous', args: { from: 'PC-A' } },
        { at: 300, action: 'arp.request', args: { from: 'PC-A', targetIp: '10.0.1.2' } },
      ],
      steps: [
        {
          id: 'arp.grat', title: L('免费 ARP 宣告', 'Gratuitous ARP announcement'),
          bind: { eventKind: 'app.send', occurrence: 1 },
          body: {
            zh: '[[term:arp.gratuitous|免费 ARP]] 由主机主动广播自己的 IP-MAC 映射：[[field:arp.spa]] 与 [[field:arp.tpa]] 相同，[[field:arp.tha]] 填自己的 MAC。常见用途是地址冲突检测和更新邻居缓存；RFC 5227 将这种请求形式称为 ARP Announcement。',
            en: 'In [[term:arp.gratuitous|gratuitous ARP]], a host broadcasts its own IP-MAC mapping: [[field:arp.spa|SPA]] equals [[field:arp.tpa|TPA]] and [[field:arp.tha|THA]] is its own MAC. Typical uses are duplicate-address detection and cache refresh; RFC 5227 calls this request form an ARP Announcement.',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'field', id: 'arp.spa' }, { type: 'field', id: 'arp.tha' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 5227 §2.3（ARP Announcement）；RFC 826 定义基本 ARP 格式。', en: 'Sources: RFC 5227 §2.3 (ARP Announcement); RFC 826 defines the base format.' },
        },
        {
          id: 'arp.proxy', title: L('代理 ARP 应答', 'Proxy ARP reply'),
          bind: { eventKind: 'proto.decision', occurrence: 1 },
          body: {
            zh: 'PC-A 的掩码是 /16，认为 10.0.1.2 在同一链路，于是直接 ARP 询问 10.0.1.2。R1 发现目标不在本接口但路由表可达：当前代理 ARP=[[param:arp.proxy]]，启用时用自己的 MAC 代替目标应答；关闭时代理 ARP 不启用，R1 丢弃请求且不回答，PC-A 无法获得该 MAC。',
            en: 'PC-A has a /16 mask and treats 10.0.1.2 as on-link, so it ARPs directly for 10.0.1.2. R1 sees the target is not local but is routable: proxy ARP is currently [[param:arp.proxy]]; when enabled it replies with its own MAC on behalf of the target, and when disabled R1 drops the request without replying, so PC-A gets no MAC.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'field', id: 'arp.spa' }, { type: 'link', id: 'L-A' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 1027。', en: 'Source: RFC 1027.' },
        },
      ],
      rfcRefs: ['RFC 826', 'RFC 5227', 'RFC 1027'],
    }),
  ],
};

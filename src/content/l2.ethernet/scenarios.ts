import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const iface = (id: string, name: string, mac: string, ip: string, extra: any = {}) => ({ id, name, mac, ip, mask: '255.255.255.0', ...extra });

export const chapter: ChapterModule = {
  meta: {
    id: 'l2.ethernet',
    title: L('以太网与交换机转发', 'Ethernet & Switch Forwarding'),
    summary: L('以太网帧结构、交换机 MAC 学习、未知单播泛洪与 MAC 老化', 'Ethernet II frames, MAC learning, unknown-unicast flooding and MAC aging'),
  },
  scenarios: [
    defineScenario({
      id: 'ethernet.mac-flood',
      chapter: 'l2.ethernet',
      title: L('MAC 学习、泛洪与老化', 'MAC learning, flooding and aging'),
      summary: L('观察交换机从入端口学习源 MAC、未知单播泛洪以及表项老化。', 'Observe source-MAC learning on ingress, unknown-unicast flooding and table aging.'),
      difficulty: 'basic',
      topology: {
        nodes: [
          { id: 'PC-A', kind: 'host', label: 'PC-A', x: 100, y: 120, ifaces: [iface('eth0', 'eth0', '00:aa:00:00:00:01', '10.0.0.1')] },
          { id: 'PC-B', kind: 'host', label: 'PC-B', x: 100, y: 340, ifaces: [iface('eth0', 'eth0', '00:bb:00:00:00:02', '10.0.0.2')] },
          { id: 'PC-C', kind: 'host', label: 'PC-C', x: 100, y: 520, ifaces: [iface('eth0', 'eth0', '00:cc:00:00:00:03', '10.0.0.3')] },
          {
            id: 'S1', kind: 'switch', label: 'S1', x: 430, y: 300,
            ifaces: [
              { id: 'p1', name: 'p1', mtu: 1500, vlan: { mode: 'access', access: 1 } },
              { id: 'p2', name: 'p2', mtu: 1500, vlan: { mode: 'access', access: 1 } },
              { id: 'p3', name: 'p3', mtu: 1500, vlan: { mode: 'access', access: 1 } },
            ],
          },
        ],
        links: [
          { id: 'L-A', a: { node: 'PC-A', iface: 'eth0' }, b: { node: 'S1', iface: 'p1' }, delayMs: 10 },
          { id: 'L-B', a: { node: 'PC-B', iface: 'eth0' }, b: { node: 'S1', iface: 'p2' }, delayMs: 10 },
          { id: 'L-C', a: { node: 'PC-C', iface: 'eth0' }, b: { node: 'S1', iface: 'p3' }, delayMs: 10 },
        ],
      },
      params: [
        { id: 'mac.ageSeconds', label: L('MAC 老化时间（秒）', 'MAC aging time (s)'), kind: 'number', min: 1, max: 3600, step: 1, default: 300, affects: L('控制动态 MAC 表项的老化阈值；300s 为常见厂商默认值，非 IEEE 标准强制数值。', 'Controls dynamic MAC aging threshold; 300 s is a common vendor default, not mandated by IEEE 802.3.') },
      ],
      faults: [
        { id: 'fault.link-b.down', label: L('断开 S1–PC-B 链路', 'Bring S1–PC-B link down'), kind: 'link-down', target: 'L-B', description: L('模拟链路故障，观察泛洪范围与通信中断。', 'Simulate a link failure and observe flooding scope and connectivity loss.') },
        { id: 'fault.mac.age10', label: L('缩短老化时间为 10 秒', 'Reduce aging to 10 s'), kind: 'param', target: 'mac.ageSeconds', value: 10, description: L('通过故障注入覆盖 MAC 老化参数。', 'Override MAC aging parameter via fault injection.') },
      ],
      script: [
        { at: 'start', action: 'ethernet.unknown-unicast', args: { from: 'PC-A', to: 'PC-B' } },
        { at: 100, action: 'ethernet.known-unicast', args: { from: 'PC-B', to: 'PC-A' } },
        { at: 200, action: 'ethernet.broadcast', args: { from: 'PC-C' } },
        { at: 301000, action: 'ethernet.age', args: {} },
      ],
      steps: [
        {
          id: 'eth.frame', title: L('以太网 II 帧入交换机', 'Ethernet II frame enters switch'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'PC-A 发送帧到 PC-B 的 MAC。帧首部是 [[field:eth.dst|目的 MAC]]、[[field:eth.src|源 MAC]]、[[field:eth.type|EtherType]]（0x0800 表示 IPv4），帧尾是 [[field:eth.fcs|FCS]]（4 字节 CRC-32）。示例帧的 UDP 载荷是 4 字节演示数据 DEMO（十六进制 44 45 4D 4F），不是协议首部字段；UDP 校验和为 0 表示未计算校验和（IPv4 允许）。',
            en: 'PC-A sends a frame to PC-B\'s MAC. The header contains [[field:eth.dst|destination MAC]], [[field:eth.src|source MAC]], [[field:eth.type|EtherType]] (0x0800 = IPv4), and the trailer holds [[field:eth.fcs|FCS]] (4-byte CRC-32). The demo UDP payload is the 4-byte text DEMO (hex 44 45 4D 4F), not a protocol-header field; UDP checksum 0 means no checksum was computed (allowed in IPv4).',
          },
          focus: [{ type: 'node', id: 'PC-A' }, { type: 'link', id: 'L-A' }, { type: 'field', id: 'eth.dst' }, { type: 'field', id: 'eth.src' }],
          drawer: 'inspector',
          notes: {
            zh: 'DIX Ethernet II 帧头 14 字节（6+6+2），FCS 4 字节位于载荷之后；出处 IEEE 802.3。十六进制转储中 44 45 4D 4F 对应演示载荷文本 DEMO，末尾 4 字节为 FCS（本帧为 4 字节 CRC-32）。',
            en: 'DIX Ethernet II header is 14 bytes (6+6+2); FCS is a 4-byte trailer after payload. Source: IEEE 802.3. In the hex dump 44 45 4D 4F spells the demo payload DEMO, and the final 4 bytes are the FCS (CRC-32 for this frame).',
          },
        },
        {
          id: 'eth.unknown-flood', title: L('未知单播泛洪', 'Unknown unicast flooding'),
          bind: { eventKind: 'net.flood', occurrence: 1 },
          body: {
            zh: '交换机从端口 p1 收到帧后，执行 [[term:ethernet.mac-learning|MAC 地址学习]]：把 00:aa:00:00:00:01 记到 p1。目的 MAC 00:bb:00:00:00:02 不在 MAC 表中，所以这是未知单播，向同一 VLAN 的其他所有端口泛洪。',
            en: 'On ingress port p1 the switch performs [[term:ethernet.mac-learning|MAC address learning]], recording 00:aa:00:00:00:01 on p1. The destination MAC 00:bb:00:00:00:02 is absent, so it is unknown unicast and is flooded to all other ports in the same VLAN.',
          },
          focus: [{ type: 'node', id: 'S1' }, { type: 'link', id: 'L-B' }, { type: 'row', table: 'mac', id: 'mac:S1:00:aa:00:00:00:01:1' }],
          drawer: 'tables',
        },
        {
          id: 'eth.learn-dst', title: L('学习 PC-B 的源 MAC', 'Learn PC-B source MAC'),
          bind: { eventKind: 'table.insert', occurrence: 2 },
          when: { fault: 'fault.link-b.down', active: false },
          body: {
            zh: 'PC-B 发出回程帧时，交换机从 p2 学习到 00:bb:00:00:00:02。现在 MAC 表中有两个动态表项，均来自数据帧源地址学习。',
            en: 'When PC-B sends a return frame, the switch learns 00:bb:00:00:00:02 on p2. The MAC table now has two dynamic entries, both learned from frame source addresses.',
          },
          focus: [{ type: 'row', table: 'mac', id: 'mac:S1:00:bb:00:00:00:02:1' }, { type: 'node', id: 'PC-B' }],
          drawer: 'tables',
        },
        {
          id: 'eth.known-unicast', title: L('命中 MAC 表：单播转发', 'MAC table hit: unicast forwarding'),
          bind: { eventKind: 'net.tx', occurrence: 5 },
          when: { fault: 'fault.link-b.down', active: false },
          body: {
            zh: 'PC-B 发给 PC-A 的帧目的 MAC 已在表中且对应端口 p1。交换机只从 p1 转发，不再向 p3 泛洪，这就是查表命中后的单播转发。',
            en: 'PC-B\'s frame targets PC-A\'s MAC, which is present on p1. The switch forwards only out p1, not flooding to p3 — unicast forwarding after a table hit.',
          },
          focus: [{ type: 'node', id: 'S1' }, { type: 'link', id: 'L-A' }, { type: 'row', table: 'mac', id: 'mac:S1:00:aa:00:00:00:01:1' }],
          drawer: 'tables',
        },
        {
          id: 'eth.broadcast', title: L('广播帧泛洪', 'Broadcast flooding'),
          bind: { eventKind: 'net.flood', occurrence: 2 },
          body: {
            zh: '目的 MAC 为 ff:ff:ff:ff:ff:ff 的广播帧必须向 VLAN 内除入端口外的所有端口复制发送；[[field:eth.dst]] 最高字节最低位为组播/广播位。',
            en: 'A frame addressed to ff:ff:ff:ff:ff:ff must be copied to all ports in the VLAN except the ingress port; the least significant bit of the first octet of [[field:eth.dst]] identifies group/broadcast addresses.',
          },
          focus: [{ type: 'field', id: 'eth.dst' }, { type: 'node', id: 'PC-C' }],
          drawer: 'inspector',
        },
        {
          id: 'eth.age', title: L('MAC 表项老化', 'MAC entry aging'),
          bind: { eventKind: 'table.age', occurrence: 1 },
          body: {
            zh: '动态表项超过 [[term:ethernet.mac-learning|老化时间]]（本场景默认 300 秒，可在实验参数中调整）后被删除。注意 300 秒是厂商常见默认值，IEEE 802.3 未规定统一老化时间。',
            en: 'Dynamic entries are removed after the [[term:ethernet.mac-learning|aging time]] (default 300 s here, adjustable in experiment parameters). Note 300 s is a common vendor default; IEEE 802.3 does not mandate one universal aging time.',
          },
          focus: [{ type: 'row', table: 'mac', id: 'mac:S1:00:aa:00:00:00:01:1' }, { type: 'node', id: 'S1' }],
          drawer: 'tables',
          notes: {
            zh: '来源：IEEE 802.3（帧格式与转发）；老化时间属实现/厂商行为。',
            en: 'Sources: IEEE 802.3 (frame format and forwarding); aging time is implementation/vendor behavior.',
          },
        },
      ],
      rfcRefs: ['IEEE 802.3'],
    }),
  ],
};

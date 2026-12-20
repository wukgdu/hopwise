import type { ChapterModule } from '../schema.ts';
import { L, defineScenario } from '../schema.ts';

const rif = (id: string, name: string, ip: string, mask: string, mac: string) => ({ id, name, ip, mask, mac, mtu: 1500 });

export const chapter: ChapterModule = {
  meta: {
    id: 'rt.isis',
    title: L('IS-IS', 'IS-IS'),
    summary: L('ISO 10589 / RFC 1142 PDU 通用首部、P2P IIH、L1 LSP 泛洪、TLV 与 SPF；IP 集成见 RFC 1195', 'ISO 10589 / RFC 1142 PDU common header, P2P IIH, L1 LSP flooding, TLVs and SPF; IP integration in RFC 1195'),
  },
  scenarios: [
    defineScenario({
      id: 'isis.l1-convergence',
      chapter: 'rt.isis',
      title: L('IS-IS Level 1 邻接、LSP 泛洪与 SPF', 'IS-IS Level 1 adjacency, LSP flooding and SPF'),
      summary: L('三台 Level 1 路由器通过 P2P IIH 建立邻接，各自产生 L1 LSP（Type 18）并泛洪，接收方写入 LSDB 后运行 SPF 安装远端前缀路由。', 'Three Level 1 routers form adjacencies with P2P IIH, originate and flood L1 LSPs (Type 18), install them into LSDB and run SPF to install remote prefix routes.'),
      difficulty: 'deep',
      topology: {
        nodes: [
          { id: 'R1', kind: 'router', label: 'R1', x: 160, y: 220, routerId: '1.1.1.1', ifaces: [rif('eth0', 'eth0', '10.0.0.1', '255.255.255.0', '00:00:00:00:00:11'), rif('eth1', 'eth1', '172.16.1.1', '255.255.255.0', '00:00:00:00:00:12')] },
          { id: 'R2', kind: 'router', label: 'R2', x: 420, y: 220, routerId: '2.2.2.2', ifaces: [rif('eth0', 'eth0', '10.0.0.2', '255.255.255.0', '00:00:00:00:00:22'), rif('eth1', 'eth1', '10.0.1.1', '255.255.255.0', '00:00:00:00:00:23')] },
          { id: 'R3', kind: 'router', label: 'R3', x: 680, y: 220, routerId: '3.3.3.3', ifaces: [rif('eth0', 'eth0', '10.0.1.2', '255.255.255.0', '00:00:00:00:00:33'), rif('eth1', 'eth1', '172.16.3.1', '255.255.255.0', '00:00:00:00:00:34')] },
          { id: 'H1', kind: 'host', label: 'H1', x: 160, y: 400, ifaces: [rif('eth0', 'eth0', '172.16.1.10', '255.255.255.0', '00:aa:00:00:00:01')] },
          { id: 'H3', kind: 'host', label: 'H3', x: 680, y: 400, ifaces: [rif('eth0', 'eth0', '172.16.3.10', '255.255.255.0', '00:bb:00:00:00:03')] },
        ],
        links: [
          { id: 'L12', a: { node: 'R1', iface: 'eth0' }, b: { node: 'R2', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L23', a: { node: 'R2', iface: 'eth1' }, b: { node: 'R3', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L-H1', a: { node: 'R1', iface: 'eth1' }, b: { node: 'H1', iface: 'eth0' }, delayMs: 20, cost: 10 },
          { id: 'L-H3', a: { node: 'R3', iface: 'eth1' }, b: { node: 'H3', iface: 'eth0' }, delayMs: 20, cost: 10 },
        ],
      },
      params: [
        { id: 'isis.defaultCost', label: L('链路度量示例值', 'Sample link metric'), kind: 'number', min: 1, max: 63, step: 1, default: 10, affects: L('窄度量最大链路值 63（RFC 1142 MaxLinkMetric），本演示用 10 作为示例值。', 'Narrow metric maximum link value is 63 (RFC 1142 MaxLinkMetric); this demo uses 10 as a sample value.') },
      ],
      faults: [
        { id: 'fault.l12.down', label: L('断开 R1–R2', 'Bring R1–R2 down'), kind: 'link-down', target: 'L12', description: L('IS-IS 邻接与 LSP 泛洪中断。', 'IS-IS adjacency and LSP flooding break.') },
        { id: 'fault.l23.cost', label: L('R2–R3 度量改为 63', 'Set R2–R3 metric to 63'), kind: 'cost', target: 'L23', value: 63, description: L('演示 MaxLinkMetric 上限值。', 'Demonstrate MaxLinkMetric upper bound.') },
      ],
      script: [{ at: 'start', action: 'isis.l1-converge', args: {} }],
      steps: [
        {
          id: 'isis.header', title: L('IS-IS PDU 公共首部 8 字节与 PDU 类型', '8-byte IS-IS PDU common header and PDU types'),
          bind: { eventKind: 'net.tx', occurrence: 1 },
          body: {
            zh: 'IS-IS 的 [[term:isis.pdu|PDU]] 公共首部（8 字节）：[[field:isis.discriminator]]=0x83、[[field:isis.lengthIndicator]]（固定首部长度）、[[field:isis.versionProtocolExt]]=1、[[field:isis.idLength]]（6 字节 System ID 时为 6；0 也表示 6）、[[field:isis.pduType]]（低 5 位：15 L1 LAN IIH、16 L2 LAN IIH、17 P2P IIH、18 L1 LSP、20 L2 LSP、24 L1 CSNP、25 L2 CSNP、26 L1 PSNP、27 L2 PSNP）、[[field:isis.version]]=1、ECO/User ECO。',
            en: 'The 8-byte IS-IS [[term:isis.pdu|PDU]] common header: [[field:isis.discriminator|Discriminator]]=0x83, [[field:isis.lengthIndicator|Length Indicator]] (fixed header length), [[field:isis.versionProtocolExt|Version/Protocol ID Extension]]=1, [[field:isis.idLength|ID Length]] (6 for 6-octet System ID; 0 also means 6), [[field:isis.pduType|PDU Type]] (low 5 bits: 15 L1 LAN IIH, 16 L2 LAN IIH, 17 P2P IIH, 18 L1 LSP, 20 L2 LSP, 24 L1 CSNP, 25 L2 CSNP, 26 L1 PSNP, 27 L2 PSNP), [[field:isis.version|Version]]=1, ECO/User ECO.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'link', id: 'L12' }, { type: 'layer', proto: 'isis' }, { type: 'field', id: 'isis.discriminator' }, { type: 'field', id: 'isis.pduType' }, { type: 'field', id: 'isis.idLength' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 1142 §9.4（PDU Types）、§9.5–§9.13（PDU Type 15/16/17/18/20/24/25/26/27 与公共首部字段）；ISO 8473 鉴别符 0x83 见 RFC 1142 常量表。演示中 IS-IS 帧使用 EtherType 0 占位，真实 IS-IS 封装在 IEEE 802.3 LLC（ISO-SAP 0xFE，RFC 1142 常量表）中。', en: 'Sources: RFC 1142 §9.4 (PDU Types), §9.5–§9.13 (PDU types 15/16/17/18/20/24/25/26/27 and common header fields); discriminator 0x83 in the RFC 1142 constants table. In this demo IS-IS frames use EtherType 0 as a placeholder; real IS-IS is carried over IEEE 802.3 LLC (ISO-SAP 0xFE, RFC 1142 constants table).' },
        },
        {
          id: 'isis.iih', title: L('P2P IIH（Type 17）与邻接建立', 'P2P IIH (Type 17) and adjacency'),
          bind: { eventKind: 'app.recv', occurrence: 1 },
          body: {
            zh: '点对点链路上发送 P2P IIH（[[field:isis.pduType]]=17），固定首部 20 字节：[[field:isis.p2p.circuitType]]（低 2 位：1 L1-only、2 L2-only、3 L1+L2）、[[field:isis.p2p.sourceId]] 6 字节 System ID、[[field:isis.p2p.holdingTime]]、[[field:isis.p2p.localCircuitId]] 与 [[field:isis.p2p.pduLength]]。双方互相收到 IIH 后建立邻接并写入邻居表；LAN 上使用 Type 15/16 及 AllL1ISs/AllL2ISs 组播 MAC。',
            en: 'On point-to-point links a P2P IIH ([[field:isis.pduType|PDU Type]]=17) has a 20-byte fixed header: [[field:isis.p2p.circuitType|Reserved/Circuit Type]] (low 2 bits: 1 L1-only, 2 L2-only, 3 L1+L2), [[field:isis.p2p.sourceId|Source ID]] (6-octet System ID), [[field:isis.p2p.holdingTime|Holding Time]], [[field:isis.p2p.localCircuitId|Local Circuit ID]] and [[field:isis.p2p.pduLength|PDU Length]]. Receiving IIH from each other brings adjacency up and inserts neighbor table entries; on LANs PDU types 15/16 use AllL1ISs/AllL2ISs multicast MACs.',
          },
          focus: [{ type: 'node', id: 'R1' }, { type: 'node', id: 'R2' }, { type: 'field', id: 'isis.p2p.circuitType' }, { type: 'field', id: 'isis.p2p.sourceId' }, { type: 'field', id: 'isis.p2p.holdingTime' }, { type: 'field', id: 'isis.p2p.localCircuitId' }, { type: 'field', id: 'isis.p2p.pduLength' }],
          drawer: 'inspector',
          notes: { zh: '出处：RFC 1142 §9.7（Point-to-Point IS to IS Hello PDU）；邻接与组播地址 AllL1ISs=01-80-C2-00-00-14、AllL2ISs=01-80-C2-00-00-15 见 RFC 1142 常量表；示例 holdingTime=30s 为演示值。', en: 'Sources: RFC 1142 §9.7 (Point-to-Point IS to IS Hello PDU); adjacency and multicast MACs AllL1ISs=01-80-C2-00-00-14 / AllL2ISs=01-80-C2-00-00-15 in RFC 1142 constants table; holdingTime=30 s is a demo value.' },
        },
        {
          id: 'isis.adj', title: L('Level 1 邻接与 L1 LSP 泛洪', 'Level 1 adjacency and L1 LSP flooding'),
          bind: { eventKind: 'proto.decision', occurrence: 2 },
          body: {
            zh: 'R1 与 R2 建立 L1 邻接（邻居表记录 System ID、接口与状态 Up）。每台路由器产生 L1 LSP（[[term:isis.lsp|Type 18]]，固定首部 27 字节）并泛洪给邻接邻居：LSP ID = Source ID(6)+Pseudonode ID(1)+LSP Number(1)，Remaining Lifetime 最大 1200 秒（MaxAge），序列号用于判断新旧；接收方将 LSP 写入 LSDB。',
            en: 'R1 and R2 bring up an L1 adjacency (neighbor table stores System ID, interface and Up state). Each router originates an L1 LSP ([[term:isis.lsp|Type 18]], 27-byte fixed header) and floods it to adjacent peers: LSP ID = Source ID(6) + Pseudonode ID(1) + LSP Number(1), Remaining Lifetime capped by MaxAge 1200 s, and sequence numbers determine freshness; receivers install the LSP into LSDB.',
          },
          focus: [{ type: 'row', table: 'isis.neighbor', id: 'isis.neighbor:R1:000000000022' }, { type: 'row', table: 'isis.neighbor', id: 'isis.neighbor:R2:000000000011' }, { type: 'row', table: 'isis.lsdb', id: 'isis.lsdb:R2:00:00:00:00:00:11:00:00' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 1142 §9.7（IIH）、§9.8（Level 1 LSP，PDU Type 18、27 字节固定首部、LSP ID、Remaining Lifetime、Sequence Number、Checksum 与标志位）、§7.3.11（LSP 校验和从 Remaining Lifetime 之后的 LSP ID 开始计算，MaxAge=1200 秒、ZeroAgeLifetime=60 秒见常量表）。', en: 'Sources: RFC 1142 §9.7 (IIH), §9.8 (Level 1 LSP: PDU Type 18, 27-byte fixed header, LSP ID, Remaining Lifetime, Sequence Number, Checksum and flags), §7.3.11 (LSP checksum covers fields after Remaining Lifetime starting at LSP ID; MaxAge=1200 s and ZeroAgeLifetime=60 s from the constants table).' },
        },
        {
          id: 'isis.spf', title: L('TLV、SPF 与路由安装', 'TLVs, SPF and route installation'),
          bind: { eventKind: 'proto.decision', occurrence: 3 },
          body: {
            zh: 'IS-IS 用 1 字节 Code + 1 字节 Length + Value 的 TLV 携带信息（RFC 1195 §5.3）：128 IP Internal Reachability、129 Protocols Supported、130 IP External Reachability、131 Inter-Domain Routing Protocol Information、132 IP Interface Address、133 Authentication Information。Level 1 路由器基于 LSDB 运行 [[term:ospf.spf|最短路径优先]]（Dijkstra）计算到各前缀的路径并安装路由：R1 经 R2 学到 172.16.3.0/24（metric 20），R3 经 R2 学到 172.16.1.0/24（metric 20）；窄度量上限 MaxLinkMetric=63、MaxPathMetric=1023。',
            en: 'IS-IS carries information in TLVs (1-octet Code + 1-octet Length + Value, RFC 1195 §5.3): 128 IP Internal Reachability, 129 Protocols Supported, 130 IP External Reachability, 131 Inter-Domain Routing Protocol Information, 132 IP Interface Address, 133 Authentication Information. Level 1 routers run [[term:ospf.spf|shortest path first]] (Dijkstra) over the LSDB and install routes: R1 learns 172.16.3.0/24 via R2 (metric 20), R3 learns 172.16.1.0/24 via R2 (metric 20); narrow metric limits are MaxLinkMetric=63 and MaxPathMetric=1023.',
          },
          focus: [{ type: 'node', id: 'R2' }, { type: 'row', table: 'route', id: 'route:R1:172.16.3.0/24' }, { type: 'row', table: 'route', id: 'route:R3:172.16.1.0/24' }, { type: 'field', id: 'isis.lsp.lspId' }, { type: 'field', id: 'isis.lsp.remainingLifetime' }],
          drawer: 'tables',
          notes: { zh: '出处：RFC 1142 §7.2（Decision Process，含 §7.2.2 度量、§7.2.6 路由算法概览）、§7.3.11（校验和）、常量表（MaxLinkMetric=63、MaxPathMetric=1023、MaxAge=1200、ZeroAgeLifetime=60、ReceiveLSPBufferSize=1492、AllL1ISs=01-80-C2-00-00-14、AllL2ISs=01-80-C2-00-00-15、ISO-SAP=FE）；RFC 1195 §5.3（IP TLVs 128/129/130/131/132/133）。', en: 'Sources: RFC 1142 §7.2 (Decision Process, including §7.2.2 metrics and §7.2.6 routing algorithm overview), §7.3.11 (checksum), constants table (MaxLinkMetric=63, MaxPathMetric=1023, MaxAge=1200, ZeroAgeLifetime=60, ReceiveLSPBufferSize=1492, AllL1ISs=01-80-C2-00-00-14, AllL2ISs=01-80-C2-00-00-15, ISO-SAP=FE); RFC 1195 §5.3 (IP TLVs 128/129/130/131/132/133).' },
        },
      ],
      rfcRefs: ['RFC 1142 §7.2', 'RFC 1142 §7.3.11', 'RFC 1142 §9.4', 'RFC 1142 §9.7', 'RFC 1142 §9.8', 'RFC 1195 §5.3'],
    }),
  ],
};

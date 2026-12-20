# RFC 原文索引与按需下载

本目录只保留本索引 `README.md`；下表列出的 RFC 原文（`rfcNNNN.txt`）已通过 `.gitignore` 排除，不随仓库上传（避免仓库体积膨胀）。首次核对或新增 RFC 后执行下载脚本，原文来自 `https://www.rfc-editor.org/rfc/rfcNNNN.txt`，为未修改原始文本，仅用于离线核对数值、类型号、位宽、端口号、默认定时器、状态名与选路顺序：

```bash
bun run rfcs:download              # 仅下载缺失文件到 docs/rfcs/（串行 + 默认每次间隔 300ms）
bun run rfcs:download -- --force   # 强制重新下载全部
bun scripts/download-rfcs.ts --out /tmp/rfcs  # 也可指定输出目录
bun scripts/download-rfcs.ts --delay 500      # 自定义请求间隔毫秒
```

| RFC | 标题 | 主要用途 |
|---|---|---|
| [RFC 768](rfc768.txt) | User Datagram Protocol | UDP 首部 8 字节、伪首部校验和、0 校验和语义 |
| [RFC 791](rfc791.txt) | Internet Protocol | IPv4 首部 20 字节、TTL、分片/标志/偏移、首部校验和 |
| [RFC 792](rfc792.txt) | Internet Control Message Protocol | ICMP 类型 0/3/8/11 与 Code、Echo 数据回显、差错携带原 IP 首部 + 64 bit 数据 |
| [RFC 826](rfc826.txt) | An Ethernet Address Resolution Protocol | ARP 28 字节字段、OPER 1/2、合并/应答流程 |
| [RFC 1027](rfc1027.txt) | Using ARP to Implement Transparent Subnet Gateways | 代理 ARP |
| [RFC 1071](rfc1071.txt) | Computing the Internet Checksum | 16 位一的补码校验和算法 |
| [RFC 1191](rfc1191.txt) | Path MTU Discovery | PMTUD、DF 与分片 |
| [RFC 1812](rfc1812.txt) | Requirements for IP Version 4 Routers | 路由器 TTL 处理、ICMP 差错发送 |
| [RFC 1918](rfc1918.txt) | Address Allocation for Private Internets | 私有地址范围（可选扩展） |
| [RFC 1997](rfc1997.txt) | BGP Communities Attribute | BGP COMMUNITY 属性类型码 8 |
| [RFC 2018](rfc2018.txt) | TCP Selective Acknowledgment Options | TCP SACK 选项 Kind 4 |
| [RFC 2131](rfc2131.txt) | Dynamic Host Configuration Protocol | DHCP 报文格式、端口 67/68、DORA、中继与租期计时 |
| [RFC 2132](rfc2132.txt) | DHCP Options and BOOTP Vendor Extensions | DHCP 选项 1/3/6/50/51/53/54 |
| [RFC 2328](rfc2328.txt) | OSPF Version 2 | OSPF 首部 24 字节、报文类型 1–5、Hello 邻居列表、LSA 类型 1–5、邻居状态、DR 选举、泛洪、SPF 出接口 cost |
| [RFC 2474](rfc2474.txt) | Definition of the Differentiated Services Field (DS Field) | IPv4 DSCP 6 位 |
| [RFC 2918](rfc2918.txt) | Route Refresh Capability for BGP-4 | BGP 类型 5 ROUTE-REFRESH、AFI/SAFI 格式 |
| [RFC 3101](rfc3101.txt) | The OSPF Not-So-Stubby Area (NSSA) Option | OSPF LSA 类型 7 |
| [RFC 3168](rfc3168.txt) | The Addition of Explicit Congestion Notification (ECN) to IP | IPv4 ECN 2 位 |
| [RFC 4271](rfc4271.txt) | A Border Gateway Protocol 4 (BGP-4) | BGP 首部 19 字节、类型 1–4、OPEN/UPDATE/NOTIFICATION、路径属性 1–7、FSM、Hold Time 90s、§9.1.2.2 选路 |
| [RFC 4291](rfc4291.txt) | IP Version 6 Addressing Architecture | IPv6 地址类型、前缀 |
| [RFC 4360](rfc4360.txt) | BGP Extended Communities Attribute | BGP EXTENDED_COMMUNITY 类型码 16 |
| [RFC 4364](rfc4364.txt) | BGP/MPLS IP Virtual Private Networks (VPNs) | EVPN 背景 |
| [RFC 4443](rfc4443.txt) | Internet Control Message Protocol (ICMPv6) for IPv6 | ICMPv6 基础格式与 Echo 128/129 |
| [RFC 4456](rfc4456.txt) | BGP Route Reflection | 路由反射、ORIGINATOR_ID(9)、CLUSTER_LIST(10) |
| [RFC 4632](rfc4632.txt) | Classless Inter-domain Routing (CIDR) | CIDR / 最长前缀匹配 |
| [RFC 4760](rfc4760.txt) | Multiprotocol Extensions for BGP-4 | MP_REACH_NLRI(14)、MP_UNREACH_NLRI(15) |
| [RFC 4861](rfc4861.txt) | Neighbor Discovery for IP version 6 (IPv6) | RS 133 / RA 134 / NS 135 / NA 136 |
| [RFC 4862](rfc4862.txt) | IPv6 Stateless Address Autoconfiguration | SLAAC 流程 |
| [RFC 5227](rfc5227.txt) | IPv4 Address Conflict Detection | ARP Announcement / 免费 ARP（§2.3） |
| [RFC 5340](rfc5340.txt) | OSPF for IPv6 | IPv6 Next Header 89 / OSPFv3（可选） |
| [RFC 5681](rfc5681.txt) | TCP Congestion Control | 慢启动、拥塞避免、快速重传/快速恢复、IW 分段公式 |
| [RFC 6298](rfc6298.txt) | Computing TCP's Retransmission Timer | TCP RTO 计算、超时指数退避（§5.5） |
| [RFC 6793](rfc6793.txt) | BGP Support for Four-Octet Autonomous System (AS) Number Space | AS4_PATH(17)、AS4_AGGREGATOR(18) |
| [RFC 7323](rfc7323.txt) | TCP Extensions for High Performance | Window Scale(Kind 3)、Timestamps(Kind 8) |
| [RFC 7348](rfc7348.txt) | Virtual eXtensible Local Area Network (VXLAN) | VXLAN 头部 8 字节、UDP 4789、封装顺序、泛洪、MTU 限制 |
| [RFC 7432](rfc7432.txt) | BGP MPLS-Based Ethernet VPN | EVPN 路由类型 1–4、MAC/IP 广告、MAC Mobility |
| [RFC 8200](rfc8200.txt) | Internet Protocol, Version 6 (IPv6) Specification | IPv6 首部 40 字节、Hop Limit、Next Header |
| [RFC 8415](rfc8415.txt) | Dynamic Host Configuration Protocol for IPv6 (DHCPv6) | DHCPv6（可选扩展） |
| [RFC 9136](rfc9136.txt) | IP Prefix Advertisement in Ethernet VPN (EVPN) | EVPN 路由类型 5（IP Prefix），修正需求文档的 RFC 7432 出处 |
| [RFC 9293](rfc9293.txt) | Transmission Control Protocol (TCP) | TCP 首部、标志位、状态机、MSL=2 分钟、TIME_WAIT=2×MSL、重传 |
| [RFC 9438](rfc9438.txt) | CUBIC for Fast Long-Distance Networks | TCP CUBIC（可选扩展） |
| [RFC 1058](rfc1058.txt) | Routing Information Protocol | RIPv1 首部/条目、UDP 520、命令 1/2、30/180/120s 定时器、metric 1–15/16 |
| [RFC 2453](rfc2453.txt) | RIP Version 2 | RIPv2 条目扩展、组播 224.0.0.9、认证 AFI 0xFFFF、Route Tag/Subnet Mask/Next Hop、定时器与水平分割 |
| [RFC 1142](rfc1142.txt) | OSI IS-IS Intra-domain Routing Protocol | IS-IS PDU 类型 15–27、公共首部/IIH/LSP 格式、常量 MaxLinkMetric/MaxPathMetric/MaxAge/AllL1ISs/AllL2ISs/ISO-SAP |
| [RFC 1195](rfc1195.txt) | Use of OSI IS-IS for Routing in TCP/IP and Dual Environments | IS-IS IP TLV 128/129/130/131/132/133、IP 可达性 |

> **关于分发与下载**
> - `docs/rfcs/*.txt` 不纳入版本库（`.gitignore` 已忽略），由 `scripts/download-rfcs.ts` 按本索引从 `rfc-editor.org` 下载；下载的原文保留各 RFC 自带的 Status of This Memo / Copyright Notice / BCP 78 等声明。RFC 系列是公开文档，下载后如再分发通常应保持原文未修改并保留版权声明；具体条款以每篇 RFC 内的声明及 IETF Trust Legal Provisions / BCP 78 为准。
> - IEEE 802.3 / 802.1Q / 802.1D / 802.1AX / 802.1AB 标准文本受 IEEE 版权保护且不免费公开，因此**未**随仓库分发；内容中仅以标准号与条款名标注，核对记录见 `docs/RFC-CHECK.md`。

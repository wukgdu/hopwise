# RFC / 标准数值核对记录（RFC-CHECK）

> 依据需求文档 §7.1、§7.5、§12.3：所有类型号、位宽、端口号、默认定时器、状态名与选路顺序逐条对照原文核对并标注出处；与 RFC 冲突处以 RFC 为准并在本文件回报。
>
> **所有被引用 RFC 的索引在 [`docs/rfcs/README.md`](rfcs/README.md)；原文 `rfc*.txt` 已 gitignore，不随仓库分发，用 `bun run rfcs:download` 按需下载到 `docs/rfcs/`。** 本核对记录中的字段定义在 `src/engine/defs.ts`（单一数据源），内容场景在 `src/content/`，测试在 `tests/engine/constants.test.ts`、`tests/engine/protocols.test.ts` 与 `tests/content/content.test.ts`。

## 1. 与需求文档冲突 / 需回报的点

| # | 需求文档位置 | 需求文档说法 | RFC 原文核对结果 | 实现处理 |
|---|---|---|---|---|
| C1 | §11.6.2 EVPN；§7.5 高风险清单 | EVPN 路由类型 1–5，出处 RFC 7432 | **RFC 7432 §7（BGP EVPN Routes）只定义类型 1–4**：1 Ethernet A-D、2 MAC/IP Advertisement、3 Inclusive Multicast Ethernet Tag、4 Ethernet Segment。**类型 5（IP Prefix route）由 RFC 9136 §3 定义**（RFC 9136 摘要与 §3.1，术语表 RT-5）。 | 以 RFC 为准：类型 5 的出处标注为 `RFC 9136 §3`，并在 `evpn.mac-ip-learning` 讲解步骤与术语中显式说明该出处修正。 |
| C2 | §11.5.2 注 | “RFC 4271 的选路在‘IGP 开销到 NEXT_HOP’之后不再规定；‘最老路由 / 最小 Router ID / 最小邻居地址’等平局规则属厂商实践” | **RFC 4271 §9.1.2.2 Breaking Ties (Phase 2) 明确规定了后续规则**：a) 最短 AS_PATH；b) 最小 ORIGIN；c) 最小 MED（同邻居 AS）；d) eBGP 优先于 iBGP；e) 最小 IGP 开销到 NEXT_HOP；**f) 最小 BGP Identifier（通告路由的 BGP 发言者）；g) 最小邻居地址**。“最老路由（oldest route）”等超出 g) 的规则才是实现/厂商行为。 | 引擎 `selectBestPath()` 按 RFC 4271 §9.1.2.2 a)–g) 逐条实现并逐条产出 `proto.decision` 淘汰原因；`bgp.best-path` 场景注记中回报该冲突；未虚构 RFC 之外的平局规则（若完全相同则确定性选择）。 |
| C3 | §8.2.4 抽屉 vs §8.4 快捷键 | §8.2.4 定义抽屉只有 3 个标签（Inspector/Tables/FSM），§8.4 写“1–4 切换抽屉标签” | 文档自身矛盾（不存在第 4 个标签）。 | 不自行扩范围增加第 4 个功能标签：按 1/2/3 分别切到报文检查器/表视图/状态机，4 映射为折叠/展开抽屉；README 与本文件回报。 |
| C4 | §11.3.1 IPv4 字段 | 字段为 `DSCP(6)`、`ECN(2)`；出处 RFC 791 | RFC 791 §3.1 中该 8 位字段称为 Type of Service；DSCP/ECN 的划分出自 RFC 2474 §3 与 RFC 3168 §5，不是与 RFC 791 冲突。 | 字段位宽保持 DSCP(6)+ECN(2)=8 位；出处分别标注 `RFC 2474 §3` 与 `RFC 3168 §5`，并在讲解中说明其与原 ToS 的关系。 |
| C5 | §11.5.1 OSPF 默认定时器 / 注 | 可调 Hello/Dead；注称 cost 16 位、参考带宽 100Mbit/s 属厂商实践 | RFC 2328 Appendix C.3 给出 LAN 示例 HelloInterval=10 秒，RouterDeadInterval 建议为 Hello 整数倍（如 4×，即 40 秒），**并非强制“默认值”**；接口 cost 在 Router-LSA 中为 16 位 metric 字段（RFC 2328 §A.4.2）。 | 场景默认 10s/40s，同时显式标注“RFC 示例值/建议倍数，40s 为常见厂商默认”；cost 按 16 位无符号处理；参考带宽/100Mbit/s 标为厂商实践。 |
| C6 | §11.1.1 / §11.2.1 MAC 老化 300s、ARP 缓存/重试 | 需求列出厂商行为需注明 | RFC 826 不规定 ARP 缓存老化数值；IEEE 802.3 不规定统一 MAC 老化时间；300s 为常见厂商默认。 | 参数默认 300s，并在参数 `affects` 与讲解中注明“厂商常见默认，非 RFC/IEEE 强制”。 |
| C7 | §11.6.1 VXLAN 封装开销 50 字节 | 需求称 50 字节、出处 RFC 7348 | RFC 7348 §5 给出外层头部顺序与各头长度（Outer Eth 14、Outer IPv4 20、UDP 8、VXLAN 8），未直接打印“50”这个数字；50 = 14+20+8+8 为推导值。 | 以常量 `VXLAN_OVERHEAD = 14+20+8+8 = 50` 实现，并在讲解/注释中写明是 RFC 7348 §5 头部长度之和的推导。 |
| C8 | §11.4.2 TCP 首部 | Reserved(4)+Flags(8: CWR/ECE/.../FIN) | RFC 9293 §3.1 确认 `Reserved` 4 位、8 个控制位顺序 CWR, ECE, URG, ACK, PSH, RST, SYN, FIN（RFC 793 旧格式为 6 位保留+6 标志；需求按 RFC 9293 正确）。 | 按 RFC 9293 实现并引用 §3.1；MSL=2 分钟（§3.4.2）、TIME_WAIT=2×MSL（§3.6、§3.10.7.4/§3.10.8）。 |
| C9 | §11.5.1 OSPFv3（可选） | 仅注明“OSPFv3：RFC 5340（可选）”，未给字段/场景 | RFC 5340 定义 16 字节首部、16 位 LS Type（0x2001/0x2002/0x2003/0x2004/0x4005/0x2007/0x0008/0x2009）、IPv6 上层校验和、ff02::5/ff02::6 组播与链路本地地址；无与需求冲突。 | 作为可选内容实现：新增 `ospfv3` 字段表、报文/LSA 类型表与 `ospf.v3-neighbor` 场景，出处见 2.6b。 |
| C10 | IEEE 标准（STP/BPDU、LACP、802.1Q、802.3、LLDP） | 需求引 IEEE 802.1D/802.1AX/802.1Q/802.3/802.1AB | IEEE 标准正文受版权保护，未随仓库分发（docs/rfcs 仅保留 RFC 索引，原文按需下载）。本实现使用的 IEEE 数值按标准公开定义：802.1Q TPID 0x8100、PCP3/DEI1/VID12（1–4094）；802.1D 配置 BPDU 35 字节、BPDU Type 0x00/0x80、默认 Hello 2s/Max Age 20s/Forward Delay 15s、默认桥优先级 32768（步长 4096）、定时器字段单位 1/256s；802.1AX LACPDU subtype 1/version 1、Actor/Partner TLV 20 字节、Collector TLV 16 字节、Terminator 2 字节、总长 60 字节。LACP 端口状态机在界面/内容中明确标为“教学抽象（非标准枚举）”，标准本身使用 Activity/Timeout/Aggregation/Sync/Collecting/Distributing 状态位。 | 以标准号标注出处；不把教学抽象说成标准枚举。 |
| C11 | 后续需求（IS-IS 场景） | —（需求未规定封装细节） | IS-IS 标准封装在 IEEE 802.3 LLC（DSAP/SSAP=ISO-SAP 0xFE，RFC 1142 常量表）中，而非 Ethernet II EtherType。 | 演示模型没有 LLC 层，`isis.ts` 中 EtherType 字段置 0 作为占位，并在讲解 notes 与 `docs/NOTES.md` 中明确说明该简化；PDU 字段、类型码、常量、TLV 与 SPF 均按 RFC 1142/1195 实现。 |
| C12 | 后续需求（RIP/RIPv2/IS-IS） | 需求 §11.7 只列 IS-IS(RFC 1142) 为可选，未列 RIP/RIPv2 | 用户后续明确要求补充 RIP、RIPv2、IS-IS；RIP/RIPv2 出处为 RFC 1058/2453，IS-IS IP 集成为 RFC 1195。 | 作为可选扩展章节 `rt.rip`、`rt.isis` 实现（不改变主线 15 章结构与范围声明），RFC 原文按索引通过 `bun run rfcs:download` 下载核对，核对见 2.6c/2.6d。 |

## 2. 逐条数值核对表

### 2.1 以太网 / VLAN / STP / LACP

| 事实 | 数值 | 出处 | 实现位置 / 测试 |
|---|---|---|---|
| Ethernet II 首部 | 目的 MAC 48 + 源 MAC 48 + EtherType 16 = 14 字节；FCS 32 位帧尾 | IEEE 802.3 | `packetDefs.ethernet`，`fieldsBitSum = 112`，trailer 32 |
| EtherType | IPv4 0x0800、ARP 0x0806、802.1Q 0x8100、IPv6 0x86DD、MPLS 0x8847/0x8848、LLDP 0x88CC | IANA IEEE 802 Numbers 登记 + IEEE 802.3/802.1AB | `defs.ts` messageTypes；核对 IANA registry CSV |
| 802.1Q 标签 | TPID 16 + PCP 3 + DEI 1 + VID 12 = 32 位；合法 VID 1–4094 | IEEE 802.1Q | `packetDefs.vlan` |
| 配置 BPDU | 固定 35 字节（12 个字段：16+8+8+8+64+32+64+16+16+16+16+16 = 280 bit） | IEEE 802.1D | `packetDefs.bpdu`，`fieldsBitSum = 280` |
| STP 默认定时器 | Hello 2s、Max Age 20s、Forward Delay 15s；BPDU 字段单位 1/256s（512/5120/3840） | IEEE 802.1D | 场景参数默认值与 BPDU 构建 |
| BPDU 类型 | 0x00 Configuration BPDU、0x80 TCN BPDU；RSTP Version 0x02 | IEEE 802.1D | `messageTypes` / `buildBpduPacket` |
| RSTP BPDU Flags | bit0 TC、bit1 Proposal、bits2–3 Role（00 Unknown、01 Alternate/Backup、10 Root、11 Designated）、bit4 Learning、bit5 Forwarding、bit6 Agreement、bit7 TCA；根桥指定端口示例 `0x3e`（Proposal + Designated + Learning + Forwarding） | IEEE 802.1D/802.1w | `packetDefs.bpdu` / `buildBpduPacket` / 测试 |
| LACPDU | Slow Protocols EtherType 0x8809；Subtype 1、Version 1；Actor/Partner TLV 20B、Collector 16B、Terminator 2B；总 60 字节 | IEEE 802.1AX | `packetDefs.lacp`，`fieldsBitSum = 480` |

### 2.2 ARP（RFC 826 / 1027 / 5227）

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| ARP 报文长度 | 28 字节（HTYPE16+PTYPE16+HLEN8+PLEN8+OPER16+SHA48+SPA32+THA48+TPA32 = 224 bit） | RFC 826 Packet format | `packetDefs.arp` |
| Ethernet IPv4 取值 | HTYPE=1、PTYPE=0x0800、HLEN=6、PLEN=4 | RFC 826 | 场景/引擎 `buildArpPacket` |
| OPER | 1=REQUEST、2=REPLY | RFC 826 | `arp.oper` enumLabels、测试 |
| 免费 ARP | 请求形式（SPA=TPA、THA=SHA）称为 ARP Announcement | RFC 5227 §2.3 | `arpGratuitous`、`arp.gratuitous-proxy` |
| 代理 ARP | 路由器可代表远端子网用自身 MAC 应答 | RFC 1027 | `dispatchArpFrame` proxy 分支 |
| 缓存合并顺序 | 收到 ARP 先合并发送方映射，后检查 opcode；已有条目由新硬件地址覆盖 | RFC 826 | `dispatchArpFrame` 先 `learnArp` |
| 老化/重试 | RFC 826 未规定数值 | —（实现策略） | 参数默认 300s，`arp.retryMs` 可调 |

### 2.3 IPv4 / ICMP（RFC 791 / 792 / 2474 / 3168 / 4632 / 1071 / 1812）

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| IPv4 固定首部 | 20 字节：Version4+IHL4+DSCP6+ECN2+TotalLength16+ID16+Flags3+FragOffset13+TTL8+Protocol8+Checksum16+Src32+Dst32 = 160 bit | RFC 791 §3.1；DSCP=RFC 2474 §3；ECN=RFC 3168 §5 | `packetDefs.ipv4` |
| Flags 位顺序 | 3 位：保留(R)、DF、MF（本实现整数 `0b010` 为 DF，`0b100` 为 MF） | RFC 791 §3.1 | 测试 `ipv4.fragment` |
| Fragment Offset | 13 位，单位 8 字节 | RFC 791 §3.1 | `fragmentIPv4Packet` 测试 |
| TTL | 8 位，每跳至少减 1，为 0 丢弃；首部校验和仅覆盖首部，TTL 变化须重算 | RFC 791 §3.1 | `handleIpv4Frame`、测试 |
| 校验和 | 16 位一的补码和；接收端校验 IPv4 首部、TCP/UDP 伪首部校验和，非法则丢弃并记录原因 | RFC 1071 / RFC 768 / RFC 9293 §3.1 | `checksum16` / `verifyTransportChecksum` / 测试 |
| Protocol 号 | 1 ICMP、6 TCP、17 UDP、89 OSPF | RFC 791 §3.1 / RFC 792 / RFC 9293 / RFC 768 / RFC 2328 | `messageTypes` |
| ICMP 类型 | Echo Reply 0、Destination Unreachable 3（Code 0 net/1 host/3 port/4 frag needed+DF）、Echo Request 8、Time Exceeded 11（Code 0 TTL expired） | RFC 792 | `messageTypes` / `icmp.*` 场景 |
| 路由器 TTL/ICMP | TTL 到期丢弃并回 Time Exceeded；目的不可达回 Code 0/1/3 | RFC 792；RFC 1812 §5.3.1 / §4.3.3.1 | `handleIpv4Frame` / `sendIcmpError` |
| ICMP 差错载荷 | 差错报文携带原 IP 首部 + 原数据前 64 bit（8 字节）；目的端重组后按原 UDP/TCP 首部交付 | RFC 792（Destination Unreachable / Time Exceeded 格式） | `originalIpHeaderAnd8` / 测试 |
| ICMP Echo 回显 | Echo Reply（Type 0）原样回显 Echo Request 的 Identifier/Sequence 与数据部分 | RFC 792 | `handleIcmpFrame` / 测试 |
| DF 超 MTU | 转发时 DF 置位且超过出接口 MTU：丢弃并回 ICMP Type 3 Code 4（Fragmentation Needed），Rest 低 16 位携带 Next-Hop MTU | RFC 791 §3.1 / RFC 792 / RFC 1191 §4 | `fragmentIPv4Packet` / 测试 |
| CIDR/LPM | 最长前缀匹配 | RFC 4632 | `longestPrefixMatch` 测试 |

### 2.4 IPv6（RFC 8200 / 4291 / 4443 / 4861 / 4862）

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| IPv6 固定首部 | 40 字节：Version4+TrafficClass8+FlowLabel20+PayloadLength16+NextHeader8+HopLimit8+Src128+Dst128 = 320 bit；无首部校验和 | RFC 8200 §3 | `packetDefs.ipv6` |
| Next Header | TCP 6、UDP 17、ICMPv6 58、OSPF 89 | RFC 8200 §3 / IANA / RFC 4443 / RFC 5340 | `messageTypes` |
| Hop Limit | 每条转发链路减 1，到 0 丢弃 | RFC 8200 §3 | `handleIpv6Frame` 测试 |
| ICMPv6 基础首部 | Type8+Code8+Checksum16 = 4 字节；Echo Request 128 / Echo Reply 129 | RFC 4443 §2.1 / §4.1 / §4.2 | `packetDefs.icmpv6` / `messageTypes` |
| ND 类型 | RS 133、RA 134、NS 135、NA 136、Redirect 137 | RFC 4861 §4.1–4.4（类型表） | `messageTypes` / `deliverIcmpv6` |
| SLAAC | 前缀 + EUI-64 接口标识（插入 ff:fe、翻转 U/L 位） | RFC 4862 §5；RFC 4291 | `deliverIcmpv6` RA 分支 |

### 2.5 UDP / TCP / DHCP

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| UDP 首部 | 8 字节：SrcPort16+DstPort16+Length16+Checksum16；Length 最小 8；计算校验和为 0 时发送 0xFFFF；接收 0 表示未计算 | RFC 768 | `packetDefs.udp` / `checksum16` 测试 |
| TCP 首部 | 固定 20 字节；DataOffset4、Reserved4、Flags 8 位顺序 CWR/ECE/URG/ACK/PSH/RST/SYN/FIN；窗口 16、校验和 16、紧急指针 16 | RFC 9293 §3.1 | `packetDefs.tcp` |
| TCP 选项 Kind | MSS 2(len4)、Window Scale 3(len3)、SACK 4、Timestamps 8(len10)、EOL 0、NOP 1 | RFC 9293 §3.1/§3.7.1；RFC 7323 §2.2/§3.2；RFC 2018 §2 | `tcpOptionKinds` |
| TCP 状态名 | CLOSED/LISTEN/SYN_SENT/SYN_RCVD/ESTABLISHED/FIN_WAIT_1/FIN_WAIT_2/CLOSE_WAIT/CLOSING/LAST_ACK/TIME_WAIT | RFC 9293 §3.3.2 | `stateMachines['tcp.conn']` |
| MSL / TIME_WAIT | MSL=2 分钟（工程选择）；主动关闭必须在 TIME_WAIT 等待 2×MSL = 4 分钟（240000ms） | RFC 9293 §3.4.2 / §3.6 / §3.10.7.4 / §3.10.8 | 场景默认 `tcp.mslMs=120000`，测试校验 240000ms |
| 初始拥塞窗口 | SMSS>2190: IW=2·SMSS；1095<SMSS≤2190: IW=3·SMSS；SMSS≤1095: IW=4·SMSS | RFC 5681 §3.1 | `initialCongestionWindow`；`tcp.congestion` 1460→4380B=3 MSS；边界 1095/1096/2190/2191 测试 |
| RTO 超时退避 | 每次重传超时 RTO ← 2×RTO（可配上限）；达到最大重传次数停止；收到推进 ACK 时取消挂起的重传链 | RFC 6298 §2.5 / §5.5；RFC 9293 §3.8.1 | `tcp.retransmit` 300→600→1200→2400ms 测试；演示初值 `tcp.rtoMs` 为场景参数 |
| CLOSING→TIME_WAIT | 同时关闭收到 FIN 后进入 CLOSING；收到对端 FIN 的 ACK 后进入 TIME_WAIT 并等待 2×MSL | RFC 9293 §3.3.2 Figure 13 | `handleTcpFrame` / 测试 |
| 慢启动/拥塞避免 | 慢启动每 ACK cwnd += min(N,SMSS)；拥塞避免约 +1 SMSS/RTT | RFC 5681 §3.1 | 引擎/场景决策事件 |
| 快速重传/恢复 | 3 个重复 ACK 触发；ssthresh=max(FlightSize/2,2·SMSS)；cwnd=ssthresh+3·SMSS；新 ACK 后 cwnd=ssthresh | RFC 5681 §3.2（式 4） | `tcp.congestion` 决策事件 |
| DHCP 端口 | 客户端→服务器 67，服务器→客户端 68 | RFC 2131 §3 | `dhcp.ts` |
| DHCP 固定报文 | 236 字节 BOOTP 兼容字段 + 4 字节 magic cookie (99.130.83.99/0x63825363) = 240 字节，其后 Options | RFC 2131 §2 | `packetDefs.dhcp`（sname 512bit、file 1024bit） |
| DHCP 消息类型（Option 53） | 1 DISCOVER、2 OFFER、3 REQUEST、4 DECLINE、5 ACK、6 NAK、7 RELEASE、8 INFORM | RFC 2132 §9.6 | `messageTypes` / `dhcp.msgType` |
| DHCP 选项码 | 1 Subnet Mask、3 Router、6 DNS、50 Requested IP、51 Lease Time、54 Server Identifier | RFC 2132 §3.3/§3.5/§3.8/§9.1/§9.2/§9.7 | `defs.ts` derived fields |
| 租期计时 | T1=0.5×lease、T2=0.875×lease（默认，RFC 2131 §4.4.5） | RFC 2131 §4.4.5 | `dhcp.renew` 场景 |
| DHCP 中继 | 设置 giaddr、hops+1，广播转单播 | RFC 2131 §4.1 / §2 | `dhcp.relay` 场景 |

### 2.6 OSPFv2（RFC 2328 / 3101）

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| OSPF 首部 | 24 字节：Version8+Type8+PacketLength16+RouterID32+AreaID32+Checksum16+AuType16+Auth64 = 192 bit | RFC 2328 §A.3.1 | `packetDefs.ospf` |
| IP 协议号 | 89 | RFC 2328 §A.1（Encapsulation） | `messageTypes` |
| 报文类型 | 1 Hello、2 Database Description、3 Link State Request、4 Link State Update、5 Link State Acknowledgment | RFC 2328 §A.3.2–A.3.6 / §4.1 | `messageTypes.ospf` |
| Hello 固定部分 | 44 字节（含 24 字节首部 + Netmask32+HelloInterval16+Options8+RtrPri8+DeadInterval32+DR32+BDR32）；其后为可变长度邻居 Router ID 列表（每个 4 字节） | RFC 2328 §A.3.2 | `packetDefs['ospf.hello']`；`sendOspfPacket` 实际写入邻居载荷并按序列化字节计算 Packet Length/校验和 |
| Hello/Dead | LAN 示例 Hello=10s；Dead 建议为 Hello 倍数（如 4 倍=40s），非 RFC 强制默认 | RFC 2328 §C.3 / §A.3.2 | 场景默认 10/40 并注明 |
| 邻居状态 | Down / Init / 2-Way / ExStart / Exchange / Loading / Full | RFC 2328 §10.1 | `stateMachines['ospf.neighbor']` |
| DR/BDR 选举 | 广播网络：优先级高者胜，平局 Router ID 大者胜；优先级 0 不参选；非抢占（已有 DR 不因后来更高优先级抢占） | RFC 2328 §9.1 / §9.4 | `electDr` / 测试非抢占 |
| LSA 类型 | 1 Router-LSA（§12.4.1）、2 Network-LSA（§12.4.2）、3 Summary-LSA IP network（§12.4.3）、4 Summary-LSA ASBR（§12.4.3）、5 AS-external-LSA（§12.4.4）、7 NSSA-LSA（RFC 3101 §2.3） | RFC 2328 §12.4；RFC 3101 §2.3 | `messageTypes` 已按此修正类型 4/5 条款 |
| 接口 cost | Router-LSA 的 metric 字段 16 位无符号；参考带宽/带宽公式与 100Mbit/s 默认属厂商实践 | RFC 2328 §A.4.2 | 参数与场景注明 |
| SPF | 链路状态路由计算 Dijkstra 最短路径树；路径开销按每跳出接口 cost 计算（双向可不同） | RFC 2328 §16 / §16.1 | `runOspfSpf` / `routerLinks` / 方向 cost 测试 |
| LSDB 泛洪/老化 | 泛洪与 LSAck；LSA MaxAge 等 | RFC 2328 §13 / §14 | 场景决策与表事件 |

### 2.6b OSPFv3（可选，RFC 5340）

> 需求 §11.5.1 将 OSPFv3（RFC 5340）列为可选；本实现提供独立的可选章节 `rt.ospfv3`，含 4 个场景（`ospf.v3-neighbor`、`ospf.v3-dr`、`ospf.v3-flood-spf`、`ospf.v3-converge`）、OSPFv3 首部/Hello 字段表与 LSA 类型表，不放在 OSPFv2 章节下；DR/BDR 选举沿用 RFC 2328 §9.4，Hello 中以 Router ID 标识 DR/BDR（RFC 5340 §4.2.2.1），Link-LSA 0x0008 仅链路本地泛洪（§2.3/§4.4.3.8），IPv6 前缀由 Intra-Area-Prefix-LSA 0x2009 承载（§4.4.3.9），SPF 与路由计算见 §4.8。

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| OSPFv3 公共首部 | 16 字节：Version 8 + Type 8 + Packet Length 16 + Router ID 32 + Area ID 32 + Checksum 16 + Instance ID 8 + Reserved 8 = 128 bit | RFC 5340 §A.3.1（The OSPF Packet Header） | `packetDefs.ospfv3` |
| OSPFv3 版本号 | 3 | RFC 5340 §A.3.1 | `ospfv3.version` |
| OSPFv3 报文类型 | 1 Hello、2 DBD、3 LSR、4 LSU、5 LSAck | RFC 5340 §A.3.1 / §A.3.2–A.3.6 | `messageTypes.ospfv3` |
| OSPFv3 Hello 固定部分 | 36 字节 = 16 字节首部 + Interface ID 32 + Rtr Priority 8 + Options 24 + HelloInterval 16 + RouterDeadInterval 16 + DR ID 32 + BDR ID 32；邻居列表可变 | RFC 5340 §A.3.2 | `packetDefs['ospfv3.hello']`（288 bit） |
| 封装 | 直接运行于 IPv6 之上，Next Header = 89；IPv6 上层校验和含 IPv6 伪首部；不定义分片，依赖 IPv6 分片；Packet Length/校验和按实际序列化首部与载荷计算 | RFC 5340 §A.1 / §A.3.1 | `ospfv3.ts`（含 Hello 邻居 Router ID 载荷；伪首部长度取自 Packet Length） |
| 组播地址 | AllSPFRouters = ff02::5，AllDRouters = ff02::6；组播包 Hop Limit = 1 | RFC 5340 §A.1 | `ospfv3.ts` Hello 发送 |
| 地址语义 | 使用 IPv6 链路本地地址 (fe80::/10) 作为 OSPF 源地址；Hello 不再携带 IPv4 地址信息 | RFC 5340 §2.5 / §2.7 / §A.3.2 | 场景 `ospf.v3-neighbor` 拓扑/讲解 |
| Instance ID | 8 位，链路本地意义，接收时与接口 Instance ID 比较 | RFC 5340 §2.4 / §A.3.1 | `ospfv3.instanceId` |
| Options 字段 | 从 8 位扩展为 24 位，并移入 Hello/DBD/LSA 主体（LSA 首部不再有 Options） | RFC 5340 §2.8 / §4.4.1 / §A.2 | `ospfv3.hello.options` 24 bit |
| OSPFv3 LSA 首部 | 固定 20 字节；LS type 由 8 位扩展为 16 位（高位编码 U 与 S2/S1 泛洪范围） | RFC 5340 §4.4.1 / Appendix A.4.2.1 | 场景 LSDB 行与讲解 |
| OSPFv3 LS Type / LSA 功能码 | Router-LSA 0x2001、Network-LSA 0x2002、Inter-Area-Prefix-LSA 0x2003、Inter-Area-Router-LSA 0x2004、AS-External-LSA 0x4005、NSSA-LSA 0x2007、Link-LSA 0x0008（link-local scope）、Intra-Area-Prefix-LSA 0x2009；0x2006 为已废弃 MOSPF | RFC 5340 §4.4.3.2–§4.4.3.9 / Appendix A.4.2.1（函数码表） | `messageTypes.ospfv3` / `ospfv3.ts` |
| OSPFv3 邻居状态 | 与 OSPFv2 同名：Down/Init/2-Way/ExStart/Exchange/Loading/Full；RFC 5340 §4.2.2 接收报文处理沿用 OSPFv2 状态机（RFC 2328 §10.1/§10.3） | RFC 5340 §4.2.2；RFC 2328 §10.1/§10.3 | `ospf.v3-neighbor` 复用 `ospf.neighbor` 状态机 |

### 2.6c RIP / RIPv2（RFC 1058 / RFC 2453，可选扩展）

> 需求文档 §11.7 可选扩展未列出 RIP；按后续用户要求作为可选路由协议补充实现与场景，出处逐条核对如下。

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| 传输层端口 | UDP 520（源/目的） | RFC 1058 §3.1；RFC 2453 §3.6 | `rip.ts` / 场景测试 |
| RIP 首部 | 4 字节：Command 8 + Version 8 + Must-be-zero 16 = 32 bit | RFC 1058 §3.1；RFC 2453 §3.6 | `packetDefs.rip` |
| 命令值 | 1 = Request，2 = Response（3/4 traceon/traceoff 已废弃；5 保留） | RFC 1058 §3.1；RFC 2453 §3.6（仅 1/2） | `messageTypes.rip` / `rip.command` |
| RIPv1 路由条目 | 20 字节：AFI 16 + must-be-zero 16 + IP Address 32 + must-be-zero 32 + must-be-zero 32 + Metric 32 = 160 bit；无掩码，按有类网络解释 | RFC 1058 §3.1 | `packetDefs['ripv1.entry']` |
| RIPv2 路由条目 | 20 字节：AFI 16 + Route Tag 16 + IP Address 32 + Subnet Mask 32 + Next Hop 32 + Metric 32 = 160 bit | RFC 2453 §3.6 / §4（§4.2/§4.3/§4.4） | `packetDefs['rip.entry']` |
| 度量 | 1–15 有效，16 = infinity（不可达）；接收时 metric+1 | RFC 1058 §3.1/§3.4.2；RFC 2453 §3.6/§3.9.2 | `installRipRoute` |
| 定时器 | 周期更新 30 秒（建议 0–5 秒抖动）、路由超时 180 秒、垃圾回收 120 秒；metric 置 16 后保留 120 秒再删除 | RFC 1058 §3.3；RFC 2453 §3.8 | 场景参数默认 30/180/120；测试断言 proto.timer |
| RIPv2 组播 | IP 224.0.0.9（IGMP 不需要，路由器不转发） | RFC 2453 §4.5 | `RIPv2_MCAST_IP` / 测试 |
| 认证条目 | 首条 AFI=0xFFFF；Authentication Type=2 为 simple password，16 字节口令（不足右补 0） | RFC 2453 §4.1 | 场景讲解/注释（演示报文不携带口令条目，已在步骤注明） |
| 最大报文 | 512 字节（不含 IP/UDP 首部） | RFC 1058 §3.1（RFC 2453 继承） | 内容注释 |

### 2.6d IS-IS（RFC 1142 / RFC 1195，可选扩展）

> 需求 §11.7 将 IS-IS（RFC 1142）列为可选、暂不纳入首期；按后续用户要求作为可选路由协议补充实现与场景。IP 相关 TLV 见 RFC 1195。

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| 公共首部 | 8 字节：Intradomain Routing Protocol Discriminator 1 + Length Indicator 1 + Version/Protocol ID Extension 1 + ID Length 1 + R/R/R/PDU Type 1 + Version 1 + ECO 1 + User ECO 1 = 64 bit | RFC 1142 §9.5（各 PDU 节）/ §9.7 / §9.8 | `packetDefs.isis` |
| 鉴别符与版本 | Discriminator 二进制 10000011 = 0x83；Version/Protocol ID Extension = 1；Version = 1 | RFC 1142 常量表 / §9.5 | `packetDefs.isis` / `isisConstants` |
| ID Length | 1–8，0 表示 6 字节 System ID，255 表示空 ID | RFC 1142 §9.5 | 示范使用 6 |
| PDU 类型（低 5 位） | 15 L1 LAN IIH、16 L2 LAN IIH、17 P2P IIH、18 L1 LSP、20 L2 LSP、24 L1 CSNP、25 L2 CSNP、26 L1 PSNP、27 L2 PSNP | RFC 1142 §9.4；§9.5–§9.13 | `messageTypes.isis` / 测试 |
| P2P IIH 固定首部 | 20 字节：公共 8 + Reserved/Circuit Type 1 + Source ID 6 + Holding Time 2 + Local Circuit ID 1 + PDU Length 2 = 160 bit | RFC 1142 §9.7 | `packetDefs['isis.p2p']` |
| L1 LSP 固定首部 | 27 字节：公共 8 + PDU Length 2 + Remaining Lifetime 2 + LSP ID 8 + Sequence Number 4 + Checksum 2 + P/ATT/LSPDBOL/IS Type 1 = 216 bit | RFC 1142 §9.8 | `packetDefs['isis.lsp']` |
| LSP 校验和 | ISO 8473 Fletcher 校验和；覆盖 Remaining Lifetime 之后字段（从 LSP ID 起），源系统以 System ID 前 6 字节作初值语义 | RFC 1142 §7.3.11 | `isoFletcherChecksum`（对 LSP ID 起始字节起计算，等价于先处理 Source ID 6 字节再继续） |
| 常量 | MaxLinkMetric 63、MaxPathMetric 1023、MaxAge 1200 秒、ZeroAgeLifetime 60 秒、ReceiveLSPBufferSize 1492 字节；AllL1ISs 01-80-C2-00-00-14、AllL2ISs 01-80-C2-00-00-15、ISO-SAP FE | RFC 1142 常量表 | `isisConstants` / 测试 |
| IP TLV 代码 | 128 IP Internal Reachability、129 Protocols Supported、130 IP External Reachability、131 Inter-Domain Routing Protocol Information、132 IP Interface Address、133 Authentication Information；TLV 为 Code 1 + Length 1 + Value N | RFC 1195 §5.3（§5.3.1/§5.3.4/§5.3.5） | `isisTlvCodes` / LSP 中携带 132 TLV |
| 组播 MAC | LAN 上 AllL1ISs=01-80-C2-00-00-14、AllL2ISs=01-80-C2-00-00-15（AllIntermediateSystems=09-00-2B-00-00-05 供 ISO 9542 ISH） | RFC 1142 常量表 | 场景讲解（本场景使用点到点链路 P2P IIH） |
| SPF | Level 1 决策过程基于 LSDB 运行 Dijkstra 并构造转发库 | RFC 1142 §7.2（§7.2.2/§7.2.6/§7.2.9） | `isis.l1-converge` |

### 2.7 BGP（RFC 4271 / 6793 / 4760 / 2918 / 1997 / 4360 / 4456）

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| BGP 公共首部 | 19 字节：Marker 16 + Length 2（19–4096）+ Type 1 = 152 bit | RFC 4271 §4.1 | `packetDefs.bgp` |
| 报文类型 | 1 OPEN、2 UPDATE、3 NOTIFICATION、4 KEEPALIVE、5 ROUTE-REFRESH（§3 定义） | RFC 4271 §4.1 / RFC 2918 §3 | `messageTypes.bgp` |
| OPEN 固定字段 | Version 1(8)+MyAS 2(16)+HoldTime 2(16)+BGP Identifier 4(32)+OptParmLen 1(8) = 10 字节，总首部 29 字节 | RFC 4271 §4.2 | `packetDefs['bgp.open']` |
| UPDATE 字段 | Withdrawn Routes Length 2、Total Path Attribute Length 2，其后可变 Withdrawn Routes/Path Attributes/NLRI | RFC 4271 §4.3 | `packetDefs['bgp.update']` |
| NOTIFICATION | Error Code 1、Error Subcode 1（+可变 Data）；错误码 1–6（Cease=6） | RFC 4271 §4.5 / §6 | `packetDefs['bgp.notification']` |
| KEEPALIVE | 19 字节（仅公共首部） | RFC 4271 §4.4 | `packetDefs['bgp.keepalive']` |
| ROUTE-REFRESH | Type 5；AFI 16 + Reserved 8 + SAFI 8 = 4 字节，总 23 字节 | RFC 2918 §3 | `packetDefs['bgp.routeRefresh']` |
| Hold Time | 0 或 ≥3 秒；建议默认 90 秒；Hold Timer 取双方较小值；KEEPALIVE 建议间隔 1/3 Hold Time 且不超过每秒一条 | RFC 4271 §4.2 / §4.4 / §10 | 场景默认 90s；测试校验 |
| 路径属性类型码 | ORIGIN 1、AS_PATH 2、NEXT_HOP 3、MED 4、LOCAL_PREF 5、ATOMIC_AGGREGATE 6、AGGREGATOR 7、COMMUNITY 8、ORIGINATOR_ID 9、CLUSTER_LIST 10、MP_REACH_NLRI 14、MP_UNREACH_NLRI 15、EXTENDED_COMMUNITY 16、AS4_PATH 17、AS4_AGGREGATOR 18 | RFC 4271 §5.1.1–5.1.7；RFC 1997；RFC 4456；RFC 4760 §3/§4；RFC 4360；RFC 6793 §4 | `bgpPathAttributes` / 常量测试 |
| AS_PATH / LOCAL_PREF / MED 文档节号 | AS_PATH §5.1.2、LOCAL_PREF §5.1.5、MED §5.1.4、ORIGIN §5.1.1 | RFC 4271 §5 | `bgpPathAttributes`（术语表示例中 LOCAL_PREF/MED 曾写 §5.1.4；本实现修正为 LOCAL_PREF §5.1.5、MED §5.1.4） |
| BGP FSM 状态 | Idle / Connect / Active / OpenSent / OpenConfirm / Established | RFC 4271 §8.2.2 | `stateMachines['bgp.peer']` |
| 选路顺序 Phase 1/2 | 最高 LOCAL_PREF（Phase 1 偏好度）→ §9.1.2.2 a) 最短 AS_PATH（AS_SET 计 1）→ b) 最小 ORIGIN（IGP<EGP<INCOMPLETE）→ c) 同邻居 AS 最小 MED（缺失=0）→ d) eBGP 优于 iBGP → e) 最小 IGP cost 到 NEXT_HOP → f) 最小 BGP Identifier → g) 最小邻居地址 | RFC 4271 §9.1.1 / §9.1.2.2 | `selectBestPath` 逐条事件 + 测试 |
| 路由分辨/环路 | 排除 AS_PATH 含本地 AS 的环路；NEXT_HOP 不可解析排除 | RFC 4271 §9.1.2 | `selectBestPath` eligibility |
| IBGP 水平分割 | 从 iBGP 收到的路由不得分发给其他 iBGP 邻居（RR 除外） | RFC 4271 §9.2 | `advertiseBestPath` / 场景 |
| 路由反射 | RR 反射 iBGP 路由时添加 ORIGINATOR_ID(9) 与 CLUSTER_LIST(10)；CLUSTER_LIST 已含本地 Cluster ID 的路由按反射环路忽略并淘汰；不反射回 Originator；Phase 2 f) 可用 ORIGINATOR_ID 作为 BGP Identifier | RFC 4456 §8 / §9（类型码 9/10） | `selectBestPath` / `advertiseBestPath` / `bgp.reflect` 场景与环路测试 |
| 撤销传播 | 候选为空时撤销 Loc-RIB，清理该前缀所有 Adj-RIB-Out 表项，并向每个曾通告该前缀的 Established 邻居发送携带 Withdrawn Routes 的 UPDATE | RFC 4271 §4.3 / §9.2 | `withdrawBestPath` / 链式撤销传播测试 |
| LOCAL_PREF 范围 | iBGP UPDATE 携带 LOCAL_PREF；向 eBGP 邻居的 UPDATE 不包含 LOCAL_PREF（联邦场景除外） | RFC 4271 §5.1.5 | `encodePathAttributes` / BGP UPDATE 序列化测试 |

### 2.8 VXLAN / EVPN（RFC 7348 / 7432 / 9136）

| 事实 | 数值 | 出处 | 实现 |
|---|---|---|---|
| VXLAN 头部 | 8 字节：Flags 8（I 标志，位图 `R|R|R|R|I|R|R|R`，即 0x08）+ Reserved 24 + VNI 24 + Reserved 8 = 64 bit | RFC 7348 §5 | `packetDefs.vxlan` |
| UDP 目的端口 | 4789（SHOULD be default，可配置） | RFC 7348 §5 / §8 | `vxlan.ts` 场景测试 |
| 封装顺序 | Outer Ethernet → Outer IPv4 → UDP(4789) → VXLAN → Inner Ethernet → Inner IP | RFC 7348 §5 | 嵌套 bitOffset 测试 |
| 封装开销 | 14+20+8+8 = 50 字节（推导） | RFC 7348 §5 | `VXLAN_OVERHEAD = 50` |
| 泛洪 | 组播映射或头端复制（每个远端 VTEP 单播副本） | RFC 7348 §4.2 | `vxlan.flood` 场景 |
| 数据平面学习 | 远端 VTEP 学习内层源 MAC → 外层源 VTEP | RFC 7348 §4.1 | `handleVxlanFrame` / 场景 |
| MTU | VTEP MUST NOT fragment VXLAN packets；中间路由器可分片；目的 VTEP MAY 静默丢弃分片；建议 PMTUD | RFC 7348 §4.3 | `vxlan.mtu` 场景（drop） |
| EVPN 封装 AFI/SAFI | AFI=25 (L2VPN)、SAFI=70 (EVPN) | RFC 7432 §5/§7 | 场景讲解 |
| EVPN 路由类型 | 1 Ethernet A-D、2 MAC/IP Advertisement、3 Inclusive Multicast Ethernet Tag、4 Ethernet Segment | RFC 7432 §7 | `messageTypes` / `evpn.rib` |
| EVPN 类型 5 | 5 IP Prefix（RFC 9136 §3 / §4 定义，不在 RFC 7432 内） | RFC 9136 §3 | `messageTypes` 标注 `RFC 9136 §3` |
| EVPN MAC/IP 广告 | Type 2 字段/流程；MAC Mobility 用扩展社区，MAC 迁移序列号比较新旧 | RFC 7432 §7.2 / §7.7 | `evpn.mac-ip-learning` / `evpn.migrate` |

## 3. 状态名核对

- **TCP**：`CLOSED, LISTEN, SYN_SENT, SYN_RCVD, ESTABLISHED, FIN_WAIT_1, FIN_WAIT_2, CLOSE_WAIT, CLOSING, LAST_ACK, TIME_WAIT` — RFC 9293 §3.3.2 Figure 5 / 术语表。
- **OSPF 邻居**：`Down, Init, 2-Way, ExStart, Exchange, Loading, Full` — RFC 2328 §10.1。
- **BGP**：`Idle, Connect, Active, OpenSent, OpenConfirm, Established` — RFC 4271 §8.2.2。
- **STP/RSTP 端口状态与角色**：802.1D：Blocking / Listening / Learning / Forwarding / Disabled；RSTP：Discarding / Learning / Forwarding；角色 Root / Designated / Alternate / Backup / Edge — IEEE 802.1D/802.1w。
- **LACP**：标准为状态位（Activity/Timeout/Aggregation/Sync/Collecting/Distributing），界面中的 Detached/Negotiating/Attached/Forwarding 标为教学抽象，不冒充标准状态名。

## 4. 自动化核对

- `src/engine/defs.ts: fieldsBitSum` 与 `validateProtocolDefinitions()` 校验每个协议的字段位宽合计 = `headerBits`、字段 id 唯一、每条 `rfc` 非空且格式合法、状态机状态可达且无死状态。
- `tests/engine/constants.test.ts` 对 ARP/IPv4/ICMP/IPv6/TCP/UDP/OSPF/BGP/VXLAN/EVPN/DHCP/STP/LACP 的关键数值逐项断言。
- `tests/engine/protocols.test.ts` 覆盖协议行为回归（STP 环路保护/阻塞端口/链式 SPF、IPv4 分片重组与 DF→ICMP、BGP 撤销传播、OSPF/OSPFv3 长度与校验和、Ethernet FCS 等）。
- `tests/content/content.test.ts` 校验全部场景双语、出处格式、引用可解析、无占位符、参数/故障重跑、时间线确定性。
- `bun run validate` 打印 0 errors / 0 warnings。

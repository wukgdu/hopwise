# Hopwise（逐跳）

**来学网络吧！把协议、报文和逐跳转发做成可播放、可动手实验的可视化时间线。**

面向理论学习的网络协议可视化学习工具：把报文结构、逐跳转发、路由收敛等过程拆开、慢放、逐步讲清楚，并允许改参数、注入故障观察协议反应。

- 需求唯一来源：[`docs/hopwise-requirements.md`](docs/hopwise-requirements.md)
- RFC 原文索引与下载：[`docs/rfcs/`](docs/rfcs/README.md)（`bun run rfcs:download` 串行按需下载，默认间隔 300ms，txt 已 `.gitignore`）
- 数值核对与 RFC 冲突回报：[`docs/RFC-CHECK.md`](docs/RFC-CHECK.md)
- AI 维护指南：[`AGENTS.md`](AGENTS.md)
- 实现/交互注意事项汇总：[`docs/NOTES.md`](docs/NOTES.md)

## GitHub Pages 部署

仓库已包含 GitHub Actions 工作流 `.github/workflows/deploy.yml`：推送 `main` 分支后自动执行测试、内容校验、`bun run build`，并把 `dist/` 发布为 GitHub Pages 项目站点：

- 地址：`https://wukgdu.github.io/hopwise/`
- 首次使用需在 GitHub 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**
- Vite 的 `base: './'` 使用相对资源路径，项目名子路径下可直接加载；路由为 hash 路由，无需额外的 404 fallback 配置

## 快速开始

```bash
bun install
bun run dev          # 开发服务器 http://127.0.0.1:5173
bun test             # 引擎、协议行为、内容校验、确定性测试
bun run validate     # 内容校验
bun run build        # 静态站点 -> dist/
bun run build:single # 单文件 HTML -> dist-single/index.html
```

> 本环境没有全局 `bunx` 命令，`dev` 脚本等价写作 `bun --bun x vite`；`bun install`、`bun test`、`bun run ...` 均可用。按后续要求不再生成 Bun 可执行程序（已移除 `build:exe`、`server.ts`、`gen-assets.ts` 与生成物）。

技术栈：Solid 2（`solid-js@^2.0.0`、`@solidjs/web@^2.0.0`）+ Kobalte 2（`@kobalte/core@^2.0.0`）+ Tailwind CSS 4 + Vite + Bun + 严格 TypeScript。

## 已实现内容

- **18 个章节、44 个可播放场景**（主线 15 章 + 独立 OSPFv3、RIP/RIPv2、IS-IS 章节；每章均有四件套定义与场景）：
  - L2：Ethernet、VLAN、STP/RSTP、LACP（可选）
  - L3：ARP、IPv4、ICMP、IPv6、DHCP（可选）
  - L4：UDP、TCP
  - 路由：OSPFv2、OSPFv3（可选独立章节，RFC 5340）、BGP、RIP/RIPv2（可选扩展，RFC 1058/2453）、IS-IS（可选扩展，RFC 1142/1195）
  - 隧道与数据中心：VXLAN、EVPN
- **事件驱动仿真内核**（`src/engine/`）：纯 TS、无 DOM/Solid 依赖；离散事件调度、确定性带种子 PRNG、各协议报文构造/校验和/表操作/状态机/定时器、事件时间线 `stateAt(t)` 与每 50 事件快照缓存。
- **界面**：
  - 顶部栏：目录折叠、面包屑、语言、主题
  - 左侧三级目录（分组 → 章节 → 场景，按章懒加载）、实验参数（Kobalte Slider/Switch）、故障注入（Kobalte Switch）
  - 中央 SVG 舞台：节点类型形状、链路 up/down、逐帧报文运动/泛洪/丢弃、VXLAN 双层块、悬停与点击高亮、图例；支持鼠标拖拽平移、滚轮以指针为中心缩放（35%–400%）与适应窗口重置
  - 可拖拽抽屉（Kobalte Tabs）：报文检查器（32-bit 位级布局、多层嵌套、VXLAN 斜纹/虚线框、字段悬浮浮动 tooltip 与点击锁定、hex dump）、表视图、状态机图
  - 右侧讲解栏：步骤计数、富文本轻量标记引用、术语悬停（Kobalte Tooltip，中文模式）、看点、可折叠 notes、上一步/下一步
  - 底部时间轴：播放/暂停、上一/下一事件、拖动 scrub、倍速 0.25×–4×、上/下一步讲解、事件刻度形状/颜色、步骤标记
  - 快捷键：Space、←/→、Shift+←/→、Home/End、1/2/3 抽屉标签、4 折叠抽屉、L 语言、Esc 清除高亮（输入框聚焦时禁用）
  - 浅色/深色主题（默认跟随系统，记忆 localStorage）、中英整页切换（记忆 localStorage）
- **联动规则**：单步/拖动/倍速/事件跳转全部读取同一 `stateAt(t)`；点击报文/字段/表行/看点/状态机在舞台、抽屉、讲解间同步高亮；高亮互斥且 Esc/空白清除；单步时若步骤指定 `drawer` 自动切标签。

## 数值核对与 RFC 冲突回报

所有被引用 RFC 原文可通过 `bun run rfcs:download` 下载到 `docs/rfcs/`（`*.txt` 已通过 `.gitignore` 排除，不随仓库分发；仓库仅保留索引 README），详细逐条核对表见 `docs/RFC-CHECK.md`。**与需求文档冲突/需回报的点摘要**：

1. **EVPN Type 5**：需求把 EVPN 路由类型 1–5 都归到 RFC 7432；RFC 7432 §7 实际只定义类型 1–4，**类型 5（IP Prefix route）由 RFC 9136 §3 定义**。以 RFC 为准并标注 RFC 9136 §3。
2. **BGP 选路顺序**：需求注称“RFC 4271 在 IGP 开销到 NEXT_HOP 之后不再规定，最小 Router ID/邻居地址属厂商实践”；**RFC 4271 §9.1.2.2 明确规定了 f) 最小 BGP Identifier 与 g) 最小邻居地址**，只有“最老路由”等更后续平局规则才是实现/厂商行为。实现按 RFC 4271 §9.1.2.2 a)–g) 逐条比较并可视化淘汰原因。
3. **快捷键 1–4 vs 三个抽屉标签**：需求 §8.2.4 只定义三个标签（报文检查器/表视图/状态机），§8.4 却写 1–4 切换标签，文档自相矛盾。不擅自扩范围增加第四标签：1/2/3 切换三标签，4 映射为折叠/展开抽屉。
4. **IPv4 DSCP/ECN 出处**：字段划分来自 RFC 2474 §3 / RFC 3168 §5（原 RFC 791 ToS 8 位），非 RFC 791 冲突，已标注正确出处。
5. **OSPF 定时器**：RFC 2328 §C.3 只给 LAN 示例 Hello=10s 并建议 Dead 为 Hello 倍数（如 4 倍=40s），不是强制“默认值”；场景默认 10/40 并注明 40s 为常见厂商默认。接口 cost 16 位无符号（Router-LSA metric）；参考带宽/100Mbit/s 属厂商实践。
6. **MAC/ARP 老化默认 300s**：IEEE 802.3 / RFC 826 不规定统一数值，已注明厂商常见默认。
7. **VXLAN 封装 50 字节**：由 RFC 7348 §5 头部长度 14+20+8+8 推导（RFC 原文未直接打印“50”），实现并注明推导。
8. **IS-IS 封装简化**：真实 IS-IS 位于 IEEE 802.3 LLC（ISO-SAP 0xFE）之上，而非 Ethernet II EtherType；演示模型无 LLC 层，帧的 EtherType 字段置 0 占位并已在场景 notes/`docs/RFC-CHECK.md` 说明；PDU 类型、首部字段、常量与 TLV 按 RFC 1142/1195 核对。
9. **IEEE 标准文本**：802.3 / 802.1Q / 802.1D / 802.1AX / 802.1AB 受版权保护未随仓库分发（`docs/rfcs/README.md` 只列 RFC 索引，原文按需下载），数值按标准公开定义实现并标标准号；LACP 端口状态机明确标为教学抽象（标准用状态位）。

## 目录结构

```
hopwise/
  index.html
  vite.config.ts
  package.json
  bun.lock
  AGENTS.md                    # AI 维护指南
  README.md
  docs/
    hopwise-requirements.md    # 需求文档（未改）
    RFC-CHECK.md               # RFC/标准数值核对与冲突回报
    rfcs/README.md             # RFC 索引（原文 rfc*.txt 不入库，用 scripts/download-rfcs.ts 按需下载）
  scripts/
    validate-content.ts        # 内容校验
    download-rfcs.ts           # 串行下载 RFC 原文（默认间隔 300ms，限流重试）
    build-single.ts            # 单文件 HTML 构建
  src/
    main.tsx
    app/                       # App.tsx, store.ts（状态/播放/路由/高亮）
    engine/                    # 纯 TS 仿真内核
      types.ts defs.ts packet.ts tables.ts timeline.ts sim.ts rng.ts validate.ts
      protocols/               # ethernet/vlan/arp/ipv4/icmp/ipv6/udp/tcp/dhcp/stp/lacp/ospf/bgp/vxlan/evpn
    player/                    # 播放控制逻辑在 app/store.ts（需求建议目录保留说明）
    stage/                     # Stage.tsx（SVG 舞台）
    panels/
      catalog/                 # 目录、参数、故障
      explain/                 # 讲解栏、富文本、术语 Tooltip
      drawer/                  # Inspector, TablesPanel, FsmPanel, Drawer
      timeline/                # 底部时间轴
    content/                   # 按章场景（懒加载）+ catalog.ts + schema.ts；含 rt.rip/ rt.isis/ 可选扩展章
    i18n/                      # glossary.ts, dict.ts, lang.ts, labels.ts
    styles/                    # tokens.css, tailwind.css
  tests/
    engine/                    # 常量/报文/时间线/协议行为测试
    content/                   # 内容校验、确定性测试
```

## 实现注意事项（已记录）

- **尺寸不变**：全局 `*, *::before, *::after { box-sizing: border-box; }`；报文检查器字段块固定高度 `26px`，hover/active 只改颜色、底色透明度与内阴影（`inset box-shadow`），不改变 border 宽度或元素尺寸。
- **hover 高亮同色系**：字段块边框使用所属协议层颜色（`--field-color`），hover 仅在同色系上加深/加内嵌描边并叠加 12% 同色底，不会跳到无关的主色；选中（active）才用 `--primary`。
- **Tooltip 位置**：讲解栏术语使用 Kobalte Tooltip 且 `placement="bottom"`（悬停在元素下方）；报文检查器字段 hover 使用跟随指针的 fixed 浮动 tooltip（自动避开视口右侧/底部，必要时翻到指针上方），不再统一显示在面板顶部；锁定字段详情才显示在检查器顶部信息区。
- **滚动**：所有可调整高度的面板都带滚动并保持 `min-height: 0`：左侧目录/参数/故障面板、讲解正文/看点/notes、抽屉内容、表格、状态机实例列表、bit 位图横滚、hex dump 等；抽屉 Tabs 根节点 `.drawer-tabs` 设为 flex 列容器以保证内容区受高度约束后滚动。
- **侧栏折叠**：`App` 的主网格列宽随 `sidebarCollapsed()` 在 `56px` 与 `248px` 间切换，折叠后舞台与抽屉真正占用释放出的宽度。
- **滑块对齐**：Kobalte Slider 滑块通过 `top: 50%; margin-top: -7px` 与 4px 轨道中心对齐，thumb 的 Kobalte 内联 `translateX(-50%)` 保留。
- **术语富文本与字段信息**：修复 `[[term:...]]` 游标遗漏导致的 raw 文本泄漏；鼠标悬浮字段 tooltip 与点击高亮共用信息，不再在检查器顶部重复展示字段详情。
- **顶栏关于弹窗**：主题切换右侧有“关于/About”按钮，弹窗简介 Hopwise 并提供项目地址 `github.com/wukgdu/hopwise` 链接。
- **顶栏图例弹窗**：语言切换左侧有“图例/Legend”按钮，Kobalte Dialog 展示全部标识图例（节点/链路/报文/VXLAN/字段/表行/时间轴/状态机/协议层），支持滚动与中英双语。
- **选中项无左侧边框**：目录中选中的场景仅用浅主色背景，不加左侧 border/inset 色条。
- **状态机图拖动/缩放**：状态机画布同样支持拖动平移、滚轮以指针为中心缩放、缩放工具条与适应重置，点击状态/迁移仍可查看详情。
- **空白区拖动与元素点击**：舞台和状态机画布只在空白区域拖动平移；节点、链路、报文、状态、迁移线不启动平移，保持可点击。缩放百分比徽标与 ± 按钮同高居中对齐。
- **舞台拖动/缩放**：SVG 使用外层 `<g transform="translate(pan) scale(zoom)">`；指针拖动平移（移动超过 3px 才视为拖动，避免误触发点击高亮），滚轮以指针为中心缩放（0.35–4×），工具栏提供 `－ / 百分比 / ＋ / ⤢适应`；切换场景自动重置视图。
- **IS-IS 演示简化**：EtherType 置 0 占位（真实为 LLC ISO-SAP 0xFE）；`holdingTime=30s` 与链路度量 `10` 为演示示例值，非 RFC 强制默认；`isisConstants` 中 MaxLinkMetric=63、MaxPathMetric=1023、MaxAge=1200、ZeroAgeLifetime=60、ReceiveLSPBufferSize=1492、AllL1ISs/AllL2ISs/ISO-SAP 均按 RFC 1142 常量表。
- **OSPFv3 可选独立章节**：`rt.ospfv3` 章节，含 4 个场景：`ospf.v3-neighbor` 邻居建立、`ospf.v3-dr` DR/BDR 选举（非抢占）、`ospf.v3-flood-spf` LSA 泛洪与 IPv6 SPF 路由、`ospf.v3-converge` 链路故障重收敛；覆盖 IPv6 Next Header 89、16 字节 OSPFv3 首部、Hello 36 字节固定部分、LS Type 0x2001/0x2002/0x2003/0x2004/0x4005/0x2007/0x0008/0x2009，RFC 5340，不再挂在 OSPFv2 章节下。
- **RIP/RIPv2 可选扩展**：UDP 520、4 字节首部、20 字节 RTE（RIPv1 无掩码/RIPv2 含 Route Tag/Subnet Mask/Next Hop）、metric 1–15 与 infinity=16、30/180/120s 定时器、RIPv2 组播 224.0.0.9 与认证 AFI 0xFFFF simple password type 2（RFC 1058/2453）。

## 内容生产流程

内容全部为数据文件（`src/content/<chapter>/scenarios.ts`），按章动态 import 懒加载（目录元数据在 `content/catalog.ts`；首屏只加载第一章内容，其余按需加载）。新增/修改内容：

1. 字段表、报文类型表、状态机、路径属性等常量统一放 `src/engine/defs.ts`，每条标注 RFC/标准出处；新增数值先用 `bun run rfcs:download` 下载/更新 `docs/rfcs/` 原文核对并更新 `docs/RFC-CHECK.md`（原文 txt 已 gitignore，不随仓库提交）。
2. 在对应章节文件写场景（拓扑、参数 `ParamSpec`、故障 `FaultSpec`、剧本 `ScriptAction[]`、讲解 `ExplainStep[]`、`rfcRefs`）。讲解正文只使用需求 §7.4 轻量 `[[term/field/row/state/node/link/packet:...]]` 标记（另支持 `[[param:id]]`/`[[mtu:link]]`/`[[fragmax:link]]` 动态数值），渲染器自写，不引入 Markdown/HTML。
3. 术语统一在 `src/i18n/glossary.ts`（单一数据源）；所有 `Localized` 的 `zh`/`en` 必须非空。
4. 运行 `bun run validate` 与 `bun test`：校验字段位宽合计、引用解析、bind/focus 解析、双语完整、出处格式、参数/故障重跑、时间线确定性。

## 测试与验收

- `bun test`：协议常量与数值断言（字段位宽、类型号、端口、定时器、选路顺序）、校验和/TTL/分片、LPM、时间线 fold/快照/seek、各类协议场景行为（以太网/VLAN/STP/LACP、ARP、IPv4/ICMP/IPv6/DHCP、UDP/TCP、OSPF、BGP、VXLAN/EVPN）、全部 44 场景两次运行完全一致、全部内容校验。
- `bun run validate`：当前输出 `0 errors, 0 warnings`。
- `bun run build`、`bun run build:single` 均跑通；按后续要求不再构建/生成 Bun 可执行程序。

### 里程碑清单（§17）

- **M0 脚手架与引擎骨架**：Vite + Solid 2 + Tailwind + Kobalte；引擎事件/时间线/stateAt/快照；播放控制；空舞台起步；主题与语言；静态站点 + 单文件 HTML 出口（按后续要求不再生成可执行程序）。通过。
- **M1 首个垂直切片 ARP + IPv4/ICMP**：Ethernet/ARP/IPv4/ICMP 引擎；MAC/ARP/路由表；位级检查器（含嵌套基础）；讲解与看点；`arp.request-reply`、`arp.gateway`、`ipv4.hop-by-hop`、`icmp.ping` 等场景；单测覆盖 TTL 递减/校验和重算/LPM/Echo。通过。
- **M2 二层补齐**：Ethernet/VLAN 完整章节场景；STP/RSTP 根桥/角色/状态/收敛；LACP（含成员加入退出）；MAC 学习/老化/泛洪/VLAN 标签处理有测试。通过。
- **M3 传输层与 L3 扩展**：UDP；TCP 握手/挥手（2×MSL）/重传/拥塞控制/RST；IPv6 ND/SLAAC/逐跳；DHCP DORA/续租/中继。通过。
- **M4 OSPF**：邻居 FSM、DR/BDR 非抢占、LSA 泛洪/SPF、路由表、断链收敛；邻居表/LSDB/路由表。通过。
- **M5 BGP**：会话建连、OPEN/UPDATE/NOTIFICATION、路径属性、逐条选路淘汰原因、IBGP 水平分割、路由反射、策略修改、撤销；邻居表/Adj-RIB-In/Loc-RIB/Adj-RIB-Out。通过。
- **M6 VXLAN/EVPN**：VXLAN 嵌套封装/50 字节开销/4789/泛洪学习/MTU 丢包；EVPN Type 2/Type 5 出处修正、控制平面学习、已知单播、主机迁移。通过。
- **M7 打包打磨**：静态站点与单文件 HTML 出口、内容校验全绿、README/AGENTS/RFC 存档与核对记录、桌面布局与可滚动面板。通过（Bun 可执行程序已按后续要求移除）。

### 其他说明 / 已知取舍

- **单文件 HTML**：需求给出的 `bun build --compile --target=browser ./dist/index.html --outdir=dist-single` 不适用于浏览器单文件产物；按 §15.1 允许的 fallback 采用 Vite 内联插件方案（`scripts/build-single.ts` + `vite.config.ts` 的 `hopwise-single-inline`，同时 `inlineDynamicImports`/关闭 CSS 拆分），产出 `dist-single/index.html`，已实测可生成。
- **路由**：采用 hash 路由 `#/<chapter>/<scenario>`（静态托管的根/子路径和单文件双击打开均可用），启动/切换场景同步 URL；按后续要求不再提供 Bun 可执行服务器。
- **可选/暂未做**：时间线对比开关（§19 建议 M7 可选，已移除未使用的 `previousTimeline` 缓存）；PNG/PDF 导出（§19 建议不做）；参数持久化（按 §19 建议只持久化语言/主题）；不内联字体；无后端；真实 pcap/hex 导入不做（§2.2 Out of Scope）。
- **性能**：首屏内容分章懒加载，主包约 174 kB gzip（约 537 kB raw），单章场景 chunk 约 2–10 kB gzip；`stateAt` 使用持久化增量折叠与按需检查点（不整表深拷贝）；舞台只使用 SVG 与 transform/opacity。场景时长可能因协议真实定时器较长（TCP 2MSL 240s、OSPF Dead 40s、MAC 老化 300s），可用步骤跳转/拖动/倍速；不为此篡改协议默认值。

# Hopwise（逐跳）— 网络协议可视化学习工具需求文档

> 版本：v1.1（2026-12-20）
> 项目名：**Hopwise**（中文名：**逐跳**）；包名与可执行文件名：`hopwise`
> 状态：讨论定稿，待实现
> 本文件是唯一需求来源。实现过程中若发现与 RFC 原文冲突，**以 RFC 为准**，并在交付说明中指出冲突点；若发现本文件自相矛盾或遗漏，**先回报再改**，不要自行扩大范围。

---

## 0. 文档说明

### 0.1 阅读顺序建议

| 角色 | 必读章节 |
|---|---|
| 架构 / 引擎实现 | 1、2、3、4、5、6、12、13、17 |
| 前端 / UI 实现 | 3、4、8、9、10、14 |
| 内容生产 | 7、9、11、附录 A/B/C |
| 打包 / 交付 | 3、15、16、17 |

### 0.2 术语约定

- **场景（Scenario）**：一个可播放、可交互的协议演示单元，包含拓扑、配置、初始剧本、讲解步骤。
- **事件时间线（Timeline）**：仿真内核产出的不可变事件序列，是所有面板的唯一状态来源。
- **舞台（Stage）**：拓扑与报文运动的 SVG 主视图。
- **抽屉（Drawer）**：舞台下方可拖拽调比例的面板，含报文检查器 / 表视图 / 状态机三个标签。
- **看点（Focus）**：讲解中可点击的引用，点击后其他面板同步高亮对应对象。
- **位级视图**：按 bit 布局绘制的报文头部图。

---

## 1. 项目概述

### 1.1 一句话定位

一个面向**理论学习**的网络协议讲解与可视化工具：把报文结构、逐跳转发、路由协议收敛等过程拆开、慢放、逐步讲清楚，并允许用户改参数、注入故障观察协议反应。

### 1.2 背景与差异化

现有网络模拟器（GNS3、EVE-NG、Cisco Packet Tracer 等）强在**拓扑搭建**与**真机系统模拟**，适合动手实验，但不适合"看懂一个协议每一步在干什么"：

- 它们展示的是结果（路由表收敛了），不展示过程（为什么收敛成这样）。
- 报文内部字段、状态机迁移、选路比较等细节基本不可见。
- 无法慢放、单步、拖动回放任意时刻。

本工具补的就是这一块：**过程可视化 + 逐步讲解 + 字段级细节 + 可交互的故障实验**。

### 1.3 目标用户

- 学习计算机网络课程的学生（配合教材/RFC）。
- 准备认证考试或工作中需要补协议原理的网络工程师。
- 讲协议课的老师（可当演示素材）。

### 1.4 核心设计原则

1. **同一事件驱动所有面板**。舞台、讲解、报文检查器、表视图、状态机永远显示同一时刻的状态。
2. **过程优先于结果**。宁可把一个过程画清楚，也不追求"看起来像真设备"。
3. **细节可下钻**。任何报文可点到字段，任何表可点到行，任何状态可看到进入条件。
4. **内容有出处**。讲解中的关键事实标注 RFC 号 + 章节，便于核对。
5. **理论正确优先于视觉花哨**。协议行为由测试固定，动画只是被测行为的可视化。

---

## 2. 范围

### 2.1 必做（In Scope）

- 纯 Web 应用，桌面宽屏（≥1280px）优先。
- 二层、三层、路由、隧道类协议的讲解动画与可交互实验。
- 事件时间线 + 播放控制（播放 / 暂停 / 单步 / 拖动 / 倍速）。
- 报文位级检查器（支持多层嵌套封装）。
- 表视图（MAC / ARP / 路由 / 邻居 / LSDB / RIB / BGP 表等）。
- 状态机视图。
- 中英双语（整页切换 + 中文模式术语悬停对照）。
- 可调参数与故障注入（沙盒式实验）。
- 三条交付出口：静态站点、单文件 HTML、单文件可执行程序。

### 2.2 明确不做（Out of Scope）

| 不做 | 原因 |
|---|---|
| 关卡、闯关、题库、积分、排行榜、成就 | 用户明确排除；不做游戏化 |
| 账号体系、学习进度、错题记录 | 无后端需求；内容随前端分发 |
| 真实报文解析（pcap 导入、hex 粘贴、抓包） | 第一阶段不做；因此后端基本可省略 |
| 拓扑编辑器（拖节点、连线、删节点） | 场景预置 + 参数/故障可调已足够 |
| 真实设备/容器接入（containerlab、netns 等） | 定位是理论学习，不是实验平台 |
| 窄屏 / 移动端适配 | 位级图与多面板在窄屏难以使用；先做桌面 |
| 用户生成内容、评论、分享社区 | 无后端 |
| 服务端渲染（SSR） | 纯客户端应用即可 |

### 2.3 后端说明

第一阶段**不写后端**。原规划中的 Go + Gin 仅保留为"未来若需要 pcap 解析或内容管理时"的可选方向，当前实现不包含任何服务端逻辑；内容以数据文件形式随前端打包。

---

## 3. 技术栈与工具链

### 3.1 选型

| 层 | 选型 | 备注 |
|---|---|---|
| UI 框架 | SolidJS 2（`solid-js@^2.0.0`、`@solidjs/web@^2.0.0`） | Solid 2.0 已正式发布；细粒度响应式适合大量运动元素 |
| 无障碍原语 | Kobalte 2（`@kobalte/core@^2.0.0`） | 为 Solid 2 而建；用于 Tabs、Tooltip、Dialog、Slider、Menu、Switch 等 |
| 样式 | Tailwind CSS | 主题走 CSS 变量（见第 10 章） |
| 构建 / 开发服务器 | Vite + 官方 `@solidjs/vite-plugin` | **注意**：旧包名 `vite-plugin-solid` 已迁移为 `@solidjs/vite-plugin`；Solid 2 的编译器工具链（Rust/Oxc）默认挂在该插件上 |
| 运行时 / 包管理 / 测试 | Bun | `bun install`、`bun test`、`bunx --bun vite` |
| 打包为可执行程序 | `bun build --compile` + `Bun.serve` | 见第 15 章 |
| 路由 | `@solidjs/router` 2.x（可选） | 场景数量多时按章懒加载 |
| 语言 | TypeScript（strict） | 引擎层不得依赖 DOM / Solid |

https://www.solidjs.com/llms.txt

https://kobalte.dev/llms.txt

### 3.2 Solid 2 相关注意事项（实现者必读）

- 导入路径从 `solid-js/web` 变为 `@solidjs/web`。
- Solid 2 的异步、资源、Action 模型与 1.x 差异很大；网络上大量示例仍是 1.x 写法，**不要照抄 1.x 代码**。写之前先看官方 2.0 文档与迁移指南。
- 生态中第三方图/动画库对 Solid 2 的支持参差不齐：**图形与动画核心自己写**，不要引入重量级第三方绘图库。
- 组件库只用 Kobalte 提供无障碍原语，不拿它做图形。

### 3.3 工具链约定

- 包管理统一用 Bun（`bun.lock` 提交仓库）。
- 测试统一用 `bun test`（引擎与内容校验），前端组件测试可选。
- 脚本统一用 Bun 执行（`scripts/*.ts`）。
- 不引入 ESLint/Prettier 之外的重型工具；格式统一即可。

---

## 4. 架构

### 4.1 分层

```
┌──────────────────────────────────────────────────────────────┐
│ 浏览器 · Solid 2 + Tailwind + Kobalte                          │
│  ┌────────────┐ ┌────────────┐ ┌──────────────┐ ┌───────────┐ │
│  │ 拓扑舞台   │ │ 播放控制器 │ │ 报文检查器   │ │ 讲解栏    │ │
│  │ (SVG)      │ │            │ │ / 表 / 状态机│ │           │ │
│  └────────────┘ └────────────┘ └──────────────┘ └───────────┘ │
│                      ↑ 只读渲染                ↑ 只读渲染      │
├──────────────────────────────────────────────────────────────┤
│ 协议仿真内核（TypeScript，无 DOM / 无 Solid 依赖）             │
│   协议状态机 + 报文构造/解析 + 表操作 → 不可变事件时间线        │
│   stateAt(t) = fold(events ≤ t)                               │
└──────────────────────────────────────────────────────────────┘
```

**硬性约束**：

1. 仿真内核**只产出事件**，不直接操作 UI，也不持有任何 DOM/Solid 引用。
2. UI 层**只读**时间线与派生状态，不允许在 UI 层"补逻辑"（例如在组件里手算路由表）。
3. 所有面板的状态都来自同一个 `stateAt(t)`，不允许各面板自己维护一份会漂移的状态。
4. 内容（场景、讲解、字段表、术语）以**数据**形式存在，组件里不写协议常量。

### 4.2 仿真放在前端的原因

教学动画必须能暂停、单步、拖动时间轴、倍速、回到任意时刻。把仿真建模成"事件时间线"后，这些能力几乎免费；反之若仿真在服务端逐帧推送，单步与 seek 需要服务端快照，交互延迟也更高。

### 4.3 渲染技术选择

- **先 SVG**：拓扑节点、链路、报文小方块、字段高亮全部用 SVG（声明式、易做 hover/点击/无障碍、可用 CSS 动画）。
- 动画只使用 `transform` / `opacity`（以及必要的 `stroke-dashoffset`），用 `requestAnimationFrame` 驱动位置插值。
- 只有当同屏运动报文数量达到数百以上、SVG 明显掉帧时，才考虑在 SVG 拓扑之上叠一层 Canvas 专门画报文。**不要一开始就上 Canvas/WebGL**。

---

## 5. 核心数据模型

> 以下为建议的类型骨架，字段可增补，但**语义不可改变**。所有类型放在 `src/engine/` 下，纯 TypeScript。

### 5.1 基础类型

```ts
export type NodeId = string;
export type LinkId = string;
export type IfaceId = string;
export type PacketId = string;
export type StepId = string;
export type EventId = string;
export type SimTime = number;            // 逻辑时间，单位毫秒
export type Lang = 'zh' | 'en';
export type Localized<T = string> = { zh: T; en: T };
```

### 5.2 报文模型（多层封装栈）

```ts
export type ProtoId =
  | 'ethernet' | 'vlan' | 'arp' | 'ipv4' | 'ipv6' | 'icmp' | 'icmpv6'
  | 'udp' | 'tcp' | 'dhcp' | 'ospf' | 'bgp' | 'vxlan' | 'bpdu' | 'lacp';

export interface Packet {
  id: PacketId;
  layers: Layer[];              // 自外向内；layers[0] 为最外层
}

export interface Layer {
  proto: ProtoId;
  fields: Field[];              // 顺序必须与位布局一致
  payload: Layer | null;        // 嵌套的内层（VXLAN 内层帧等）
  bitOffset: number;            // 该层在整包中的起始 bit
  bitLength: number;
}

export interface Field {
  id: string;                   // 例：'ipv4.ttl'
  name: Localized;              // 字段名（中文可给解释性译名，英文保留原文）
  bits: number;                 // 位宽
  value: number | string;       // 原始值
  display: string;              // 展示值，例：'0x40'、'10.0.0.1'、'64'
  desc: Localized;              // 含义说明
  rfc: string;                  // 出处，例：'RFC 791 §3.1'
  computed?: boolean;           // 由内核计算得出（如校验和）
}
```

**要求**：

- 字段表由协议常量表生成，不在场景里手写位宽。
- 校验和、TTL 递减、分片偏移等**必须由内核真实计算**，不允许写死展示值。
- 嵌套封装（VXLAN 包裹内层以太网帧）必须能逐层展开；检查器默认展开到"当前步骤关注的那一层"。

### 5.3 节点模型

```ts
export type NodeKind = 'host' | 'switch' | 'router' | 'vtep';

export interface Node {
  id: NodeId;
  kind: NodeKind;
  label: string;                // 例：'R1'、'PC-A'（不翻译）
  x: number; y: number;         // 舞台坐标（设计坐标，SVG viewBox 内）
  ifaces: Iface[];
  tables: TableMap;             // 见 5.5
  machines: Record<string, StateMachineInstance>;  // 每协议状态机实例
}

export interface Iface {
  id: IfaceId;
  name: string;                 // 例：'Gi0/0'、'eth0'
  mac?: string;
  ip?: string;
  mask?: string;
  mtu: number;
  up: boolean;
  cost?: number;                // OSPF 接口 cost
  vlan?: { mode: 'access' | 'trunk'; access?: number; allowed?: number[]; native?: number };
}

export interface StateMachineInstance {
  proto: ProtoId;
  states: string[];             // 例：['Down','Init','2-Way','ExStart','Exchange','Loading','Full']
  current: string;
  history: Array<{ t: SimTime; from: string; to: string; reason: Localized; eventId: EventId }>;
}
```

### 5.4 链路模型

```ts
export interface Link {
  id: LinkId;
  a: { node: NodeId; iface: IfaceId };
  b: { node: NodeId; iface: IfaceId };
  layer: 'L2' | 'L3';
  up: boolean;
  delayMs: number;              // 传播/传输延迟，用于动画与时间线
  loss: number;                 // 丢包率 0..1（用带种子的 PRNG）
  mtu: number;                  // 链路 MTU（影响分片）
  cost?: number;                // 路由协议开销
}
```

### 5.5 表模型

```ts
export type TableKind =
  | 'mac'          // 交换机 MAC 地址表
  | 'arp'          // ARP 缓存
  | 'route'        // IP 路由表（RIB）
  | 'ospf.neighbor'// OSPF 邻居表
  | 'ospf.lsdb'    // 链路状态数据库
  | 'bgp.adjRibIn' // BGP Adj-RIB-In
  | 'bgp.locRib'   // BGP Loc-RIB
  | 'bgp.adjRibOut'// BGP Adj-RIB-Out
  | 'bgp.peer'     // BGP 邻居表
  | 'vxlan.vtep'   // VXLAN VTEP 表（远端 MAC → VTEP）
  | 'evpn.rib';    // EVPN 路由表

export interface TableMap { [K in TableKind]?: Table }

export interface Table {
  kind: TableKind;
  columns: Column[];
  rows: Row[];
}

export interface Column {
  id: string;
  name: Localized;
  width?: number;
  mono?: boolean;               // 等宽字体显示（地址、十六进制等）
}

export interface Row {
  id: string;                   // 稳定 id，例：'route:R1:10.0.0.0/8'
  cells: Record<string, string>;
  meta?: {
    source?: Localized;         // 来源说明（例：'OSPF 区域内'、'BGP 邻居 R2'）
    reason?: Localized;         // 为什么加进来 / 为什么被删
    rfc?: string;
    updatedAt: SimTime;
  };
}
```

**要求**：表项的增删改必须来自事件（`table.*`），并在讲解里可解释"为什么"。

### 5.6 事件与时间线

```ts
export type EventKind =
  | 'app.send'          // 上层触发（例：ping 发起）
  | 'app.recv'          // 上层收到
  | 'net.tx'            // 报文从接口发出
  | 'net.rx'            // 报文到达接口
  | 'net.flood'         // 泛洪（广播/未知单播/组播）
  | 'net.drop'          // 丢弃（MTU、TTL、ACL、链路 down、丢包）
  | 'net.link'          // 链路 up/down
  | 'table.insert' | 'table.update' | 'table.remove' | 'table.age'
  | 'proto.state'       // 状态机迁移
  | 'proto.timer'       // 定时器启动/到期
  | 'proto.decision'    // 决策过程（例：BGP 选路逐条比较）
  | 'explain.marker';   // 纯讲解锚点（无协议含义）

export interface SimEvent<T = unknown> {
  id: EventId;
  t: SimTime;
  kind: EventKind;
  node?: NodeId;
  iface?: IfaceId;
  link?: LinkId;
  packet?: PacketId;
  table?: { kind: TableKind; rowId?: string };
  data: T;                    // 各 kind 的载荷
  step?: StepId;              // 关联的讲解步骤
}

export interface Timeline {
  events: readonly SimEvent[];  // 按 t 升序、不可变
  duration: SimTime;
}
```

**确定性要求**：

- 内核不得使用 `Date.now()`、`Math.random()` 等非确定性来源；丢包等随机行为使用**带种子的 PRNG**（种子写入场景配置，保证同输入同输出）。
- 同一场景 + 同一参数 + 同一操作序列 → 事件时间线完全一致（可做快照测试）。
- 时间线一旦生成即不可变；参数变更 → 生成**新的**时间线（旧时间线可保留用于对比）。

### 5.7 状态派生与 seek

```ts
export interface SimState {
  t: SimTime;
  nodes: Record<NodeId, NodeState>;
  links: Record<LinkId, LinkState>;
  packets: Record<PacketId, PacketState>;   // 位置（在哪条链路上、进度）、是否已丢弃
}

export function stateAt(tl: Timeline, t: SimTime): SimState;
```

- `stateAt` 通过对 `events ≤ t` 做 fold 得到状态。
- 为保证 seek 性能，每 N 个事件（建议 50）缓存一次快照（见第 13 章）。
- 拖动时间轴 = 改变 `t` → 所有面板重新读取 `stateAt(t)`。

---

## 6. 仿真引擎

### 6.1 模块划分

| 模块 | 职责 |
|---|---|
| `engine/topology.ts` | 拓扑构建、接口/链路查询 |
| `engine/packet.ts` | 报文构造、封装/解封装、字段表生成、校验和计算 |
| `engine/tables/*` | 各类表的增删改查与匹配（最长前缀匹配、MAC 查表等） |
| `engine/protocols/*` | 各协议的状态机、报文收发处理、定时器 |
| `engine/sim.ts` | 调度器：事件队列、定时器、报文在链路上的传播 |
| `engine/timeline.ts` | 事件记录、时间线构建、`stateAt`、快照缓存 |
| `engine/rng.ts` | 带种子 PRNG |
| `engine/validate.ts` | 场景与内容校验（见第 12 章） |

### 6.2 调度模型

- 离散事件调度：事件队列按时间排序；报文在链路上的传播用 `delayMs` 建模（发出事件在 `t`，到达事件在 `t + delayMs`）。
- 定时器（Hello、Dead、Keepalive、Hold、STP 计时器、ARP 老化、TCP 重传等）统一由调度器管理，到期产生 `proto.timer` 事件。
- 协议处理函数必须是纯函数式风格：`onReceive(node, iface, packet, ctx) → Effect[]`（发出报文、改表、迁移状态、设定时器），由调度器统一落地为事件。

### 6.3 协议实现要求

每个协议至少实现四件套（内容与引擎共用同一份定义，见第 7 章）：

1. **字段表**：头部每个字段的 id、名称（双语）、位宽、含义、RFC 出处。
2. **报文类型表**：类型名、类型号/标识、用途、RFC 出处。
3. **状态迁移表**：状态集合、迁移条件、迁移时动作（发什么报文、启停什么定时器）、RFC 出处。
4. **关键流程**：能被场景脚本触发的完整流程（见第 11 章各章"关键流程"）。

### 6.4 二层与三层的显式区分

| | 二层（L2） | 三层（L3） |
|---|---|---|
| 寻址 | MAC | IP |
| 转发依据 | MAC 表查表；未知单播/广播在 VLAN 内泛洪 | 路由表最长前缀匹配 |
| 解析 | — | 需要 ARP/ND 解析下一跳 MAC |
| 隔离边界 | VLAN / 广播域 | 子网 / 区域 / AS |
| 引擎要求 | 交换机必须有 MAC 学习与老化 | 路由器必须有路由查找、TTL 递减、校验和重算 |

### 6.5 交互实验的实现方式

- 场景声明**可调参数**（`ParamSpec`）与**可注入故障**（`FaultSpec`）。
- 参数/故障变更 → 重新运行仿真 → 生成新时间线 → UI 切换到新时间线（保留旧时间线引用，可对比）。
- 故障类型至少包括：链路 down、接口 down、改 MTU、改 cost、改丢包率、改定时器值、修改 AS 号 / Router-ID / 优先级等协议参数。
- 重新仿真的耗时必须可控（单场景 ≤ 100ms 量级），保证参数拖动时体验流畅；必要时在 `requestIdleCallback`/worker 中运行。

---

## 7. 内容模型与内容生产

> 用户不写内容，全部内容由 AI 依据 RFC 与教材生成。**内容正确性是本项目最大的风险**，因此对内容结构与校验有强约束。

### 7.1 内容来源与版权

- **主要依据：RFC 原文**（可自由使用）。每条关键事实标注 `RFC 号 + §章节`。
- **教材仅作理解参考**：文字必须自行组织，**不得摘抄受版权保护的教材原文**。
- 数值（类型号、位宽、端口号、默认定时器、状态名）必须逐条对照 RFC 原文核对，不得凭记忆。
- 若 RFC 与厂商常见行为不一致（如默认定时器），两者都要写明并注明出处。

### 7.2 场景数据结构

```ts
export interface Scenario {
  id: string;                       // 例：'arp.request-reply'
  chapter: ChapterId;               // 例：'l2.arp'
  title: Localized;
  summary: Localized;
  difficulty?: 'basic' | 'standard' | 'deep';
  topology: { nodes: NodeSpec[]; links: LinkSpec[] };
  params: ParamSpec[];              // 可调参数
  faults: FaultSpec[];              // 可注入故障
  script: ScriptAction[];           // 初始剧本（讲解动画用）
  steps: ExplainStep[];             // 讲解步骤
  rfcRefs: string[];                // 例：['RFC 826', 'RFC 791 §3.1']
}

export interface ParamSpec {
  id: string;                       // 例：'link.R1-R2.cost'
  label: Localized;
  kind: 'number' | 'select' | 'boolean';
  min?: number; max?: number; step?: number;
  options?: Array<{ value: string; label: Localized }>;
  default: number | string | boolean;
  affects: string;                  // 影响说明（双语）
}

export interface FaultSpec {
  id: string;                       // 例：'link.R1-R2.down'
  label: Localized;
  kind: 'link-down' | 'iface-down' | 'mtu' | 'loss' | 'cost' | 'param';
  target: string;
  description: Localized;
}

export interface ScriptAction {
  at: SimTime | 'start';
  action: string;                   // 例：'ping'、'arp.request'、'link.down'
  args: Record<string, unknown>;
}
```

### 7.3 讲解步骤与看点

```ts
export interface ExplainStep {
  id: StepId;
  title: Localized;                 // 短标题（步骤条上显示）
  bind: { eventId?: EventId; eventKind?: EventKind; at?: SimTime };  // 绑定到事件
  body: Localized<string>;          // 富文本（见 7.4）
  focus: FocusRef[];                // 本步要让哪些对象高亮
  drawer?: 'inspector' | 'tables' | 'fsm';   // 本步建议抽屉切到哪个标签
  notes?: Localized<string>;        // 补充说明（折叠显示）
}

export type FocusRef =
  | { type: 'packet'; id: PacketId }
  | { type: 'field'; id: string }                 // 'ipv4.ttl'
  | { type: 'row'; table: TableKind; id: string } // 'route:R1:10.0.0.0/8'
  | { type: 'state'; machine: string; state: string }
  | { type: 'node'; id: NodeId }
  | { type: 'link'; id: LinkId }
  | { type: 'layer'; proto: ProtoId };
```

**要求**：

- 每个 step 必须能绑定到至少一个事件（`bind`），保证"单步 = 讲解前进一格 = 所有面板前进一格"。
- `focus` 中的每个引用必须能解析到实际对象（由校验测试保证）。
- 讲解文字要"讲为什么"，不只"讲发生了什么"。

### 7.4 富文本标记语法（轻量，不引入 MDX）

讲解正文使用轻量内联标记，渲染为可交互片段：

| 语法 | 含义 | 渲染 |
|---|---|---|
| `[[term:ospf.lsa]]` | 术语引用 | 中文模式：虚线下划线 + 悬停显示英文原文与出处；英文模式：普通文字 |
| `[[field:ipv4.ttl]]` | 字段引用 | 可点击 → 高亮该字段 |
| `[[row:route:R1:10.0.0.0/8]]` | 表项引用 | 可点击 → 抽屉切表视图并高亮该行 |
| `[[state:ospf.neighbor:Full]]` | 状态引用 | 可点击 → 抽屉切状态机并高亮该状态 |
| `[[node:R1]]` | 节点引用 | 可点击 → 舞台高亮节点 |
| `[[link:R1-R2]]` | 链路引用 | 可点击 → 舞台高亮链路 |
| `[[packet:p1]]` | 报文引用 | 可点击 → 抽屉切检查器并定位该报文 |

未加标记的普通文字按纯文本渲染。实现时不得引入 Markdown/HTML 渲染器（避免 XSS 与依赖）。

### 7.5 内容生产流程（交给内容 Agent）

1. 每个协议章先产出**四件套**（字段表 / 报文类型表 / 状态迁移表 / 关键流程），逐条标注 RFC 出处。
2. 再写场景：每个场景对应一个"关键流程"，包含拓扑、剧本、讲解步骤、可调参数、故障。
3. 提交前跑内容校验（见 12.3）：字段位宽合计、引用可解析、双语键完整、出处非空、状态迁移可达。
4. **高风险内容清单**（必须逐条对照 RFC 原文，不允许凭记忆）：

| 协议 | 高风险点 |
|---|---|
| ARP | HTYPE/PTYPE/HLEN/PLEN/OPER 位宽与取值；免费 ARP 与代理 ARP 的语义 |
| IPv4 | 头部各字段位宽与顺序；分片标志与偏移；TTL 递减与校验和重算 |
| ICMP | 类型号/代码号（Echo 8/0、目的不可达 3、Time Exceeded 11） |
| IPv6 | 头部字段与 Next Header 取值；ND 与 SLAAC 流程 |
| TCP | 标志位顺序（CWR/ECE/URG/ACK/PSH/RST/SYN/FIN）；序号与确认语义；TIME_WAIT = 2×MSL；拥塞控制阶段 |
| STP | BPDU 字段与长度；根桥选举；端口角色与状态；计时器 |
| OSPF | 头部 24 字节字段；报文类型号 1–5；邻居状态与迁移条件；DR/BDR 选举规则（非抢占）；LSA 类型 1/2/3/4/5/7；区域类型；cost 计算 |
| BGP | 报文类型号 1–5；OPEN/UPDATE 字段；路径属性类型码；**选路顺序**；IBGP/EBGP 差异；路由反射规则 |
| VXLAN | 头部 8 字节（Flags/Reserved/VNI/Reserved）；UDP 目的端口 4789；封装开销 50 字节；泛洪学习流程 |
| EVPN | 路由类型 1–5 的用途；MAC/IP 广告与控制平面学习 |

### 7.6 内容体量与懒加载

- 内容按章分文件存放（`src/content/<chapter>/*.ts`），通过动态 `import()` 懒加载。
- 首屏只加载目录与第一章内容；其余按需加载。
- 单章内容不进入主包，避免首屏包体过大。

---

## 8. 界面布局与交互

### 8.1 布局定稿（桌面宽屏，≥1280px）

```
┌────────────────────────────────────────────────────────────────────┐
│ 顶栏：目录折叠 · 章节标题 · 语言 · 主题                              │
├──────────┬───────────────────────────────┬─────────────────────────┤
│ 章节目录 │                               │ 讲解栏                  │
│ 协议/小节│        拓扑舞台（SVG）         │ 步骤 3/12               │
│          │                               │ 当前步骤文字            │
│          │                               │ 看点（可点击高亮）      │
│          ├══════════ 拖拽分隔条 ═════════┤                         │
│          │ 抽屉 Tabs：                    │ 上一步 / 下一步         │
│          │ 报文检查器 | 表视图 | 状态机   │                         │
│ 实验参数 │                               │                         │
│ 故障注入 │                               │                         │
├──────────┴───────────────────────────────┴─────────────────────────┤
│ 时间轴：⏮ ⏯ ⏭  ├──●──────┬────┬────┬───  播放/暂停/单步/倍速/拖动  │
└────────────────────────────────────────────────────────────────────┘
```

### 8.2 各区域规格

#### 8.2.1 顶栏

- 目录折叠/展开按钮。
- 当前章节与场景标题（面包屑：协议 › 小节 › 场景）。
- 语言切换（中文 / English）。
- 主题切换（浅色 / 深色）。
- 高度固定（建议 48px），不随内容变化。

#### 8.2.2 左侧目录（宽屏常驻，可折叠）

- 三级结构：协议 → 小节 → 场景。
- 当前场景高亮；已读标记**不做**（无进度体系）。
- 底部固定区域：**实验参数**与**故障注入**入口（Kobalte Dialog 或内联展开）。
- 折叠后变为图标栏，舞台获得更多宽度。

#### 8.2.3 拓扑舞台（SVG）

- 节点：按类型使用不同图标形状（主机/交换机/路由器/VTEP），本体中性色，标签不翻译（`R1`、`PC-A`）。
- 链路：实线表示 up，虚线表示 down；链路上方可显示 cost / 延迟 / VLAN 等小标签（可配置显示）。
- 报文：小方块（建议 16×10px），填充为最外层协议色（见 10.4），沿链路匀速运动；泛洪时复制多份。
- 节点旁可显示轻量提示（如"ARP 表新增 1 项"），点击节点在抽屉打开该节点的表视图。
- 支持 hover 高亮、点击选中；不做拖拽编辑。
- 舞台提供"适应窗口"与缩放（可选，优先级低）。

#### 8.2.4 抽屉（可拖拽调比例）

- 位于舞台下方，横跨中间列；与舞台之间有**拖拽分隔条**，默认半开。
- 三个标签（Kobalte Tabs）：**报文检查器** / **表视图** / **状态机**。
- 拖动时间轴或单步时，若当前步骤指定了 `drawer`，自动切换到对应标签。
- 可折叠为一条标签栏（仅显示标签）。

**报文检查器**：

- 位级画法：每行 32 位，字段块按位宽划分（使用 SVG 或 CSS Grid）。
- 嵌套封装：外层在下、内层在上（或外层包裹内层），可逐层展开/折叠；默认展开到当前步骤关注的层。
- 字段 hover：高亮该字段（描边 + 浅底），并显示提示（名称、位宽、取值、含义、RFC 出处）。
- 字段点击：锁定高亮，并让舞台高亮所属报文。
- 显示十六进制转储（可选，与位图并排或切换）。

**表视图**：

- 标签页或下拉选择表类型（MAC / ARP / 路由 / 邻居 / LSDB / Adj-RIB-In / Loc-RIB / Adj-RIB-Out / VTEP / EVPN）。
- 选择节点（默认当前事件相关节点）。
- 本次事件新增/修改/删除的行高亮（新增：primary 描边；删除：删除线 + danger 文字；修改：highlight 描边）。
- 行 hover：舞台高亮相关节点/链路；行展开显示"来源"与"为什么加进来/被删"。

**状态机**：

- 显示当前协议的状态图（节点=状态，边=迁移条件）。
- 当前状态描边高亮；已走过的路径加粗。
- 点击状态或边：显示进入条件、动作、RFC 出处。
- 多实例（多邻居、多端口）时用列表切换。

#### 8.2.5 右侧讲解栏

- 顶部：步骤计数（例：`步骤 3 / 12`）与步骤标题。
- 正文：当前步骤讲解（富文本渲染，见 7.4）。
- 看点：正文中可点击的引用（字段/表项/状态/节点/链路/报文），点击后舞台与抽屉同步高亮。
- 补充说明（`notes`）：折叠区域，放"为什么"与延伸阅读（RFC 出处）。
- 底部：上一步 / 下一步按钮。
- 讲解栏宽度固定（建议 360–420px），正文可滚动（仅此区域允许内部滚动）。

#### 8.2.6 底部时间轴（全宽）

- 左侧：播放控制（上一事件 / 播放-暂停 / 下一事件）。
- 中间：时间轴轨道，刻度为事件点（不同 `EventKind` 可用不同小形状），当前进度条与播放头。
- 右侧：倍速选择（0.25× / 0.5× / 1× / 2× / 4×）与"跳到上一步/下一步讲解"。
- 支持拖动播放头（scrub），拖动过程中所有面板实时跟随。

### 8.3 联动规则（硬性要求）

1. **单步 / 拖动 / 倍速** → 舞台、讲解、抽屉三处同时跳到同一事件对应的状态。
2. **点击舞台报文** → 抽屉切到报文检查器并定位该报文。
3. **点击检查器字段** → 舞台高亮所属报文；讲解中对应 `[[field:...]]` 片段同步高亮。
4. **点击表行** → 舞台高亮相关节点/链路。
5. **点击讲解看点** → 抽屉切到对应标签并高亮目标；舞台同步高亮。
6. **点击状态机状态/边** → 讲解中对应引用高亮；舞台高亮相关节点。
7. 任何面板的高亮都应**互斥且可清除**（点击空白处或按 Esc 清除）。
8. 不允许出现"两个面板显示不同时刻状态"的情况。

### 8.4 键盘快捷键

| 按键 | 作用 |
|---|---|
| 空格 | 播放 / 暂停 |
| → / ← | 下一事件 / 上一事件 |
| Shift + → / ← | 下一步讲解 / 上一步讲解 |
| Home / End | 跳到开头 / 结尾 |
| 1–4 | 切换抽屉标签 |
| L | 切换语言 |
| Esc | 清除高亮 / 关闭弹层 |

所有快捷键需在输入框聚焦时失效。

### 8.5 实验参数与故障注入面板

- 参数：按 `ParamSpec` 渲染（数字滑块 / 下拉 / 开关），显示默认值与"影响说明"。
- 故障：按 `FaultSpec` 渲染为开关或动作按钮（例："断开 R1–R2 链路"）。
- 每次变更立即重新仿真并切换时间线；提供"重置为默认"按钮。
- 变更后若时间线变长/变短，时间轴自动适配。
- 可选（优先级低）：保留上一次时间线并提供"对比"开关。

### 8.6 主题与语言

- 浅色 / 深色两套主题，默认跟随系统，可手动切换并记忆到 `localStorage`。
- 语言默认中文，可切换英文，记忆到 `localStorage`。

---

## 9. 双语（i18n）

### 9.1 范围

- **需要双语**：UI 文案、章节/小节/场景标题、讲解正文、字段含义、表列名、状态名说明、参数与故障说明、术语。
- **不翻译（保留英文原文）**：协议字段名缩写（如 `TTL`、`IHL`、`AS_PATH`、`MED`）、报文类型名（`Hello`、`DBD`、`LSR`、`LSU`、`LSAck`、`OPEN`、`UPDATE`、`NOTIFICATION`、`KEEPALIVE`）、状态名（`ExStart`、`OpenConfirm`、`Discarding`）、节点标签（`R1`、`PC-A`）、十六进制与地址。

### 9.2 切换方式

- **整页切换**：顶栏语言开关，切换后所有文案与内容立即更新（不刷新页面）。
- **中文模式术语悬停对照**：中文模式下，术语片段带虚线下划线，悬停（Kobalte Tooltip）显示英文原文与 RFC 出处。英文模式下不做悬停。

### 9.3 数据结构

```ts
export interface Term {
  id: string;            // 例：'ospf.lsa'
  zh: string;            // 例：'LSA（链路状态通告）'
  en: string;            // 例：'LSA (Link State Advertisement)'
  rfc?: string;          // 例：'RFC 2328 §1.2'
  note?: Localized;      // 补充说明
}
```

- 术语表是**单一数据源**（`src/i18n/glossary.ts`），内容中只引用术语 id，不直接写译名 → 译名不可能不一致。
- 所有需要双语的字段用 `Localized<T>`，禁止在组件里写死中文或英文字符串。
- 实现一个极薄的 `lang` signal + 字典即可，**不引入 i18n 库**。

### 9.4 校验

- 校验测试确保所有 `Localized` 对象的 `zh` / `en` 均非空。
- 校验所有 `[[term:...]]` 引用的术语 id 存在于术语表。

---

## 10. 视觉规范

> 总体要求：**清晰明了、中性底色 + 明亮清爽的标记色**。**不要大红大紫的大色块**；颜色只用在标记上，不用于面板背景。

### 10.1 基础中性色（面板、背景、文字、边框）

| Token | 用途 | 浅色 | 深色 |
|---|---|---|---|
| `--bg` | 页面背景 | `#F8FAFC` | `#0B1220` |
| `--surface` | 面板 / 卡片 / 表格 | `#FFFFFF` | `#111827` |
| `--surface-muted` | 次级面板 / 表头 / 分组 | `#F1F5F9` | `#1F2937` |
| `--border` | 边框 / 分隔线 | `#E2E8F0` | `#334155` |
| `--text` | 主文字 | `#0F172A` | `#E5E7EB` |
| `--text-muted` | 次文字 / 说明 / 坐标轴 | `#475569` | `#94A3B8` |

### 10.2 交互与语义色（小面积使用）

| Token | 用途 | 浅色 | 深色 |
|---|---|---|---|
| `--primary` | 交互主色：焦点、选中、播放头、进度 | `#0EA5E9` | `#38BDF8` |
| `--highlight` | 看点高亮、当前步骤强调（细线/描边） | `#FACC15` | `#FDE047` |
| `--success` | 正常 / 已建立 / 成功 | `#22C55E` | `#4ADE80` |
| `--warning` | 注意 / 等待 / 超时中 | `#F59E0B` | `#FBBF24` |
| `--danger` | 失败 / 链路 down / 丢弃（仅小图标、描边、文字） | `#EF4444` | `#F87171` |

### 10.3 协议层标记色（明亮、彼此可区分）

| 协议 / 层 | 浅色 | 深色 | 缩写标签 |
|---|---|---|---|
| Ethernet | `#38BDF8` | `#7DD3FC` | `ETH` |
| VLAN (802.1Q) | `#FACC15` | `#FDE047` | `VLAN` |
| ARP | `#FB923C` | `#FDBA74` | `ARP` |
| IPv4 | `#60A5FA` | `#93C5FD` | `IP` |
| IPv6 | `#22D3EE` | `#67E8F9` | `IPv6` |
| ICMP / ICMPv6 | `#34D399` | `#6EE7B7` | `ICMP` |
| TCP | `#4ADE80` | `#86EFAC` | `TCP` |
| UDP | `#A3E635` | `#BEF264` | `UDP` |
| OSPF | `#2DD4BF` | `#5EEAD4` | `OSPF` |
| BGP（含 EVPN） | `#F472B6` | `#F9A8D4` | `BGP` |
| VXLAN 头部 | 中性底 + 斜纹 + 虚线描边（不新增色相，见 10.5） | 同 | `VXLAN` |

### 10.4 颜色使用规则（硬性）

1. **面板、卡片、抽屉、表头、讲解栏背景一律中性色**，禁止用协议色或语义色做背景填充。
2. 协议色只允许出现在：报文小方块（≤16×10px）、头部色条（≤4px）、字段高亮描边、图例圆点、状态机当前状态描边、时间轴事件点、标签小圆点。
3. **字段高亮** = 同色 1.5px 描边 + 12%–16% 透明度同色底；hover 不改变填充面积，只改描边粗细/底色透明度。
4. **状态色只做小面积**：链路 down 用 `--danger` 虚线 + 图标 + 文字，不整条涂红；丢包用小标记。
5. **节点本体中性色**，类型用图标形状 + 文字区分；选中用 `--primary` 描边，不用填充。
6. **颜色不单独承载含义**：每种协议色必须同时配缩写标签（`ETH`/`IP`/`TCP`…）、线型或形状；状态机用形状+文字。
7. 禁止：渐变、发光、阴影堆叠、大面积饱和填充、彩虹式逐层着色。
8. 深色模式使用上表深色列（亮度略高、饱和略低），不得简单反色。
9. 文字对比度 ≥ 4.5:1（正文）；小标签 ≥ 3:1。
10. 每张图（舞台、位图、状态机）必须带图例；图例置于图外或预留角落，不得压住图形。

### 10.5 VXLAN 的表达

VXLAN 是"隧道 = 包裹"，不新增色相：

- VXLAN 头部在位图中使用 `--surface-muted` 底 + 45° 斜纹（SVG `<pattern>`）+ 虚线描边。
- 内层以太网帧整体被一个**虚线外框**包裹，框上标注 `VXLAN VNI 100`。
- 舞台上报文显示为"双层小方块"（外层描边 + 内层填充内层协议色）。

### 10.6 字体与字号

| 用途 | 字体 | 字号 |
|---|---|---|
| 中文正文 | `"PingFang SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif` | 14px / 20px |
| 英文正文 | `Inter, system-ui, -apple-system, "Segoe UI", sans-serif` | 14px / 20px |
| 字段名 / 地址 / 十六进制 / 数值 | `"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace` | 13px / 20px |
| 标题 | 同正文 | 16px / 24px（面板标题），20px / 28px（章节标题） |
| 说明 / 图例 / 表头 | 同正文 | 12px / 18px |

- **不内联字体文件**（避免单文件分发体积膨胀），使用系统字体栈。
- 数值使用 `font-variant-numeric: tabular-nums`，避免跳动。
- 最小字号 12px，不得再小。

### 10.7 间距与圆角

- 间距使用 4 的倍数（4 / 8 / 12 / 16 / 20 / 24 / 32）。
- 圆角：控件 8px，面板/卡片 12px，标签/胶囊 999px。
- 边框 1px；焦点用 `--primary` 描边表示（不用外发光）。

### 10.8 动画

- 仅使用 `transform` / `opacity`；避免 `filter`、`blur`、3D 变换。
- 报文沿链路运动用 `requestAnimationFrame` 插值，不用 CSS 关键帧（便于与时间轴精确同步）。
- 尊重 `prefers-reduced-motion`：开启时关闭装饰性动画，报文改为"瞬移 + 淡入"。
- 面板切换过渡 ≤ 200ms。

---

## 11. 协议章节大纲

> 主线顺序（已确认）：**Ethernet/VLAN → ARP → IPv4/ICMP → TCP/UDP → STP/LACP → OSPF → BGP → VXLAN/EVPN**。
> IPv6、DHCP、ICMPv6 作为 L3 段的插入章节，排在 IPv4/ICMP 之后。
> 每个协议章按"四件套 + 场景"组织（见 6.3、7.5）。下表是内容清单，**数值与流程必须逐条对照 RFC 原文**。

### 11.1 第二层

#### 11.1.1 Ethernet 与交换机转发

- 学习目标：以太网帧结构；交换机如何学习 MAC 并转发；广播域与未知单播泛洪。
- 报文与字段：DIX Ethernet II 帧（目的 MAC、源 MAC、EtherType、载荷、FCS）；EtherType 常用值 `0x0800` IPv4、`0x0806` ARP、`0x8100` 802.1Q、`0x86DD` IPv6、`0x8847/0x8848` MPLS、`0x88CC` LLDP。
- 表：MAC 地址表（MAC → 端口、VLAN、类型、存活时间）。
- 关键流程：① 首次通信的未知单播泛洪；② MAC 学习与命中转发；③ 广播帧泛洪；④ MAC 老化。
- 可调参数与故障：MAC 老化时间、链路 down、丢包率。
- 出处：IEEE 802.3（帧格式）；厂商行为（老化默认 300s，需注明）。

#### 11.1.2 VLAN（IEEE 802.1Q）

- 学习目标：标签结构；access/trunk；native VLAN；广播域隔离；跨交换机同 VLAN 通信。
- 报文与字段：TPID `0x8100`、PCP（3 位）、DEI（1 位）、VID（12 位，1–4094）。
- 表：MAC 表（带 VLAN 维度）、VLAN 成员表。
- 关键流程：① access 口打标签/剥标签；② trunk 透传与 native VLAN；③ 不同 VLAN 隔离；④ 跨交换机同 VLAN 转发。
- 可调参数与故障：VLAN 分配、trunk 允许列表、native VLAN 不匹配。
- 出处：IEEE 802.1Q。

#### 11.1.3 STP / RSTP

- 学习目标：为什么需要生成树；根桥选举；端口角色与状态；BPDU 交互；收敛过程。
- 报文与字段：配置 BPDU（Protocol ID、Version、BPDU Type、Flags、Root ID、Root Path Cost、Bridge ID、Port ID、Message Age、Max Age、Hello Time、Forward Delay）。
- 状态机：端口状态（802.1D：Blocking / Listening / Learning / Forwarding / Disabled；RSTP：Discarding / Learning / Forwarding）；端口角色（Root / Designated / Alternate / Backup / Edge）。
- 表：端口角色与状态表、BPDU 接收记录。
- 关键流程：① 根桥选举；② 根端口与指定端口选举；③ 阻塞端口；④ 链路故障后的重新收敛（RSTP 快速收敛）。
- 可调参数与故障：桥优先级、端口开销、链路 down、计时器（Hello / Max Age / Forward Delay）。
- 出处：IEEE 802.1D、802.1w（RSTP）、802.1s（MSTP，可选）。

#### 11.1.4 LACP（可选）

- 学习目标：链路聚合的协商过程；活动/被动模式。
- 报文与字段：LACPDU（Subtype、Version、TLV：Actor/Partner 信息、Collector/TTL）。
- 状态机：链路聚合状态。
- 关键流程：① 协商建立；② 成员链路加入/退出；③ 负载分担。
- 出处：IEEE 802.1AX（原 802.3ad）。

### 11.2 二三层衔接

#### 11.2.1 ARP

- 学习目标：IP 到 MAC 的解析；缓存与老化；免费 ARP；代理 ARP。
- 报文与字段：HTYPE(16)、PTYPE(16)、HLEN(8)、PLEN(8)、OPER(16，1=请求 2=应答)、SHA、SPA、THA、TPA（合计 28 字节）。
- 表：ARP 缓存（IP → MAC、接口、类型、存活时间）。
- 关键流程：① 同网段 ARP 请求/应答；② 跨网段解析网关 MAC；③ 缓存命中；④ 缓存老化；⑤ 免费 ARP；⑥ 代理 ARP（可选）。
- 可调参数与故障：ARP 老化时间、丢包、请求重试。
- 出处：RFC 826；代理 ARP：RFC 1027。

#### 11.2.2 DHCP（可选）

- 学习目标：地址自动获取流程；中继。
- 报文与字段：DHCP 报文头与常用选项（消息类型、请求 IP、服务器标识、租期、子网掩码、网关、DNS）。
- 关键流程：DORA（Discover / Offer / Request / Ack）、租期续租、DHCP 中继。
- 出处：RFC 2131、RFC 2132；DHCPv6：RFC 8415。

### 11.3 第三层

#### 11.3.1 IPv4

- 学习目标：头部逐字段含义；子网与 CIDR；最长前缀匹配；分片与重组；TTL；校验和。
- 报文与字段：Version(4)、IHL(4)、DSCP(6)、ECN(2)、Total Length(16)、Identification(16)、Flags(3：R/DF/MF)、Fragment Offset(13)、TTL(8)、Protocol(8)、Header Checksum(16)、Source(32)、Destination(32)、Options。
- 表：路由表（目的前缀、掩码、下一跳、出接口、度量、来源）。
- 关键流程：① 逐跳转发与 TTL 递减；② 最长前缀匹配；③ 分片与重组（DF/MF/偏移）；④ 校验和重算；⑤ 直连/静态/动态路由的写入。
- 可调参数与故障：MTU（触发分片）、TTL 初值、路由条目、丢包。
- 出处：RFC 791；CIDR：RFC 4632；PMTUD：RFC 1191；私有地址：RFC 1918。

#### 11.3.2 ICMP 与 ping / traceroute

- 学习目标：差错报告与诊断；ping 与 traceroute 的原理。
- 报文与字段：Type(8)、Code(8)、Checksum(16)、Rest of Header、载荷。常用类型：Echo Request(8)/Reply(0)、Destination Unreachable(3)、Time Exceeded(11)。
- 关键流程：① ping（Echo 请求/应答）；② traceroute（递增 TTL 触发 Time Exceeded）；③ 目的不可达（网络/主机/端口不可达）。
- 可调参数与故障：TTL 初值、丢包、不可达注入。
- 出处：RFC 792；路由器行为：RFC 1812。

#### 11.3.3 IPv6（插入章节）

- 学习目标：头部简化；地址类型；邻居发现；无状态地址配置。
- 报文与字段：Version(4)、Traffic Class(8)、Flow Label(20)、Payload Length(16)、Next Header(8)、Hop Limit(8)、Source(128)、Destination(128)。
- 关键流程：① 邻居请求/通告（ND 取代 ARP）；② SLAAC；③ 逐跳转发与 Hop Limit 递减。
- 出处：RFC 8200；地址架构：RFC 4291；ND：RFC 4861；SLAAC：RFC 4862；ICMPv6：RFC 4443。

### 11.4 传输层

#### 11.4.1 UDP

- 学习目标：无连接语义；端口复用；校验和。
- 报文与字段：Source Port(16)、Destination Port(16)、Length(16)、Checksum(16)（合计 8 字节）。
- 关键流程：① 发送/接收；② 端口复用与分用；③ 校验和验证；④ 分片由 IP 层承担。
- 出处：RFC 768。

#### 11.4.2 TCP

- 学习目标：可靠传输；连接管理；序号/确认；滑动窗口；流量控制；拥塞控制；重传。
- 报文与字段：Source Port(16)、Destination Port(16)、Sequence(32)、Acknowledgment(32)、Data Offset(4)、Reserved(4)、Flags(8：CWR/ECE/URG/ACK/PSH/RST/SYN/FIN)、Window(16)、Checksum(16)、Urgent Pointer(16)、Options（MSS、Window Scale、SACK、Timestamps）。
- 状态机：`CLOSED / LISTEN / SYN_SENT / SYN_RCVD / ESTABLISHED / FIN_WAIT_1 / FIN_WAIT_2 / CLOSE_WAIT / CLOSING / LAST_ACK / TIME_WAIT`。
- 表：连接表（本地/远端四元组、状态、序号窗口）。
- 关键流程：① 三次握手；② 四次挥手与 TIME_WAIT（2×MSL）；③ 数据传输与确认；④ 滑动窗口与流量控制；⑤ 超时重传与快速重传；⑥ 拥塞控制（慢启动、拥塞避免、快速恢复）；⑦ RST 异常终止。
- 可调参数与故障：MSS、窗口大小、丢包率、延迟、RST 注入。
- 出处：RFC 9293（取代 RFC 793）；拥塞控制：RFC 5681；CUBIC：RFC 9438；SACK：RFC 2018；窗口缩放与时间戳：RFC 7323。

### 11.5 路由

#### 11.5.1 OSPFv2

- 学习目标：链路状态路由原理；邻居建立；DR/BDR；LSA 泛洪；SPF 计算；区域；路由表生成。
- 报文与字段：OSPF 头部 24 字节（Version、Type、Packet Length、Router ID、Area ID、Checksum、AuType、Authentication）；报文类型 1 Hello、2 Database Description、3 Link State Request、4 Link State Update、5 Link State Acknowledgment。
- 状态机：邻居状态 `Down / Init / 2-Way / ExStart / Exchange / Loading / Full`。
- 表：邻居表、链路状态数据库（LSDB）、路由表。
- LSA 类型：1 Router、2 Network、3 Summary（IP）、4 ASBR-Summary、5 AS-External、7 NSSA-External。
- 区域：Backbone（Area 0）、Stub、Totally Stub、NSSA（可选）。
- 关键流程：① 邻居建立（Hello → 2-Way → ExStart → Exchange → Loading → Full）；② DR/BDR 选举（优先级高者胜，相同则 Router ID 大者胜；非抢占）；③ LSA 泛洪与确认；④ SPF 计算与最短路径树；⑤ 路由表写入；⑥ 链路故障后的重新泛洪与重算（收敛）。
- 可调参数与故障：接口 cost、参考带宽、Hello/Dead 定时器、Router ID、优先级、链路 down、改 cost。
- 出处：RFC 2328；OSPFv3：RFC 5340（可选）；NSSA：RFC 3101。
- 注：接口 cost 为 16 位无符号值（RFC 2328）；"cost = 参考带宽 / 接口带宽"与默认参考带宽 100 Mbit/s 属厂商实践，需注明。

#### 11.5.2 BGP

- 学习目标：路径向量路由；邻居建立；报文类型；路径属性；选路过程；IBGP/EBGP；路由反射。
- 报文与字段：
  - 通用头（Marker 16、Length 16、Type 8）。
  - OPEN（Version、My AS、Hold Time、BGP Identifier、Optional Parameters）。
  - UPDATE（Withdrawn Routes Length、Withdrawn Routes、Total Path Attribute Length、Path Attributes、NLRI）。
  - NOTIFICATION（Error Code、Error Subcode、Data）。
  - KEEPALIVE、ROUTE-REFRESH。
- 状态机：`Idle / Connect / Active / OpenSent / OpenConfirm / Established`。
- 路径属性（类型码）：ORIGIN(1)、AS_PATH(2)、NEXT_HOP(3)、MED(4)、LOCAL_PREF(5)、ATOMIC_AGGREGATE(6)、AGGREGATOR(7)、COMMUNITY(8)、ORIGINATOR_ID(9)、CLUSTER_LIST(10)、MP_REACH_NLRI(14)、MP_UNREACH_NLRI(15)、EXTENDED_COMMUNITY(16)、AS4_PATH(17)、AS4_AGGREGATOR(18)。
- 表：邻居表、Adj-RIB-In、Loc-RIB、Adj-RIB-Out。
- 关键流程：① TCP 建连与 OPEN 协商；② UPDATE 通告与撤销；③ 路径属性处理与 Loc-RIB 选择；④ **选路过程逐条比较**（可视化每一步淘汰原因）；⑤ IBGP 水平分割与路由反射；⑥ 故障与 NOTIFICATION；⑦ 策略影响（LOCAL_PREF / MED / AS_PATH 过滤）。
- 可调参数与故障：AS 号、Router ID、Hold Time、邻居 up/down、属性修改（LOCAL_PREF / MED / AS_PATH prepend）、前缀撤销。
- 出处：RFC 4271（§9.1 选路）、RFC 6793（4 字节 ASN）、RFC 4760（MP-BGP）、RFC 2918（Route Refresh）、RFC 1997（Community）、RFC 4360（Extended Community）、RFC 4456（路由反射）、RFC 5065（联盟，可选）。
- 注：RFC 4271 的选路在"IGP 开销到 NEXT_HOP"之后不再规定；"最老路由 / 最小 Router ID / 最小邻居地址"等平局规则属厂商实践，必须标注。

### 11.6 隧道与数据中心

#### 11.6.1 VXLAN

- 学习目标：为什么需要overlay；VTEP 与 VNI；封装格式；泛洪学习；MTU 影响。
- 报文与字段：VXLAN 头部 8 字节（Flags 8 位含 I 标志、Reserved 24、VNI 24、Reserved 8）；外层封装顺序 Ethernet → IPv4 → UDP（目的端口 4789）→ VXLAN → 内层 Ethernet → 内层 IP；封装开销 50 字节。
- 表：VTEP 表（远端 MAC → 远端 VTEP）、本地 MAC 表。
- 关键流程：① 同 VNI 二层通信（已知远端 MAC，unicast 封装）；② 未知单播/广播泛洪（组播或头端复制）；③ 源 VTEP 学习（从收到的封装帧学习内层源 MAC）；④ MTU 不足导致分片或丢包。
- 可调参数与故障：VNI、VTEP IP、MTU、泛洪方式、远端 VTEP down。
- 出处：RFC 7348。

#### 11.6.2 EVPN（VXLAN 的控制平面）

- 学习目标：控制平面学习取代泛洪学习；BGP EVPN 路由类型；MAC/IP 广告。
- 路由类型：1 Ethernet Auto-Discovery、2 MAC/IP Advertisement、3 Inclusive Multicast Ethernet Tag、4 Ethernet Segment、5 IP Prefix。
- 表：EVPN 路由表、MAC/IP 表。
- 关键流程：① VTEP 通过 BGP 通告本地 MAC/IP；② 远端 VTEP 学习并建立转发表；③ 已知单播直接封装（无泛洪）；④ 与泛洪学习的对比；⑤ 主机迁移。
- 可调参数与故障：VTEP 邻居 down、路由撤销、MAC 迁移。
- 出处：RFC 7432；BGP/MPLS IP VPN 基础：RFC 4364。

### 11.7 可选扩展（按优先级排期，暂不纳入首期）

MPLS（RFC 3031/3032）、IS-IS（RFC 1142）、NAT（RFC 3022）、ACL、QoS、LLDP（IEEE 802.1AB）、端口镜像、DNS（RFC 1035）、HTTP/TLS 概览。

---

## 12. 测试与校验

### 12.1 引擎单元测试（`bun test`，必做）

- **协议行为测试**：每个协议的状态迁移、报文构造、表操作都要有测试用例（例：OSPF 邻居从 Init 到 Full 的完整序列；BGP 选路在给定属性下的结果与淘汰顺序；IPv4 分片的偏移与 MF 标志；TCP 三次握手的序号）。
- **确定性测试**：同输入两次运行产生完全相同的时间线（快照对比）。
- **字段表测试**：每个协议头部的字段位宽合计 = 头部长度；字段顺序与 RFC 一致；嵌套封装的 bitOffset 连续且不重叠。
- **校验和/TTL 测试**：逐跳 TTL 递减与校验和重算结果正确。
- **表操作测试**：最长前缀匹配、MAC 学习与老化、路由写入与撤销。
- **状态机可达性测试**：每个状态从初始状态可达；不存在死状态（除非协议本身如此）。

### 12.2 场景测试

- 每个场景可运行且产出非空时间线；事件按时间升序。
- 每个 `ExplainStep.bind` 能解析到实际事件。
- 每个 `FocusRef` 能解析到实际对象。
- 每个 `ParamSpec`/`FaultSpec` 变更后重新仿真成功且不抛错。

### 12.3 内容校验（内容 Agent 必跑）

- 所有 `Localized` 字段的 `zh` / `en` 非空。
- 所有 `[[term:...]]` / `[[field:...]]` / `[[row:...]]` / `[[state:...]]` / `[[node:...]]` / `[[link:...]]` / `[[packet:...]]` 引用可解析。
- 所有字段、报文类型、状态迁移的 `rfc` 字段非空且格式为 `RFC xxxx` 或 `RFC xxxx §x.x`（IEEE 标准写 `IEEE 802.x`）。
- 数值型事实（类型号、位宽、端口号、默认定时器）与协议常量表一致（单一数据源，禁止两处定义）。
- 无占位符残留（`TODO`、`待补充`、`xxx`）。

### 12.4 UI 测试（可选，优先级中）

- 联动规则的冒烟测试：单步后各面板显示同一事件。
- 关键交互可达：播放/暂停/单步/拖动/倍速/语言切换/主题切换/抽屉标签切换/参数变更。

---

## 13. 性能要求

| 指标 | 目标 |
|---|---|
| 首屏可交互（本地） | ≤ 1.5s |
| 单场景重新仿真 | ≤ 100ms |
| seek（拖动时间轴）单帧 | ≤ 16ms（60fps） |
| 舞台 SVG 元素数 | ≤ 1500 |
| 同屏运动报文 | ≤ 200（超出时考虑 Canvas 叠加层） |
| 单章内容体积（gzip） | ≤ 200KB |

实现要点：

- `stateAt` 使用快照缓存：每 50 个事件存一次快照，seek 时取最近快照再 fold。
- 动画只用 `transform` / `opacity`；不在每帧修改布局属性。
- 内容按章懒加载；不把全部章节打进首屏包。
- 事件数量上限：单场景事件数建议 ≤ 5000，超出时提示精简场景。

---

## 14. 可访问性

- 交互原语全部使用 Kobalte（Tabs、Tooltip、Dialog、Slider、Menu、Switch），保证键盘可达与 ARIA 正确。
- 所有面板可通过键盘操作；焦点用 `--primary` 描边表示（可见焦点）。
- **颜色不作为唯一编码**：协议用缩写标签 + 形状；状态用文字 + 图标；链路 up/down 用线型 + 图标。
- 尊重 `prefers-reduced-motion`。
- 图（SVG）提供 `role="img"` 与 `aria-label`；关键信息有文本替代（讲解栏）。
- 文本对比度见 10.4。

---

## 15. 构建与交付

### 15.1 三条出口

| 出口 | 命令 | 产物 | 用途 |
|---|---|---|---|
| 静态站点 | `vite build` | `dist/` | 部署到任意静态托管 |
| 单文件 HTML | `bun build --compile --target=browser ./dist/index.html --outdir=dist-single` | 单个 `.html`（JS/CSS/图片内联） | 随手分享、双击打开 |
| 单文件可执行程序 | 见 15.2 | 单个二进制 | 本地运行，自带 server |

- 单文件 HTML 若在实测中遇到问题（如已打包产物无法再次内联），退回 Vite 内联方案（如 `vite-plugin-singlefile`），并在交付说明中记录。
- 不内联字体文件（见 10.6）。

### 15.2 单文件可执行程序

流程：

1. `vite build` 产出 `dist/`。
2. `scripts/gen-assets.ts`：扫描 `dist/`，生成 `src/generated/assets.ts`，为每个产物导出一条**静态** `import ... with { type: "file" }` 语句（编译期需要静态清单）。
3. `server.ts`：用 `Bun.serve` 提供静态资源（按 `dist/` 相对路径映射），未来如需 API 也在此扩展。
4. `bun build --compile ./server.ts --outfile hopwise` 产出单文件可执行程序。
5. 运行 `./hopwise` → 打印本地地址，浏览器打开即可。

注意：

- 嵌入文件要求静态 import 清单，因此第 2 步的生成脚本是必需的。
- 跨平台编译使用 `--target`（如 `bun-linux-x64`），具体支持的目标组合以 Bun 官方文档为准，需在交付说明中写明实测过的组合。

### 15.3 命令约定

```bash
bun install            # 安装依赖
bun run dev            # vite 开发服务器（bunx --bun vite）
bun test               # 引擎与内容校验测试
bun run validate       # 内容校验（字段位宽、引用、双语、出处）
bun run build          # vite build
bun run build:single   # 单文件 HTML
bun run build:exe      # 生成清单 + bun build --compile
```

---

## 16. 目录结构建议

```
hopwise/
  index.html
  vite.config.ts
  package.json
  bun.lock
  server.ts                    # Bun.serve，用于单文件可执行程序
  scripts/
    gen-assets.ts              # 生成 dist 产物清单
    validate-content.ts        # 内容校验
  src/
    main.tsx
    app/                       # 布局、路由、全局状态（lang/theme/player）
    engine/                    # 仿真内核（纯 TS，无 DOM / 无 Solid 依赖）
      types.ts
      topology.ts
      packet.ts
      timeline.ts              # 事件记录、stateAt、快照缓存
      sim.ts                   # 调度器、定时器
      rng.ts                   # 带种子 PRNG
      tables/                  # mac.ts arp.ts route.ts lsdb.ts rib.ts neighbor.ts
      protocols/               # ethernet vlan arp ipv4 icmp ipv6 udp tcp dhcp stp lacp ospf bgp vxlan evpn
      validate.ts
    player/                    # 播放控制（Solid 层：播放/暂停/单步/seek/倍速）
    stage/                     # SVG 舞台：Node、Link、Packet、图例
    panels/
      explain/                 # 讲解栏（富文本渲染、术语悬停、看点）
      drawer/                  # 抽屉：Inspector（位图）、Tables、StateMachine
      catalog/                 # 左侧目录
      params/                  # 实验参数与故障注入
      timeline/                # 底部时间轴
    content/                   # 场景与讲解数据（按章分文件，懒加载）
      l2.ethernet/ l2.vlan/ l2.stp/ l2.lacp/
      l3.arp/ l3.ipv4/ l3.icmp/ l3.ipv6/ l3.dhcp/
      l4.udp/ l4.tcp/
      rt.ospf/ rt.bgp/
      dc.vxlan/ dc.evpn/
      schema.ts                # 内容 schema 与类型
    i18n/
      glossary.ts              # 术语表（单一数据源）
      dict.ts                  # UI 文案
      lang.ts                  # lang signal
    styles/
      tokens.css               # CSS 变量（10.1–10.3）
      tailwind.css
  tests/
    engine/                    # 引擎单测
    content/                   # 内容校验测试
```

---

## 17. 里程碑与验收

> 每个里程碑完成后需给出**可运行产物**与**验收清单逐条结果**。里程碑顺序不得打乱（后续依赖前置的封装与表抽象）。

### M0 — 脚手架与引擎骨架

- 内容：Vite + Solid 2 + Tailwind + Kobalte 脚手架；`engine` 骨架（事件、时间线、`stateAt`、快照）；播放控制；空舞台；主题与语言切换；三条构建出口跑通（静态至少跑通）。
- 验收：
  - `bun run dev` 可启动；`bun test` 通过。
  - 可载入一个"空场景"，时间轴可播放/暂停/单步/拖动。
  - 浅色/深色、语言切换可用。
  - 目录结构与本文档一致。

### M1 — 第一个垂直切片：ARP + IPv4/ICMP

- 内容：Ethernet + ARP + IPv4 + ICMP 协议实现；MAC 表 / ARP 表 / 路由表；位级检查器（含嵌套基础）；讲解栏与看点；场景"两台主机 + 一台路由器 ping 逐跳"与"ARP 请求/应答"。
- 验收：
  - 引擎单测覆盖：ARP 请求/应答、ARP 缓存、IPv4 逐跳 TTL 递减与校验和重算、最长前缀匹配、ICMP Echo。
  - 场景可完整播放；单步时所有面板状态一致。
  - 点击报文/字段/表行/看点，联动高亮全部生效。
  - 字段表位宽合计等于头部长度（校验测试通过）。
  - 所有字段与讲解标注 RFC 出处。

### M2 — 二层补齐

- 内容：Ethernet/VLAN 完整章节；STP/RSTP；LACP（可选）。
- 验收：MAC 学习/老化、泛洪、VLAN 标签处理、STP 根桥与端口角色/状态均有测试；场景可播放；联动正常。

### M3 — 传输层与 L3 扩展

- 内容：UDP；TCP（握手、挥手、窗口、重传、拥塞控制）；IPv6；DHCP（可选）。
- 验收：TCP 状态机与序号/确认测试通过；握手/挥手/重传场景可播放；IPv6 ND 场景可播放。

### M4 — OSPF

- 内容：OSPFv2 协议实现（邻居、DR/BDR、LSA、泛洪、SPF、路由表）；邻居表 / LSDB / 路由表；状态机视图；场景：邻居建立、DR 选举、LSA 泛洪、SPF 计算、断链收敛。
- 验收：邻居状态迁移测试通过；LSA 类型与泛洪测试通过；SPF 结果与最短路径树一致；故障注入后重算并收敛。

### M5 — BGP

- 内容：BGP 协议实现（建连、报文、路径属性、选路、IBGP/EBGP、路由反射）；邻居表 / Adj-RIB-In / Loc-RIB / Adj-RIB-Out；**选路逐条比较可视化**；场景：建连、UPDATE、选路、撤销、策略影响。
- 验收：选路顺序测试逐条覆盖；每步淘汰原因在 UI 可见；属性修改后 Loc-RIB 正确变化。

### M6 — VXLAN / EVPN

- 内容：VXLAN 封装与泛洪学习；EVPN 控制平面；VTEP 表 / EVPN 路由表；嵌套封装位级展示（VXLAN 斜纹样式）。
- 验收：封装顺序与开销（50 字节）测试通过；已知单播/泛洪学习流程正确；EVPN 场景无泛洪学习；MTU 不足时分片或丢包表现正确。

### M7 — 打包、打磨与交付

- 内容：三条构建出口全部跑通；内容校验全绿；性能达标；可访问性检查；README（运行、构建、目录说明、内容生产流程）。
- 验收：
  - `bun run build`、`build:single`、`build:exe` 均成功。
  - 单文件可执行程序在至少一个平台实测可用。
  - 所有章节内容通过内容校验（无占位符、出处齐全、双语完整）。
  - 性能指标达标（见第 13 章）。

### 17.1 全局完成定义（DoD）

- [ ] 引擎不依赖 DOM/Solid；UI 只读时间线。
- [ ] 所有协议行为有单测；`bun test` 全绿。
- [ ] 所有内容通过校验；每条关键事实有 RFC 出处。
- [ ] 双语完整；中文模式术语悬停可用。
- [ ] 联动规则 8 条全部生效。
- [ ] 配色符合第 10 章（无大红大紫大色块、面板中性）。
- [ ] 三条构建出口可用。
- [ ] 性能指标达标。
- [ ] README 完整。

---

## 18. 风险与约束

| 风险 | 影响 | 应对 |
|---|---|---|
| 内容正确性（AI 生成、逐字段级） | 讲解错误误导学习者 | 出处标注 + 四件套先行 + 校验测试 + 高风险清单逐条核对；不确定就标 TODO 回报，**不要猜** |
| Solid 2 生态成熟度 | 第三方库不兼容、资料多为 1.x | 图形动画自写；只用官方 Vite 插件 + Kobalte；不照抄 1.x 代码 |
| 广度 × 深度的内容量 | 工期膨胀、维护困难 | 严格按主线推进；后置协议复用前置的封装与表抽象；每章独立懒加载 |
| 引擎与 UI 状态漂移 | 面板显示不一致 | 单一 `stateAt(t)` 来源；UI 禁止补逻辑 |
| seek 性能 | 拖动卡顿 | 快照缓存 + 纯 transform 动画 |
| 单文件分发体积 | 内容增多后体积膨胀 | 按章懒加载；不内联字体；必要时压缩内容数据 |
| Bun 嵌入产物需要静态清单 | 构建链路复杂度 | 生成脚本 + 在 M0 就跑通 `build:exe` |

---

## 19. 开放问题（实现前需确认）

1. 是否需要"时间线对比"（保留旧时间线并对比两次收敛）——建议作为 M7 的可选项。
2. 是否需要导出功能（导出当前场景为 PNG / 导出讲解为 PDF）——建议暂不做。
3. 是否需要持久化用户参数到 `localStorage`（刷新后保留实验设置）——建议保留语言/主题，参数不保留。
4. 是否需要路由（URL 反映当前场景，便于分享链接）——建议做（`/chapter/scenario`），成本低且利于分享。

> 已确认：项目名 **Hopwise（逐跳）**，包名与可执行文件名 `hopwise`（npm 上未被占用）。

---

## 附录 A — 术语表样例

```ts
export const glossary: Term[] = [
  { id: 'arp.cache',      zh: 'ARP 缓存',        en: 'ARP cache',                    rfc: 'RFC 826' },
  { id: 'arp.gratuitous', zh: '免费 ARP',        en: 'Gratuitous ARP',               rfc: 'RFC 5227' },
  { id: 'ipv4.ttl',       zh: '生存时间',        en: 'Time to Live (TTL)',           rfc: 'RFC 791 §3.1' },
  { id: 'ipv4.fragment',  zh: '分片',            en: 'Fragmentation',                rfc: 'RFC 791 §3.2' },
  { id: 'ospf.neighbor',  zh: '邻居',            en: 'Neighbor',                     rfc: 'RFC 2328 §1.2' },
  { id: 'ospf.adjacency', zh: '邻接',            en: 'Adjacency',                    rfc: 'RFC 2328 §1.2' },
  { id: 'ospf.lsa',       zh: '链路状态通告',    en: 'Link State Advertisement (LSA)', rfc: 'RFC 2328 §1.2' },
  { id: 'ospf.flooding',  zh: '泛洪',            en: 'Flooding',                     rfc: 'RFC 2328 §13' },
  { id: 'ospf.spf',       zh: '最短路径优先',    en: 'Shortest Path First (SPF)',    rfc: 'RFC 2328 §16' },
  { id: 'bgp.aspath',     zh: 'AS 路径',         en: 'AS_PATH',                      rfc: 'RFC 4271 §5.1.2' },
  { id: 'bgp.localpref',  zh: '本地优先级',      en: 'LOCAL_PREF',                   rfc: 'RFC 4271 §5.1.4' },
  { id: 'bgp.med',        zh: '多出口判别',      en: 'Multi-Exit Discriminator (MED)', rfc: 'RFC 4271 §5.1.4' },
  { id: 'vxlan.vtep',     zh: 'VXLAN 隧道端点',  en: 'VXLAN Tunnel End Point (VTEP)', rfc: 'RFC 7348 §3' },
  { id: 'vxlan.vni',      zh: 'VXLAN 网络标识',  en: 'VXLAN Network Identifier (VNI)', rfc: 'RFC 7348 §5' },
];
```

> 术语 id 命名规范：`<协议>.<概念>`，全小写，点分隔。

---

## 附录 B — 讲解步骤样例

```ts
{
  id: 'arp.request.tx',
  title: { zh: 'ARP 请求发出', en: 'ARP Request sent' },
  bind: { eventKind: 'net.tx' },
  body: {
    zh: 'PC-A 需要把 [[field:ipv4.dst|目的 IP]] 10.0.0.2 封装成帧，但它还不知道对方的 MAC。于是它构造一个 [[term:arp.cache|ARP 请求]]：目的 MAC 填全 F（广播），[[field:arp.oper|OPER]] = 1。注意此时 [[field:arp.tha|目标硬件地址]] 是全 0 —— 它正是要问的东西。',
    en: 'PC-A must frame the packet for [[field:ipv4.dst|destination IP]] 10.0.0.2, but it does not know the peer MAC yet. It builds an [[term:arp.cache|ARP request]]: destination MAC is all-F (broadcast) and [[field:arp.oper|OPER]] = 1. Note that [[field:arp.tha|target hardware address]] is all zeros — that is exactly what it is asking for.',
  },
  focus: [
    { type: 'packet', id: 'p1' },
    { type: 'field', id: 'arp.oper' },
    { type: 'field', id: 'arp.tha' },
    { type: 'node', id: 'PC-A' },
  ],
  drawer: 'inspector',
  notes: {
    zh: 'ARP 请求是广播帧，因此交换机会在同一 VLAN 内泛洪。RFC 826 §2。',
    en: 'An ARP request is a broadcast frame, so switches flood it within the VLAN. RFC 826 §2.',
  },
}
```

---

## 附录 C — 事件类型与载荷

| kind | 载荷要点 | 触发场景 |
|---|---|---|
| `app.send` | 应用动作（ping / traceroute / HTTP） | 用户或剧本触发 |
| `app.recv` | 应用收到（Echo 应答等） | 报文上送 |
| `net.tx` | 报文、源接口、链路 | 任何发送 |
| `net.rx` | 报文、目的接口 | 任何接收 |
| `net.flood` | 报文、泛洪范围（VLAN / 广播域 / VNI） | 广播、未知单播、组播 |
| `net.drop` | 报文、丢弃原因（TTL=0、MTU、链路 down、丢包、ACL） | 丢弃 |
| `net.link` | 链路、up/down | 故障注入 |
| `table.insert/update/remove/age` | 表类型、行 id、变更前后、原因 | 任何表变化 |
| `proto.state` | 状态机实例、from → to、原因 | 状态迁移 |
| `proto.timer` | 定时器名、启动/到期 | Hello/Dead/Keepalive/老化/重传 |
| `proto.decision` | 候选项、比较步骤、胜出/淘汰原因 | BGP 选路、SPF、DR 选举、STP 选举 |
| `explain.marker` | 讲解锚点 | 无协议含义的讲解节点 |

> `proto.decision` 是"过程可视化"的关键：选路、SPF、DR 选举、STP 选举都必须逐步产出比较事件，UI 才能逐步展示淘汰原因。

---

## 附录 D — 配色速查

**中性**：bg `#F8FAFC`/`#0B1220` · surface `#FFFFFF`/`#111827` · muted `#F1F5F9`/`#1F2937` · border `#E2E8F0`/`#334155` · text `#0F172A`/`#E5E7EB` · muted text `#475569`/`#94A3B8`

**交互/语义**：primary `#0EA5E9`/`#38BDF8` · highlight `#FACC15`/`#FDE047` · success `#22C55E`/`#4ADE80` · warning `#F59E0B`/`#FBBF24` · danger `#EF4444`/`#F87171`

**协议**：ETH `#38BDF8` · VLAN `#FACC15` · ARP `#FB923C` · IPv4 `#60A5FA` · IPv6 `#22D3EE` · ICMP `#34D399` · TCP `#4ADE80` · UDP `#A3E635` · OSPF `#2DD4BF` · BGP `#F472B6` · VXLAN（斜纹 + 虚线，不新增色相）

**铁律**：面板背景只用中性色；协议色只做标记（≤4px 色条、≤16×10px 报文块、描边、图例点）；颜色不单独承载含义。

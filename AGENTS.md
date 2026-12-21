# AGENTS.md — Hopwise（逐跳）维护指南

本文件面向后续修改本项目的 AI / 工程师。详细注意事项汇总见 `docs/NOTES.md`。唯一需求来源是 `docs/hopwise-requirements.md`；RFC 原文索引在 `docs/rfcs/README.md`（原文 `*.txt` 已 gitignore，用 `bun run rfcs:download` 按需下载）；数值核对与冲突记录在 `docs/RFC-CHECK.md`。

## 1. 快速命令

```bash
bun install
bun run dev          # 开发服务器（127.0.0.1:5173，等价于 bun --bun x vite）
bun test             # 引擎 + 内容校验 + 场景测试
bun run validate     # 内容校验（双语、出处、字段位宽、引用、参数/故障重跑）
bun run build        # 静态站点 -> dist/
bun run build:single # 单文件 HTML -> dist-single/index.html（Vite 内联方案）
```

## 2. 目录与职责

- `src/engine/`：**纯 TypeScript 仿真内核**，禁止任何 DOM / Solid / 浏览器 API 依赖。
  - `types.ts`：数据模型（Packet/Layer/Field、Node/Link/Table、SimEvent/Timeline、Scenario 等）。
  - `defs.ts`：**协议常量单一数据源**（字段表、报文类型表、BGP 路径属性、状态机定义、RFC 引用）。修改字段位宽/类型号/默认值只改这里。
  - `packet.ts`：位级字段构造、嵌套封装 bitOffset、校验和（RFC 1071）、地址/分片辅助、十六进制序列化。
  - `tables.ts`：各类表列定义、LPM、行增删。
  - `timeline.ts`：事件 fold -> `SimState`、50 事件快照缓存、`stateAt(t)`、`eventsForStep`。
  - `sim.ts`：离散事件调度器、确定性 PRNG、收发/泛洪/丢弃、定时器、链路故障、拓扑与动作分发。
  - `protocols/`：各协议流程与 `actions` 表（`index.ts` 汇总）。处理函数由 `Sim` 调用，跨模块循环依赖只调用运行期函数，不要在模块初始化阶段互相取值。
  - `validate.ts`：协议定义/术语/场景校验（含 bind/focus/markup 引用解析、参数故障重跑）。
- `src/content/<chapter>/scenarios.ts`：按章懒加载的场景数据，导出 `chapter: ChapterModule`。`src/content/catalog.ts` 只保留元数据与动态 `import()`。大纲主线 15 章外，另有 `rt.rip`（RIP/RIPv2，RFC 1058/2453）与 `rt.isis`（IS-IS，RFC 1142/1195）可选扩展章节，以及独立可选章节 `rt.ospfv3`（OSPFv3，RFC 5340）。
- `src/i18n/`：`glossary.ts` 术语单一数据源；`dict.ts` UI 文案；`lang.ts` 极薄 lang signal；`labels.ts` 协议/表/事件视觉映射。
- `src/app/store.ts`：Solid 2 全局状态、播放/seek/步进、参数故障重算、高亮互斥、hash 路由。组件只读时间线与派生状态。
- `src/stage/Stage.tsx`：SVG 舞台（节点/链路/报文/图例/VXLAN 双层块）。
- `src/panels/`：`catalog/` 目录与参数故障、`explain/` 讲解栏与富文本标记、`drawer/` 三个标签（Inspector/Tables/Fsm）、`timeline/` 底部时间线。
- `tests/`：`tests/engine/*` 协议与数值测试；`tests/content/*` 内容校验/确定性测试。
- `scripts/`：`validate-content.ts`、`build-single.ts`。
- `docs/rfcs/README.md`：RFC 索引（`rfcNNNN.txt` 原文不随仓库提交，已 gitignore；运行 `bun run rfcs:download` / `bun scripts/download-rfcs.ts` 下载到本目录）。需求文档与核对记录也已移入 `docs/`（`docs/hopwise-requirements.md`、`docs/RFC-CHECK.md`），不要在 `design/` 下新增文件。

## 3. 必须遵守的规则

### 3.1 RFC 与数值
1. **所有数值（类型号、位宽、端口号、默认定时器、选路顺序、状态名）必须逐条对照 `docs/rfcs/` 原文**，不得凭记忆。`docs/rfcs/*.txt` 已通过 `.gitignore` 排除：首次使用或新增 RFC 引用时先在 `docs/rfcs/README.md` 索引补充并运行 `bun run rfcs:download` 下载原文，再在 `docs/RFC-CHECK.md` 记录出处。
2. 每条 `rfc` 字段必须非空且匹配 `RFC xxxx`、`RFC xxxx §x.x` 或 `IEEE 802.x`。字段/表/状态迁移/glossary/消息类型都要有出处。
3. 若需求文档与 RFC 冲突，**以 RFC 为准**并在 `docs/RFC-CHECK.md` 与交付说明回报；不要静默改需求。
4. **不确定就标 TODO 并回报，不要猜**。注意内容校验 §12.3 禁止占位符残留，因此解决/确认后要清掉 TODO 才能提交。
5. 新增/修改关键数值时，同时在 `tests/engine/constants.test.ts` 加断言。

### 3.2 内核与 UI 分离
1. 引擎不得引用 DOM/Solid，也不得使用 `Date.now()` / `Math.random()`；随机行为用 `sim.rng`（带种子），每个 `Sim` 独立状态（模块级可变状态必须用 `WeakMap<Sim, ...>`，避免跨仿真污染）。
2. UI 只读 `simState()` / `stateAt(t)` 与事件；禁止在组件里手算路由表/协议状态。
3. 同输入同参数同操作序列必须产生完全一致的时间线（已有确定性快照测试）。
4. 时间线不可变；参数/故障变化调用 `rerun()` 生成新时间线。

### 3.3 内容
1. 四件套（字段表、报文类型表、状态迁移表、关键流程）由 `defs.ts` 与场景共享；场景里不手写位宽常量。
2. 场景修改后运行 `bun run validate`。确保：每个 `ExplainStep.bind` 可解析；每个 `FocusRef` 与富文本 `[[term/field/row/state/node/link/packet:...]]` 引用可解析；所有 `Localized` 的 `zh`/`en` 非空；所有参数/故障重跑成功。
3. 富文本只使用需求 §7.4 的 `[[...]]` 轻量标记，不引入 Markdown/HTML 渲染器。
4. 新协议章节：在 `types.ts` 的 `ChapterId`、`content/catalog.ts`、`content/schema.ts`（元数据）、`src/content/<chapter>/scenarios.ts` 注册，并跑校验与测试。

### 3.4 Solid 2 / UI 约定（避免 1.x 惯性）
1. 渲染入口 `import { render } from '@solidjs/web'`；JSX 使用 `@solidjs/web`（`tsconfig.json` 的 `jsxImportSource` 已是 `@solidjs/web`）。
2. Solid 2 **写入 signal 后读取要等 flush 或下一微任务**。跨多个 signal 依赖的操作（如换场景后重置播放器）先 `flush()` 再读取，或直接使用传入值。组件生命周期用 `onSettled`（返回 cleanup），不要照搬 1.x `onMount`。
3. Props 传值不传 accessor；`createEffect(compute, apply)` 是两参数形式；`For` 的 `keyed` 默认按 identity。
4. Kobalte v2 导入 `import { Tabs } from '@kobalte/core/tabs'` 等；Slider 根组件是 `Slider`（不是 `Slider.Root`），子组件 `Track/Fill/Thumb`；Switch 根组件 `Switch`，子组件 `Control/Thumb/Label`。自定义 ARIA 属性如 `aria-pressed`/`aria-expanded` 传字符串 `"true"/"false"`。
5. UI 文案全部走 `src/i18n/dict.ts` 的 `t()` 或内容 `Localized` 的 `pick()`；不要在组件写死中英文。节点标签/协议缩写/十六进制/状态名等按需求 §9.1 保留原文。
6. 视觉规则：面板/抽屉/表头/讲解栏背景只用中性色；协议色只做小面积标记（报文块、描边、图例点、时间轴点）；不要大红大紫填充；选中项**不要加左侧 border**；每张图配图例；最小字号 12px。
7. **可滚动区域必须加 scroll**（即使高度可拖拽调整）：目录、参数/故障面板、讲解正文/看点/notes、抽屉内容、表格、状态机实例列表、hex dump、位图横滚等都已设 `overflow: auto` + `min-height: 0`（flex 子项必需），Kobalte Tabs 根需 `.drawer-tabs` 高度约束；修改布局时保持。
8. **尺寸与高亮**：全局 `box-sizing: border-box`；字段块等用 border 高亮的元素必须固定尺寸（如 `height: 26px`），hover 不改 border 宽度（用内阴影/颜色/底色透明度），hover 边框必须使用元素同色系（字段用 `--field-color` 协议层色），不要跳到无关的 `--primary`；选中项不要加左侧 border。
9. **Tooltip 与交互**：术语 Tooltip 用 Kobalte `placement="bottom"`；字段悬浮信息用跟随指针的 fixed 浮动 tooltip（避开视口边缘），不要统一堆到面板顶部；舞台支持拖拽平移、滚轮以指针为中心缩放与适应重置；左侧目录折叠后主网格列宽要切换为 56px，否则折叠无意义；滑块 thumb 需与轨道垂直居中（`top:50%; margin-top:-7px`）。
10. 颜色不单独承载含义：协议配缩写、链路 up/down 配线型/文字、状态配文字；尊重 `prefers-reduced-motion`。

## 4. 常见坑

- 新增协议报文层时：确保 `packetDefs[key]` 的字段位宽（不含 `derived`/`trailer`）之和等于 `headerBits`；`validateProtocolDefinitions()` 会报错。
- 交换机场景的 ARP/广播帧必须走 `dispatchFrame` 才能泛洪；不要在 ARP 里直接回调 `dispatchArpFrame`。交换机泛洪的 `floodVisited` 环路保护只在 L2 转发副本上显式设置，不能由 `clonePacket` 全局继承到 L3 转发包。
- 场景里 `bgp.update` 的 `asPath` 对 eBGP 目标会自动前置本端 AS；iBGP 不前置。BGP 选路保留并列候选（只淘汰严格劣势者），不要误写 `candidates = [best]`。
- 报文长度字段（IPv4 totalLen、IPv6 payloadLen、UDP length、OSPF/OSPFv3 Packet Length、BGP length）必须由实际序列化字节数推导（包含 `payloadBytes` 与嵌套层），构建后再修改校验和/TTL/MAC/Hop Limit 时必须重算对应校验和并调用 `recomputeEthernetFcs`（否则 FCS 会过期）。
- `stateAt()` 每个事件会 fold 并 clone；seek 性能依赖 50 事件缓存，不要破坏 `TimelineWithInitial.initialState` 路径。
- 场景时长可能因协议真实默认定时器较长（如 TCP 2MSL = 240s、OSPF Dead 40s、MAC 老化 300s）；不要为了演示擅自改数值而不注明——用步骤跳转/倍速/拖动。
- IS-IS 演示帧的 EtherType 置 0 只是没有 LLC 层的占位简化（真实为 IEEE 802.3 LLC ISO-SAP 0xFE），状态/常量/TLV 仍以 RFC 1142/1195 为准；RIP/RIPv2/IS-IS 为后续追加的可选扩展，不要把它们混入需求主线四件套校验之外的虚构数值。
- 单文件 HTML 使用 `scripts/build-single.ts` + Vite 内联插件（不是 `bun build --compile --target=browser`），这是需求 §15.1 允许的 fallback，原因与出口说明记录在 `docs/NOTES.md` §5。
- 链路丢包故障默认确定性 `lossMode: 'first'`（首包必丢，`Link.lossMode` 默认 `first`，支持显式 `every-n`/`random`）；只有显式 `random` 才调用 `sim.rng`。校验器对显式 `random` 变体使用固定 `LOSS_SEED_SET`（9 个种子）逐一校验；`tests/content/content.test.ts` 断言当前内容在种子集合下丢包场景事件一致，并覆盖 random 变体的种子报错路径，改默认种子、文案或丢包实现时务必保持相关测试通过。
- 每个 active 的 `loss` 故障在任意变体（含全部故障、参数×故障组合、random 种子集合）中都必须有至少一个可见且 `when.fault === faultId && active !== false` 的兜底步骤，否则校验器报 `Active loss fault has no visible explanation step`；若同一链路同时被 `link-down` 遮蔽，使用 `when.alsoFaults` 区分丢失事件与遮蔽说明步骤，不要删除覆盖校验或伪造 `net.drop`。

## 5. 提交前检查

```bash
bun run rfcs:download
bun x tsc --noEmit
bun test
bun run validate
bun run build && bun run build:single
```

并在 `docs/RFC-CHECK.md` / `docs/NOTES.md` 更新核对与验收结果（README 面向外部用户，不记录内部验收细节）。不要删除或绕过 `tests/content/content.test.ts` 的校验。

# 实现与交付注意事项汇总

> 本文件汇总实现过程中发现的需求/RFC 冲突、可选协议扩展、演示简化与 UI 注意事项，便于后续维护对照。

## 1. 需求文档与 RFC 冲突（以 RFC 为准，详见 `docs/RFC-CHECK.md`）

1. **EVPN Type 5**：需求把 EVPN 路由类型 1–5 都归到 RFC 7432；RFC 7432 §7 只定义类型 1–4，**类型 5（IP Prefix）由 RFC 9136 §3 定义**。实现标注为 RFC 9136 §3。
2. **BGP 选路顺序**：需求注称 RFC 4271 在 IGP 开销到 NEXT_HOP 之后不再规定、最小 Router ID/邻居地址属厂商实践；**RFC 4271 §9.1.2.2 f) 规定最小 BGP Identifier、g) 规定最小邻居地址**，只有更后续的“最老路由”等才是厂商实践。实现完整按 §9.1.2.2 a)–g) 比较并可视化淘汰原因。
3. **快捷键 1–4 vs 三个抽屉标签**：需求 §8.2.4 只有 3 个标签，§8.4 写 1–4；实现为 1/2/3 切三个标签，4 折叠/展开抽屉。
4. **IPv4 DSCP/ECN**：不是与 RFC 791 冲突，而是原 ToS 8 位按 RFC 2474 §3 / RFC 3168 §5 划分；字段出处已分别标注。
5. **OSPF 定时器**：RFC 2328 §C.3 给出 LAN Hello 示例 10 秒、Dead 建议为 Hello 的整数倍（如 4×=40 秒）；场景默认 10/40 并注明 40 秒为常见厂商默认。接口 cost 16 位无符号；参考带宽/100Mbit/s 标注为厂商实践。
6. **MAC/ARP 老化默认 300 秒**：IEEE 802.3/RFC 826 未规定统一数值，已注明为厂商常见默认。
7. **VXLAN 50 字节开销**：由 RFC 7348 §5 头部长度 14+20+8+8 推导（RFC 原文未直接打印 50），实现中已注明。
8. **RFC 原文按需下载**：`docs/rfcs/*.txt` 已通过 `.gitignore` 排除（仓库仅保留 `docs/rfcs/README.md` 索引），避免上传 GitHub 时体积过大（约 4.9MB）。协作者运行 `bun run rfcs:download`（或 `bun scripts/download-rfcs.ts [--force] [--out DIR] [--delay MS]`）按索引串行下载；默认每次请求间隔 300ms、遇 429/5xx 退避重试，避免给服务器造成负担；下载文件保持未修改并保留版权声明。
9. **IEEE 标准文本**：802.3 / 802.1Q / 802.1D / 802.1AX / 802.1AB 受版权保护未随仓库分发；`docs/rfcs/` 仅保留 RFC 索引，原文按需下载。IEEE 数值标标准号；LACP 端口状态机明确标为教学抽象（标准本身用状态位）。

## 2. 可选/扩展协议（后续需求追加）

- **OSPFv3**（独立章节 `rt.ospfv3`，4 个场景：`ospf.v3-neighbor` 邻居建立、`ospf.v3-dr` DR/BDR 选举（非抢占）、`ospf.v3-flood-spf` LSA 泛洪与 IPv6 SPF 路由、`ospf.v3-converge` 链路故障重收敛）：RFC 5340 16 字节首部、IPv6 Next Header 89、IPv6 上层校验和、Hello 36 字节固定部分（另含可变邻居 Router ID 列表载荷）、ff02::5/ff02::6 组播、16 位 LS Type 与 LSA 类型 0x2001/0x2002/0x2003/0x2004/0x4005/0x2007/0x0008/0x2009；不再放在 OSPFv2 章节下面。接口额外支持 `ipv6Prefix`（全局前缀）用于 Intra-Area-Prefix-LSA 0x2009 与 IPv6 路由表，链路本地地址仍用 `ip`（fe80::）作为 Hello 源地址；Link-LSA 0x0008 严格只泛洪到接口所属本地链路，不跨链路；SPF 路由下一跳使用邻居链路本地地址，来源标记 OSPFv3。
- **RIP / RIPv2**（章节 `rt.rip`，场景 `rip.v1-basic`、`rip.v2-update`）：RFC 1058 / RFC 2453，UDP 520、4 字节首部、20 字节 RTE、metric 1–15/16、30/180/120 秒定时器、RIPv2 无类掩码/Route Tag/Next Hop/224.0.0.9 组播/认证 AFI 0xFFFF type 2 simple password。
- **IS-IS**（章节 `rt.isis`，场景 `isis.l1-convergence`）：RFC 1142 / RFC 1195，公共首部 8 字节、P2P IIH 20 字节、L1 LSP 27 字节、PDU 类型 15–27、LSP Fletcher 校验和（从 LSP ID 起覆盖 Remaining Lifetime 之后字段）、常量 MaxLinkMetric=63/MaxPathMetric=1023/MaxAge=1200/ZeroAgeLifetime=60/ReceiveLSPBufferSize=1492/AllL1ISs=01-80-C2-00-00-14/AllL2ISs=01-80-C2-00-00-15/ISO-SAP=0xFE、IP TLV 128–133。
- **IS-IS 演示简化**：真实 IS-IS 封装在 IEEE 802.3 LLC（ISO-SAP 0xFE）之上而非 Ethernet II EtherType；演示模型无 LLC 层，EtherType 置 0 占位并已在场景 notes 与 `docs/RFC-CHECK.md` C11 记录；`holdingTime=30s` 与链路度量 `10` 是场景示例值，不是 RFC 强制默认。
- 章节标题不标注“可选/插入章节/可选扩展”等后缀；是否可选只记录在文档与说明中。

## 3. 内容与 RFC 核对规则

- RFC 原文索引在 `docs/rfcs/README.md`；`docs/rfcs/*.txt` 不随仓库提交，用 `bun run rfcs:download` 按需下载（新增 RFC 先补索引再下载核对）。
- 数值型事实由 `src/engine/defs.ts` 单一数据源维护，每条 `rfc` 非空且格式合法；新增/修改必须加 `tests/engine/constants.test.ts` 断言。
- 不确定就标 TODO 并回报，解决后清除再提交；内容校验 §12.3 禁止占位符残留。
- 场景 `bind`/`focus`/富文本标记引用必须可解析；所有参数与故障变更后需可重跑；同输入同参数两次运行时间线完全一致。
- 原始需求文档与核对记录位于 `docs/hopwise-requirements.md`、`docs/RFC-CHECK.md`，`design/` 已迁移清空。

## 4. UI / 交互实现注意事项

- **位图与刻度对齐**：报文检查器每层的 `.bit-scroll` 统一承载刻度尺 `.bit-ruler` 与各行 `.bit-grid`，两者同宽（共享 32 列 `repeat(32, minmax(0,1fr))` 网格）并一起横向滚动；刻度 0/8/16/24 居中压在对应位边界、32 右对齐，底部每 bit 细刻度 + 每 8 bit 主刻度；字段块水平 margin 为 0，边缘与列边界严格对齐（`min-width: 560px` 保证窄抽屉下可读并可横向滚动）。
- **尺寸稳定（border-box）**：全局 `*, *::before, *::after { box-sizing: border-box; }`；报文检查器字段块固定 `height: 26px`，hover/active 不改 border 宽度（用颜色、底色透明度、内嵌 `box-shadow`），外框尺寸不变。
- **hover 同色系**：字段块用 `--field-color`（所属协议层颜色）；hover 边框与内嵌描边保持同色系并叠加 12% 同色底，不跳到无关主色；active 选中才用 `--primary`。
- **Tooltip**：术语用 Kobalte Tooltip 且 `placement="bottom"`（显示在当前元素下方）；字段 hover 用跟随指针的 fixed 浮动 tooltip（避开视口右/下边缘，空间不足时翻到上方），不再统一堆到面板顶部；只有锁定的字段详情显示在检查器顶部信息区。
- **滚动**：目录、参数/故障面板、讲解正文/看点/notes、抽屉内容、表格、状态机实例列表、hex dump、位图横滚都有 `overflow: auto`；flex 子项加 `min-height: 0`；Kobalte Tabs 根 `.drawer-tabs` 设为 `height:100%; min-height:0; flex:1` 才能使 `.drawer-content` 在拖拽高度变化时真正滚动。
- **左侧目录折叠**：`App.tsx` 根据 `sidebarCollapsed()` 动态设置主网格列宽 `56px` / `248px`，折叠后舞台与抽屉确实扩展占用释放空间。
- **选中项无左侧边框**：目录选中场景只用浅主色背景，不加左侧 border/inset 色条。
- **时间轴进度条**：`.timeline-range` 去掉浏览器原生黑色轨道，改为 `appearance: none` + 4px 圆角中性轨道，已过部分用 `--primary`（`--progress` 变量驱动）；thumb 为 14px 白底 `--primary` 描边圆钮，居中于轨道（`margin-top: -5px`），并覆盖 WebKit/Firefox 伪元素与 focus-visible 样式。
- **滑块对齐**：Kobalte Slider thumb `top: 50%; margin-top: -7px` 与 4px 轨道垂直居中（保留 Kobalte 内联 `translateX(-50%)`）。
- **舞台拖动/缩放**：SVG 外层 `<g transform="translate(pan) scale(zoom)">`；指针拖动平移（移动 >3px 才算拖动，避免误触发点击选择），滚轮以指针位置为中心缩放（0.35×–4×），工具栏提供缩小/百分比/放大/适应重置；切换场景自动重置。
- **点击节点总是切到表视图**：`Stage.tsx` 点击任意节点都会展开抽屉并切到 Tables 标签（即使该节点没有表或表为空）；优先选当前事件的表类型（仅当事件属于该节点且该表存在），否则选节点第一张表，节点无表时清空表选择。`TablesPanel` 对没有任何表的节点显示 `noTable` 空状态，事件表类型只在事件节点等于当前节点时作为回退，避免沿用上一个节点的表类型。
- **焦点在导航按钮时保留方向键快捷键**：按钮增加 `data-nav-shortcut="true"`（时间轴上一事件/播放/下一事件、讲解栏上一步/下一步）；`App.tsx` 通过 `shortcuts.ts` 的 `shouldIgnoreShortcutForFocus` 放行这些控件上的 `←/→` 与 `Shift+←/→`，分别切换事件/步骤而不是被按钮焦点吞掉，`Space` 仍由原生按钮行为处理；补充 `tests/app/shortcuts.test.ts`。
- **状态机图放缩/平移**：FsmPanel 同样支持指针拖动平移、滚轮以指针为中心缩放（0.35×–4×）以及右上工具条缩小/百分比/放大/适应重置；切换状态机实例自动复位；画布上滚轮阻止外层抽屉滚动。
- **拖动只在空白处生效**：舞台与状态机画布的平移只在空白区域按下指针时启动；节点、链路、报文、状态与迁移线标记 `data-stage-hit` / `data-fsm-hit`，在元素上按下不会启动平移或抢占指针，保证元素始终可点击（不会出现从元素拖动导致点击失效）。
- **缩放工具条对齐**：工具条用 `align-items: center`，中间百分比徽标固定为与 `icon-btn` 相同的 32px 高度并居中对齐。
- **去除重复控件**：讲解上一步/下一步只在右侧讲解栏保留（时间轴右侧不再重复，仍支持 Shift+←/→ 快捷键）；目录折叠只在顶栏保留（侧栏头部与折叠栏不再重复按钮）；抽屉折叠只在抽屉标签栏保留（舞台工具栏不再重复）；报文检查器层级头部不再重复显示 bit 数（统一在层底部显示）。
- **高亮互斥**：所有面板共享单一 `highlight` 状态；Esc/点击舞台空白清除；单步/拖动/播放时间变化后各面板统一读取 `simState()`（即 `stateAt(t)`）。
- **顶栏标识图例**：语言切换按钮左侧新增“图例/Legend”按钮，点击用 Kobalte Dialog 弹出标识图例窗口（协议层色条/缩写、节点形状与选中状态、链路 up/down/标签、报文与 VXLAN 封装、字段 hover/computed/选中行、表行增删改标记、时间轴事件形状、状态机 current/traversed/untraversed），内容随双语切换并带滚动。
- **术语标记解析**：`ExplainPanel.renderMarkup` 在 `term` 分支处理后漏更新 `last = MARKUP_RE.lastIndex`，导致 `[[term:...]]` 原文在正文末尾重复泄漏；已在 `continue` 前同步游标修复，富文本只输出术语按钮与说明文字。
- **报文检查器无顶部重复信息**：悬浮 tooltip 已展示字段名称/取值/描述/出处，锁定高亮字段时不再在检查器上方额外渲染 `.field-info` 重复信息块。
- **步骤可见性与严格 bind 校验**：`ExplainStep` 新增可选 `when`（按参数值或故障激活状态隐藏步骤，如 `lacp.mode=active`、`fault.link.down` 关闭时）；`visibleSteps` 统一驱动讲解栏、步骤计数、时间轴 step 标记、步骤导航与无步骤提示。`eventsForStep(..., {strict:true})` 关闭缺事件回退；校验器默认时间线、参数变体、故障变体与关键多变量组合（每个参数极值与全部故障、全部参数取 min/max 极值与全部故障）都按严格模式检查当前可见步骤，且对 `when` 引用做参数/故障存在性与取值校验；变体下还要求可见步骤按事件索引严格递增且至少有一个可见步骤。链路丢包故障默认采用确定性模式（`lossMode: 'first'` 首包必丢；可显式配置 `every-n` 或 `random`），时间线与种子无关。LACP passive 时隐藏 `lacp.pdu`/`lacp.attached`，其余步骤正文动态说明 passive 行为；破坏性故障下无事件可绑定的步骤按 `fault` 条件隐藏并补充故障专用兜底步骤（如 `tcp.retransmit` 的 `rto.link-down`、`ospf.neighbor` 的 `ospf.link-down`），全部隐藏时讲解栏给出“无可见步骤，请看时间轴”提示。
- **讲解引用点击兜底**：`applyFocusRef` 在当前时刻找不到字段/报文/表行/状态时，会通过 `focusTarget.ts` 在时间线事件中寻找最近的相关事件并跳转过去（保持高亮/选中），解决“先讲后发生/刚撤销对象”点击无反应的问题；`focusTarget.test.ts` 覆盖字段、已撤销路由行、未来状态迁移。
- **拓扑端口标注**：`Stage.tsx` 在每条链路两端按节点形状（主机/交换机矩形、路由器圆、VTEP 六边形）计算边界点，绘制端口小圆点与带接口名的胶囊标签（来自 `topology.nodes[].ifaces[].name`，如 `eth0`/`p1`）；链路 hover/高亮时端口同步高亮。端口层 `pointer-events:none`，不阻挡节点、链路和报文点击。
- **引导头部对齐**：`.k-dialog-title` 的后置 margin/line-height 会覆盖普通类，改用 `.onboarding-head .onboarding-slide-title` 重置并 flex 居中，确保“引导”徽标与标题垂直居中。
- **首次访问使用引导**：初始化后自动弹出 4 页引导（舞台交互、步骤 vs 事件、回放/表视图/状态机、实验参数与辅助功能），支持上一步/下一步/关闭/“跳过，不再显示”；关闭或完成后把 `hopwise.onboarding.v1=dismissed` 写入 `localStorage`，后续不再自动弹出；顶栏新增“引导”按钮可手动重新打开（不受 dismissed 标记限制）。存储不可用或抛异常时安全降级，并有 `tests/app/onboarding.test.ts` 覆盖。
- **顶栏“关于”弹窗**：主题切换按钮右侧新增“ⓘ 关于/About”按钮，Kobalte Dialog 展示一两句项目简介与项目地址链接 `https://github.com/wukgdu/hopwise`（新窗口打开并带 `rel=noopener noreferrer`），标题栏固定、内容中英双语。
- **布局固定**：舞台/讲解栏宽度在宽屏稳定，图例置于 SVG 图外底部，不遮挡节点；最小字号 12px，面板背景使用中性色。

## 5. 构建 / 交付注意

- `bun run rfcs:download` 按 `docs/rfcs/README.md` 的索引下载被引用的 45 份 RFC 原文到 `docs/rfcs/`；`docs/rfcs/*.txt` 已加入 `.gitignore`，仓库只保留 README 索引；下载脚本串行请求并默认间隔 300ms、失败/限流退避重试。
- **GitHub Pages 部署**：`.github/workflows/deploy.yml` 在 push `main` 时运行 `bun test`、`bun run validate`、`bun run build`，并用 `configure-pages` / `upload-pages-artifact` / `deploy-pages` 发布 `dist/` 到 `https://wukgdu.github.io/hopwise/`。仓库 Settings → Pages → Source 选择 GitHub Actions；`base: './'` 相对路径 + hash 路由适配 `/hopwise/` 子路径，无需 404 fallback。
- `bun run dev` 使用 `bun --bun x vite`（本环境无全局 `bunx`，等价于 `bunx --bun vite`）。
- 单文件 HTML 使用 `scripts/build-single.ts` + Vite 内联插件 fallback（需求 §15.1 允许），不是 `bun build --compile --target=browser`；产物 `dist-single/index.html`。
- 按后续要求**不再生成 Bun 可执行程序**：已移除 `build:exe` 脚本、`server.ts`、`gen-assets.ts`、`src/generated/` 与 `hopwise` 二进制；目前只保留静态站点与单文件 HTML 两个出口。
- `bun test`（当前 129 项）、`bun run validate`（0 errors/0 warnings）、`bun run build` / `build:single` 均已通过（不再生成 Bun 可执行程序）。
- 过长时间线（TCP 2MSL 240s、OSPF Dead 40s、MAC 老化 300s）保留协议真实默认值，不篡改；通过步骤跳转/拖动/倍速观察。

## 6. 评审问题修复记录

- **IPv4 分片真实切分与重组**：按 MTU 截取真实 IPv4 载荷字节，首片携带 UDP 首部 + 开头数据，后续分片仅携带剩余数据（各片字段 `totalLen/bitLength/FCS` 一致）；目的主机按源/目的/标识/协议缓存并按偏移/MF 重组，收齐后只向上层交付一次 UDP；每个分片仅做一次 ARP 解析。
- **性能与 seek**：`stateAt` 改为持久化 copy-on-write 增量折叠 + 按需 50 事件检查点，帧间仅构造浅层视图更新在途 `progress`；实测 stp/lacp 首次 217/322 ms → 约 16/10 ms，单次前进/后退约 0.06 ms，同 k 帧 0.00 ms。参数 Slider 用 `onChange` 预览 + `onChangeEnd` 才 rerun；rerun 保留播放时间/播放状态。
- **载荷保留与 FCS/hex**：`Layer.payloadBytes` 随层保留并在 clone 中复制；`packetContentBytes`/Ethernet FCS/hex dump 覆盖完整载荷与嵌套层；校验和/转发改写后通过 `recomputeEthernetFcs` 重算 FCS。
- **参数/故障下绑定稳健性**：`eventsForStep` 在 `{strict:true}`（校验器使用）下目标事件缺失即返回空并由校验器报错，运行时讲解栏/时间轴仍保留未传 strict 的“回退到最后一个事件”兼容兜底；校验器对每个 number min/max、select 每个选项、boolean true/false、每个故障单独运行，并追加“全部故障”“每个参数极值 × 全部故障”“全部参数取 min/max 极值 × 全部故障”的组合检查，验证所有可见 step.bind 可解析、顺序递增且变体至少有一个可见步骤；丢包故障默认确定性首包丢弃，不再依赖 PRNG 种子；显式 `random` 模式才消耗种子随机数，并有独立引擎测试覆盖；`arp.proxy` 关闭与 IPv4 TTL 超时产生明确的 `proto.decision`；正文支持 `[[param:id]]`/`[[mtu:link]]`/`[[fragmax:link]]` 动态取值（如 `fault.mtu400` 时 MTU=400、最大载荷=376）。
- **状态/事件体积**：`state.packets` 保留在途包 + 最近 32 个包；字段静态双语元数据设为 non-enumerable（仍可直接访问，JSON 快照不重复）；事件 `data.packet` 改为 non-enumerable 引用 + `ev.packet` id（JSON 只留 id）；移除未使用的 `previousTimeline`。stp/lacp 终态 JSON 分别从约 1.46/2.82 MB 降至约 100/148 kB，events JSON 从约 3.18/5.77 MB 降至约 373/215 kB。
- **低优先级细节**：README 场景总数/包体积/路由说明更新；`vite.config.ts` 设置 `chunkSizeWarningLimit: 600`（主包约 174 kB gzip / 537 kB raw）；全局快捷键忽略 `button/a/input/textarea/select/summary/contenteditable` 与修饰键，按钮上 Space 不再被播放拦截；移除 `validate.ts` 的 `ospf.neighbor` 特例并实现 `allScenarioRefs` 引用校验。
- **事件小步骤导航**：同一时间戳存在多个事件时，旧 `prevEvent` 按时间计数会反复停在同组事件的一个下标导致左方向键回不去；现按当前 `currentEventId` 在事件数组中的实际位置前后移动，`←/→` 与时间轴按钮可逐个经过同时间戳事件并返回（`adjacentEvent` + 回归测试）。底部时间轴提供带文字的“← 上一事件 / 下一事件 →”按钮与 `事件 n / total` 计数，并在首尾事件禁用对应按钮。
- **讲解步骤与时间顺序统一**：全部 44 个场景的 step.bind 已校正为严格递增的时间线事件（此前 24 个场景存在 step 绑错事件或前进时回跳，部分步骤标题/焦点与实际绑定事件不符）；重新排列了 STP/LACP/VLAN/VXLAN 中需要保持讲解顺序的步骤，`validateScenario` 新增“每一步必须推进到更后的事件”校验并加回归测试。
- **TCP 数据 ACK 方向**：接收 DATA 段后原先用 `!atClient` 从错误端点回 ACK（服务端收到数据却由客户端发 ACK，导致客户端永远收不到确认、RTO 退避链不取消）；已改为由接收端（`atClient`）回 ACK，并加测试验证 ACK 方向及收到 ACK 后取消后续重传。
- **第二轮复核补修（STP/BGP/长度校验/FCS/IPv4 分片/健壮性）**：
  - STP 泛洪防护补齐未知单播分支并改为按 L2 复制显式携带 `floodVisited`，L3 转发不再继承；三交换机广播/未知单播环均在有限事件内终止，阻塞端口零转发与链式 SPF 成本测试保持通过。
  - BGP 撤销链路确认从空候选触发：所有已存在 `bgp.adjRibOut` 行的邻居都会收到 Withdrawn Routes UPDATE 并清理表项，沿 R1→R2→R3 传播。
  - OSPFv2 之前发送时 `stripMeta` 误删 `ospf.packetLen`，且 Hello 邻居列表未序列化；已按实际序列化字节计算 IPv4 totalLen/OSPF Packet Length/checksum，并在 Hello 载荷中写入 4 字节邻居 Router ID。OSPFv3 Hello 同样写入邻居 Router ID 并按实际字节计算长度/校验和。
  - FCS 统一：BGP/RIP/VXLAN 在构建后写入 TCP/UDP 校验和、IPv6 在写入 ICMPv6 校验和及逐跳改写 Hop Limit/MAC 后均调用 `recomputeEthernetFcs`；VXLAN 外层 UDP 校验和改为覆盖完整序列化 UDP 数据报（含内层帧与载荷）。
  - 修复 `makeEthFrame` 忽略外层 `payloadBytes` 以及 VLAN `taggedCopy`/`unitagCopy` 丢失 UDP 载荷的问题，保证 L2/VLAN 帧的 IPv4 totalLen、UDP length 与 FCS 一致。
  - 全量 18 章 44 场景审计：Ethernet FCS、IPv4/IPv6/UDP/TCP/BGP/OSPF/OSPFv3 长度、IPv4/TCP/UDP/ICMP/ICMPv6/OSPF/OSPFv3 校验和、分片重组与 DF→ICMP 3/4 均无异常；`bun test` 129 项通过、`bun run validate` 0 errors/0 warnings。
- **变体步骤编排与死引用修复**：变体校验新增可见步骤单调性与非空检查后，修复 31 处变体问题：对故障/参数下不适用步骤补 `when`（如 STP 非 RSTP/断链、LACP 故障、Ethernet 断链、IPv4 TTL=1/丢包、ICMP/ICMPv6/DHCP/TCP/BGP/VXLAN 故障），对缺事件步骤改用稳定的 `at` 绑定或改绑同刻存在的 `explain.marker`/决策事件（STP failover、LACP member-down、IPv4 LPM/分片、RIP、OSPFv3 DR 等），并补充故障专用兜底步骤（如 `tcp.retransmit`、`ospf.neighbor`、DHCP/TCP/BGP/VXLAN/ICMP/IPv4/IPv6 故障）；同时修正 `tcp.rst`、`dhcp.renew`、`lpm` 等默认绑定语义，移除 `tcp.retransmit` 中场景内不存在的 `[[field:udp.dstPort]]` 死引用，字段富文本校验改为要求该字段出现在当前场景时间线中。
- **多变量组合校验与丢包确定化**：新增全部故障、每个参数极值 × 全部故障、全部参数 min/max 极值 × 全部故障组合校验；修复 `ipv4.lpm` 组合下 `lpm.ttl-expired` 在 `ipv4.ttl=1` 且 `fault.pc-a.route` 丢包时仍显示的问题（补故障条件并增加提前丢包兜底）；对 ARP、IPv6 ND、ICMP ping、DHCP、TCP 握手等丢包场景在故障下隐藏受丢包位置影响的具体步骤，改由通用丢包兜底解释。随后将链路丢包改为 `LossMode` 确定性模式：`Link.lossMode` 默认 `'first'`（丢失首个经过该链路的报文）、支持 `'every-n'`（每 N 包丢 1 包）与显式 `'random'`（才使用带种子 PRNG）；`FaultSpec`/`LinkSpec` 可配置 `lossMode`/`lossEvery`，`Sim` 内按链路维护发送计数。删除 `GUARANTEED_LOSS_SEED` 及校验器种子重跑逻辑，新增 `tests/engine/loss.test.ts` 覆盖三种模式，并在 `content.test.ts` 对 9 个种子断言丢包场景事件完全一致。
- **故障文案与丢包模式展示**：11 个丢包故障统一改为确定性“首包必丢”标签/描述并显式设置 `lossMode: 'first'`；兜底步骤正文改为陈述实际首包丢弃对象（ARP 请求、NS、RS、DHCPDISCOVER、下一跳 ARP 等），不再使用“可能被丢弃/50%”概率口径；`arp.age` 与 `dhcp.renew` 在首包丢失导致缓存/地址不存在时隐藏。`Stage.tsx` 链路标签按 `lossMode` 显示当前模式（首包必丢 / 每 N 包丢 1 包 / 随机百分比），确定性模式不显示百分比；图例 `legendLinkLabel` 同步更新。
- **显式 random 丢包种子覆盖**：`validate.ts` 导出固定 9 种子集合 `LOSS_SEED_SET = [0x5eed, 35, 1, 2, 7, 42, 123, 2024, 99991]`；校验器通过有效链路/故障判定 `lossMode === 'random'` 的变体并对集合内每个种子逐一校验 bind/顺序/可见步骤，`content.test.ts` 断言集合大小 8–16、唯一且含默认种子，并新增测试确认 random 变体会输出 `@seed=` 校验错误；当前内容仍全部为确定性模式，多变量/种子覆盖与 `SimOptions.seed` 仅保留给显式 random 模式。
- **丢包故障讲解覆盖校验与补步骤**：校验器在变体检查中对每个 active 的 `loss` 故障要求存在可见步骤满足 `when.fault === id && when.active !== false`，否则报 `Active loss fault has no visible explanation step`；`StepCondition` 新增 `alsoFaults?: Record<string, boolean>`（附加故障条件，全部匹配才可见）用于链路断开与丢包同时激活时遮蔽丢包事件的组合。补齐 `udp.ports-checksum` 的 `udp.loss`（播放头落在 `net.drop(loss)`）、`rip.v1-basic` 的 `rip.loss`（播放头落在 `net.drop(loss)`）以及 `rip.loss-down`（链路断开遮蔽丢包）与 `icmp.ping` 的 `echo.ttl-loss-inactive`（TTL=1 + L2 丢包时实际是 TTL 超时丢弃）；新增合成场景测试验证 active loss fault 无 fault-specific 可见步骤及 `active: false` 不算覆盖。
- **事件摘要、报文落点与检查器跟随事件**：新增 `src/app/eventSummary.ts` 统一生成事件摘要（中文界面下翻译全部事件类型、动作、原因、协议决策、定时器、表类型与状态机名称，仅保留协议缩写/状态名/节点/链路/报文/表行 ID 等技术标识；英文界面保留原技术 token）（`net.tx` 显示发出节点/端口 → 目标、链路、报文 ID；`net.rx` 显示来源 → 目标/入端口、链路、报文 ID；`net.flood` 显示入端口、原因、泛洪出端口；其余 `net.drop`/`net.link`/`app.send`/`app.recv`/表/协议/状态/定时器事件也带出关键字段），舞台顶部事件摘要与时间轴 tick title 共用。`setTime` 在当前事件 ID 变化时同步 `selectedPacket`/高亮到该事件报文，报文检查器不再停留在旧报文（无报文事件显示无报文）；`Stage.tsx` 报文位置改为链路两端节点边缘的端口点（发出事件落在出接口、到达事件落在入接口），当前事件报文强制显示 `协议缩写 · 报文ID` 标签并高亮，当前事件关联链路同步高亮；从而同时间戳的 `p-1-p2`/`p-1-p3`（事件 8/9）在摘要、舞台位置、高亮和检查器中都可区分。新增 `tests/app/eventSummary.test.ts` 覆盖。
- **十六进制转储包含以太网 FCS**：`packet.ts` 新增 `layerTrailerBytes`/`packetFrameBytes`（不改动用于 FCS 计算的 `packetContentBytes`），遍历嵌套载荷后追加各层 trailer；`Inspector.tsx` 的十六进制转储改用 `packetFrameBytes`，按钮提示说明按字节显示完整帧（偏移 + 十六进制 + ASCII）。修复 MAC 学习场景首帧等在字段面板显示 `eth.fcs=0x...` 但转储末尾缺少 4 字节 FCS 导致“对不上”的问题，并补充 `packet.test.ts` 回归。
- **示例载荷与十六进制转储说明**：L2 演示帧载荷由占位 `ABCD` 改为长度相同的 `DEMO`（`44 45 4D 4F`，`ethernetActions.ts`/`vlan.ts`），并在 `ethernet.mac-flood` 的 `eth.frame` 正文/notes 明确说明载荷是演示数据、UDP 校验和 0 表示 IPv4 下未计算校验和；报文检查器在层字段下方新增载荷块（直接显示十六进制字节与 ASCII，无需打开十六进制转储），十六进制转储下方新增 `hexDumpNote` 说明偏移/ASCII 列及示例载荷语义。
- **UDP 讲解锚点修正（方案 1）**：`udp.ports-checksum` 的 4 个讲解步骤从 ARP 事件改锚到第一个/第二个 UDP 报文事件（`udp.header: net.rx#3`、`udp.checksum: app.recv#3`、`udp.demux: net.rx#4`、`udp.ip-frag: app.recv#4`）；丢包故障下首个 ARP 请求被弃后 UDP 事件整体后移，`udp.loss` 移到步骤数组最前（`net.drop#1`）以保持严格递增（默认 13<14<17<18，丢包 3<18<19<20<21）。新增回归测试验证默认/丢包两态下 4 步锚点上的 focus 字段都存在，不再依赖跨时间回退；未改动引擎 bind 语法。
- **极端组合讲解偏薄（THIN）复核结论（保留，不补步骤）**：按参数极值、参数对、全部故障与参数×全部故障共 65 个唯一变体出现可见步骤 ≤1/3；逐条归为以下 11 组，均已有稳定兜底/基线步骤，故保留而非虚构不存在的事件步骤。

| 场景 | 变体组 | 可见/总步骤 | 保留步骤 | 结论 |
|---|---|---|---|---|
| ipv4.hop-by-hop | `ipv4.ttl=min`、`fault.ttl1`、`params:lo`（3） | 2/6 | IPv4 首部 + TTL 超时兜底 | 保留：TTL=1 时后续逐跳步骤不适用 |
| ipv4.lpm | `ipv4.ttl=min`、`params:lo`（2） | 2/7 | 候选路由表 + TTL 超时兜底 | 保留：TTL=1 时不会到达下一跳 |
| ipv4.lpm | `pc-a.route`、`allFaults`、TTL min/max×allFaults、params lo/hi×allFaults（6） | 2/7 | 候选路由表 + 提前丢包兜底 | 保留：丢包位置随模式/参数变化，具体匹配由兜底解释 |
| ipv4.fragment | `ipv4.ttl=min`、`params:lo`（2） | 2/6 | 大报文入 R1 + TTL 超时兜底 | 保留：TTL=1 时不进入分片 |
| icmp.ping | `ipv4.ttl=min`、`params:lo`、TTL min+size min/max（4） | 2/7 | Echo 请求 + TTL 超时兜底 | 保留：TTL 超时替代 Echo 应答路径 |
| icmp.ping | `fault.drop`、`allFaults`、TTL max+allFaults、size min/max+allFaults、params hi+allFaults（6） | 2/7 | Echo 请求 + 丢包兜底 | 保留：丢包位置不确定，保留通用丢包说明 |
| dhcp.dora | `link.loss`、`allFaults`、leaseSeconds/offeredIp 极值+allFaults、params lo/hi+allFaults（8） | 2/6 | DHCPDISCOVER + 首包丢包兜底 | 保留：首包 DISCOVER 丢弃后 DORA/续租路径不成立 |
| tcp.handshake-data | `link.loss`、`allFaults`、window/mss min/max+allFaults、params lo/hi+allFaults（8） | 1/5 | 握手丢包兜底 | 保留：确定性首包丢弃使握手未建立，仅兜底必要 |
| tcp.retransmit | `link.down`、`allFaults`、window/mss/rto min/max+allFaults、params lo/hi+allFaults（10） | 1/5 | 链路断开兜底 | 保留：链路断开时无数据段/RTO 可讲 |
| tcp.rst | `link.down`、`allFaults`、window/mss min/max+allFaults、params lo/hi+allFaults（8） | 1/3 | 链路断开与 RST 未送达兜底 | 保留：握手未完成、RST 无法送达对端 |
| ospf.neighbor | `link.down`、`allFaults`、hello/dead min/max+allFaults、params lo/hi+allFaults（8） | 1/6 | 链路断开无邻接兜底 | 保留：链路初始断开时无法形成邻接 |

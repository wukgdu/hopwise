# Hopwise（逐跳）

**来学网络吧！把协议、报文和逐跳转发做成可播放、可动手实验的可视化时间线。**

在线体验：[https://wukgdu.github.io/hopwise/](https://wukgdu.github.io/hopwise/)

Hopwise 是一个面向网络协议学习的可视化工具：把报文结构、逐跳转发、路由收敛等过程拆开、慢放、逐步讲清楚，还可以修改实验参数、注入链路故障，直接观察协议会怎么反应。

## 你可以用它做什么

- **逐跳看懂报文**：在拓扑舞台上观看报文发送、转发、泛洪和丢弃，点击报文可查看 32-bit 位级字段布局、十六进制转储和 VXLAN 嵌套封装。
- **跟着讲解学**：右侧步骤讲解会同步高亮舞台节点、链路、字段、表项和状态机，支持上一步/下一步与事件跳转。
- **观察协议内部状态**：查看 MAC/ARP/路由/邻居/LSDB/RIB 等表项变化，以及 TCP、OSPF、BGP、IS-IS 等状态机迁移路径。
- **动手做实验**：调整 TTL、Hello/Dead 间隔、优先级、链路开销、MTU、窗口大小、VNI 等参数，或开关链路故障、丢包、路由撤销等故障注入，实时重跑仿真。
- **中英双语与浅/深色主题**：整页一键切换中英文和主题；顶栏“图例”弹窗解释所有颜色、形状与标记。

## 支持的内容

共 18 个章节、44 个可播放场景：

- **二层**：Ethernet、VLAN（IEEE 802.1Q）、STP/RSTP、LACP
- **三层**：ARP、IPv4（含分片与重组）、ICMP、IPv6（ND/SLAAC/逐跳转发）、DHCP
- **传输层**：UDP、TCP（握手、挥手、重传、拥塞控制、RST）
- **路由**：OSPFv2、OSPFv3、BGP、RIP/RIPv2、IS-IS
- **隧道与数据中心**：VXLAN、EVPN

## 操作提示

- 舞台支持**鼠标拖拽平移**、**滚轮以指针为中心缩放**（35%–400%），右上角可适应窗口重置。
- 鼠标悬浮报文检查器里的字段会显示跟随指针的说明浮层；点击字段、表行、链路或状态可锁定高亮。
- 底部时间轴支持播放/暂停、拖动定位、倍速播放和“上一事件/下一事件”按钮（显示当前事件序号）；步骤定位可点击右侧“上一步/下一步”或使用快捷键。
- 快捷键：`Space` 播放/暂停 · `←/→` 切换事件 · `Shift+←/→` 切换讲解步骤 · `Home/End` 跳到首尾 · `1/2/3` 切换抽屉标签 · `4` 折叠/展开抽屉 · `L` 切换语言 · `Esc` 清除高亮。

## 本地运行

```bash
bun install
bun run dev          # 开发服务器 http://127.0.0.1:5173
bun run build        # 构建静态站点到 dist/
bun run build:single # 构建单文件 HTML 到 dist-single/index.html
```

技术栈：Solid 2 + Kobalte 2 + Tailwind CSS 4 + Vite + Bun + TypeScript。

## 更多文档

- 项目需求：[`docs/hopwise-requirements.md`](docs/hopwise-requirements.md)
- RFC 原文索引与下载：[`docs/rfcs/README.md`](docs/rfcs/README.md)（`bun run rfcs:download` 按需下载）
- RFC 数值核对与冲突记录：[`docs/RFC-CHECK.md`](docs/RFC-CHECK.md)
- 维护说明：[`AGENTS.md`](AGENTS.md)、[`docs/NOTES.md`](docs/NOTES.md)

## 许可

[MIT](LICENSE)

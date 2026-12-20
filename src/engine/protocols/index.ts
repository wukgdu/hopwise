import type { Sim } from '../sim.ts';
import { ethernetActions } from './ethernetActions.ts';
import { vlanActions } from './vlan.ts';
import { icmpActions } from './icmp.ts';
import { udpActions } from './udp.ts';
import { tcpActions } from './tcp.ts';
import { dhcpActions } from './dhcp.ts';
import { ipv6Actions } from './ipv6.ts';
import { stpActions } from './stp.ts';
import { lacpActions } from './lacp.ts';
import { ospfActions } from './ospf.ts';
import { ospfv3Actions } from './ospfv3.ts';
import { bgpActions } from './bgp.ts';
import { vxlanActions } from './vxlan.ts';
import { evpnActions } from './evpn.ts';
import { ripActions } from './rip.ts';
import { isisActions } from './isis.ts';
import { resolveArp, arpGratuitous, arpAge, arpCacheHitDemo } from './arp.ts';

export type ActionHandler = (sim: Sim, args: any) => void;

const arpActions: Record<string, ActionHandler> = {
  'arp.request'(sim, args) {
    // send ARP request from node to target IP; handled by dispatch
    const from = String(args.from);
    const ip = String(args.targetIp ?? args.to);
    const target = sim.state.nodes[ip] ? sim.iface(ip)?.ip ?? ip : ip;
    resolveArp(sim, from, target, (mac) => {
      sim.emit('proto.decision', {
        node: from,
        data: { kind: 'arp.resolved', ip: target, mac, note: { zh: `ARP 解析完成：${target} → ${mac}`, en: `ARP resolved: ${target} → ${mac}` }, rfc: 'RFC 826' },
      });
    });
  },
  'arp.gratuitous'(sim, args) {
    arpGratuitous(sim, String(args.from), args.ip ? String(args.ip) : undefined, args.iface ? String(args.iface) : undefined);
  },
  'arp.age'(sim, args) {
    const nodes = args.node ? [String(args.node)] : Object.keys(sim.state.nodes);
    for (const n of nodes) arpAge(sim, n, args.ageSeconds);
  },
  'arp.cache-hit'(sim, args) {
    arpCacheHitDemo(sim, String(args.from), String(args.ip ?? args.to));
  },
};

function linkAction(up: boolean): ActionHandler {
  return (sim, args) => {
    const linkId = String(args.link ?? args.linkId);
    sim.changeLink(linkId, up, up ? 'link-up' : 'link-down');
  };
}

export const actions: Record<string, ActionHandler> = {
  ...ethernetActions,
  ...vlanActions,
  ...arpActions,
  ...icmpActions,
  ...udpActions,
  ...tcpActions,
  ...dhcpActions,
  ...ipv6Actions,
  ...stpActions,
  ...lacpActions,
  ...ospfActions,
  ...ospfv3Actions,
  ...bgpActions,
  ...vxlanActions,
  ...evpnActions,
  ...ripActions,
  ...isisActions,
  'link.down': linkAction(false),
  'link.up': linkAction(true),
  'iface.down'(sim, args) {
    const nodeId = String(args.node);
    const iface = sim.iface(nodeId, String(args.iface));
    if (iface) {
      iface.up = false;
      sim.emit('net.link', { node: nodeId, iface: iface.id, data: { ifaceId: iface.id, up: false, reason: 'iface-down' } });
    }
  },
  'iface.up'(sim, args) {
    const nodeId = String(args.node);
    const iface = sim.iface(nodeId, String(args.iface));
    if (iface) {
      iface.up = true;
      sim.emit('net.link', { node: nodeId, iface: iface.id, data: { ifaceId: iface.id, up: true, reason: 'iface-up' } });
    }
  },
  'marker'(sim, args) {
    const data = args.text ? { text: typeof args.text === 'string' ? { zh: args.text, en: args.text } : args.text } : {};
    sim.emit('explain.marker', { node: args.node ? String(args.node) : undefined, data });
  },
};

import type { ChapterId, Scenario } from '../engine/types.ts';
import { chapterMeta, type ChapterModule } from './schema.ts';

export interface CatalogChapter {
  id: ChapterId;
  title: typeof chapterMeta[ChapterId]['title'];
  summary: typeof chapterMeta[ChapterId]['summary'];
  load: () => Promise<ChapterModule>;
}

// Chapter metadata is in the main bundle; scenario content is loaded lazily per chapter.
export const catalog: CatalogChapter[] = [
  { ...chapterMeta['l2.ethernet'], load: () => import('./l2.ethernet/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l2.vlan'], load: () => import('./l2.vlan/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l2.stp'], load: () => import('./l2.stp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l2.lacp'], load: () => import('./l2.lacp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l3.arp'], load: () => import('./l3.arp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l3.ipv4'], load: () => import('./l3.ipv4/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l3.icmp'], load: () => import('./l3.icmp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l3.ipv6'], load: () => import('./l3.ipv6/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l3.dhcp'], load: () => import('./l3.dhcp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l4.udp'], load: () => import('./l4.udp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['l4.tcp'], load: () => import('./l4.tcp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['rt.ospf'], load: () => import('./rt.ospf/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['rt.ospfv3'], load: () => import('./rt.ospfv3/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['rt.rip'], load: () => import('./rt.rip/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['rt.isis'], load: () => import('./rt.isis/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['rt.bgp'], load: () => import('./rt.bgp/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['dc.vxlan'], load: () => import('./dc.vxlan/scenarios.ts').then((m) => m.chapter) },
  { ...chapterMeta['dc.evpn'], load: () => import('./dc.evpn/scenarios.ts').then((m) => m.chapter) },
];

const cache = new Map<ChapterId, Promise<ChapterModule>>();

export function loadChapter(id: ChapterId): Promise<ChapterModule> {
  const entry = catalog.find((c) => c.id === id);
  if (!entry) return Promise.reject(new Error(`Unknown chapter: ${id}`));
  let p = cache.get(id);
  if (!p) { p = entry.load(); cache.set(id, p); }
  return p;
}

export async function loadAllChapters(): Promise<Array<{ id: ChapterId; chapter: ChapterModule }>> {
  return Promise.all(catalog.map(async (c) => ({ id: c.id, chapter: await loadChapter(c.id) })));
}

export async function loadScenario(chapterId: ChapterId, scenarioId: string): Promise<Scenario | undefined> {
  const chapter = await loadChapter(chapterId);
  return chapter.scenarios.find((s) => s.id === scenarioId);
}

import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { Switch as KSwitch } from '@kobalte/core/switch';
import { Slider as KSlider } from '@kobalte/core/slider';
import {
  catalog, chapterId, scenario, scenarioList, ensureChapterList, selectScenarioById, sidebarCollapsed,
  paramsOpen, setParamsOpen, faultsOpen, setFaultsOpen, paramValues, faultValues,
  setParam, setParamDraft, toggleFault, resetParamsAndFaults, loading,
} from '../../app/store.ts';
import { lang, pick, t } from '../../i18n/lang.ts';
import { chapterGroup, protoMeta } from '../../i18n/labels.ts';
import type { ChapterId, ParamSpec } from '../../engine/types.ts';

const CHAPTER_COLORS: Record<string, string> = {
  'l2.ethernet': '--proto-eth', 'l2.vlan': '--proto-vlan', 'l2.stp': '--proto-ipv4', 'l2.lacp': '--proto-ipv4',
  'l3.arp': '--proto-arp', 'l3.ipv4': '--proto-ipv4', 'l3.icmp': '--proto-icmp', 'l3.ipv6': '--proto-ipv6', 'l3.dhcp': '--proto-udp',
  'l4.udp': '--proto-udp', 'l4.tcp': '--proto-tcp', 'rt.ospf': '--proto-ospf', 'rt.bgp': '--proto-bgp', 'rt.ospfv3': '--proto-ospf', 'rt.rip': '--proto-ospf', 'rt.isis': '--proto-ospf', 'dc.vxlan': '--text-muted', 'dc.evpn': '--proto-bgp',
};

export default function Catalog() {
  const [open, setOpen] = createSignal<Set<ChapterId>>(new Set());

  createEffect(
    () => chapterId(),
    (cid) => {
      if (!cid) return;
      const next = new Set(open());
      next.add(cid);
      setOpen(next);
      void ensureChapterList(cid);
    },
  );

  const groups = createMemo(() => {
    const map = new Map<string, typeof catalog>();
    for (const c of catalog) {
      const g = c.id.split('.')[0];
      const arr = map.get(g) ?? [];
      arr.push(c);
      map.set(g, arr);
    }
    return [...map.entries()];
  });

  function toggleChapter(cid: ChapterId) {
    const next = new Set(open());
    if (next.has(cid)) next.delete(cid);
    else {
      next.add(cid);
      void ensureChapterList(cid);
    }
    setOpen(next);
  }

  function scenariosFor(cid: ChapterId) {
    return scenarioList().find((x) => x.chapterId === cid)?.scenarios ?? [];
  }

  function renderParam(p: ParamSpec) {
    const val = () => paramValues()[p.id] ?? p.default;
    return (
      <div class="param-row">
        <label>
          <span>{pick(p.label)}</span>{' '}
          <span class="value-badge">{String(val())}</span>
        </label>
        <Show when={p.kind === 'number'}>
          <KSlider
            class="k-slider"
            value={[Number(val())]}
            minValue={p.min ?? 0}
            maxValue={p.max ?? 100}
            step={p.step ?? 1}
            onChange={(v: number[]) => setParamDraft(p.id, v[0])}
            onChangeEnd={(v: number[]) => setParam(p.id, v[0])}
            aria-label={pick(p.label)}
          >
            <KSlider.Track class="k-slider-track">
              <KSlider.Fill class="k-slider-fill" />
              <KSlider.Thumb class="k-slider-thumb" />
            </KSlider.Track>
          </KSlider>
        </Show>
        <Show when={p.kind === 'select'}>
          <select class="select" style={{ width: '100%' }} value={String(val())} onChange={(e) => setParam(p.id, e.currentTarget.value)} aria-label={pick(p.label)}>
            <For each={p.options ?? []}>{(o) => <option value={o.value}>{pick(o.label)}</option>}</For>
          </select>
        </Show>
        <Show when={p.kind === 'boolean'}>
          <KSwitch checked={Boolean(val())} onChange={(c: boolean) => setParam(p.id, c)}>
            <KSwitch.Control class="k-switch-control"><KSwitch.Thumb class="k-switch-thumb" /></KSwitch.Control>
            <KSwitch.Label>{Boolean(val()) ? t('on') : t('off')}</KSwitch.Label>
          </KSwitch>
        </Show>
        <div class="affects">{pick(p.affects)}</div>
      </div>
    );
  }

  return (
    <Show
      when={!sidebarCollapsed()}
      fallback={
        <aside class="sidebar collapsed" aria-label={t('catalog')}>
          <div style={{ padding: '12px 8px', display: 'flex', 'flex-direction': 'column', gap: '8px', 'align-items': 'center' }}>
            <For each={catalog}>{(c) => (
              <button
                class="icon-btn"
                title={pick(c.title)}
                style={{ width: '28px', height: '28px', padding: 0 }}
                onClick={() => void selectScenarioById(c.id, undefined)}
              >
                <span class="legend-dot" style={{ background: `var(${CHAPTER_COLORS[c.id] ?? '--text-muted'})` }} />
              </button>
            )}</For>
          </div>
        </aside>
      }
    >
      <aside class="sidebar" aria-label={t('catalog')}>
        <div class="sidebar-head">
          <span>{t('catalog')}</span>
        </div>
        <div class="sidebar-scroll">
          <For each={groups()}>
            {([g, chapters]) => (
              <div class="chapter-group">
                <div class="chapter-title" style={{ cursor: 'default' }}>
                  <span>{chapterGroup[g] ? pick(chapterGroup[g] as any) : g}</span>
                </div>
                <For each={chapters}>
                  {(c) => {
                    const isOpen = () => open().has(c.id);
                    const isActive = () => chapterId() === c.id;
                    const scenarios = () => scenariosFor(c.id);
                    return (
                      <>
                        <button
                          class="chapter-title"
                          style={{ 'font-weight': isActive() ? 600 : 400, color: isActive() ? 'var(--text)' : undefined }}
                          onClick={() => toggleChapter(c.id)}
                          aria-expanded={isOpen() ? "true" : "false"}
                        >
                          <span>{isOpen() ? '▾' : '▸'}</span>
                          <span class="chapter-dot" style={{ background: `var(${CHAPTER_COLORS[c.id] ?? '--text-muted'})` }} />
                          <span>{pick(c.title)}</span>
                        </button>
                        <Show when={isOpen()}>
                          <Show when={scenarios().length > 0} fallback={<div class="scenario-link" style={{ color: 'var(--text-muted)' }}>{t('loading')}</div>}>
                            <For each={scenarios()}>
                              {(s) => (
                                <button
                                  class={`scenario-link ${scenario()?.id === s.id ? 'active' : ''}`}
                                  onClick={() => void selectScenarioById(c.id, s.id)}
                                >
                                  {pick(s.title)}
                                </button>
                              )}
                            </For>
                          </Show>
                        </Show>
                      </>
                    );
                  }}
                </For>
              </div>
            )}
          </For>
        </div>
        <Show when={paramsOpen()}>
          <div class="side-panel" aria-label={t('params')}>
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
              <h3>{t('params')}</h3>
              <button class="btn small" onClick={() => setParamsOpen(false)}>×</button>
            </div>
            <div class="help">{t('paramsHelp')}</div>
            <Show when={scenario()} fallback={<div class="help">{t('selectScenario')}</div>}>
              {(sc) => (
                <>
                  <For each={sc().params}>{(p) => renderParam(p)}</For>
                  <Show when={sc().params.length === 0}><div class="help">—</div></Show>
                  <button class="btn small" onClick={() => resetParamsAndFaults()}>{t('reset')}</button>
                </>
              )}
            </Show>
          </div>
        </Show>
        <Show when={faultsOpen()}>
          <div class="side-panel" aria-label={t('faults')}>
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
              <h3>{t('faults')}</h3>
              <button class="btn small" onClick={() => setFaultsOpen(false)}>×</button>
            </div>
            <div class="help">{t('faultsHelp')}</div>
            <Show when={scenario()} fallback={<div class="help">{t('selectScenario')}</div>}>
              {(sc) => (
                <>
                  <For each={sc().faults}>
                    {(f) => {
                      const active = () => !!faultValues()[f.id];
                      return (
                        <div class="fault-row">
                          <KSwitch checked={active()} onChange={(c: boolean) => toggleFault(f.id, c)}>
                            <KSwitch.Control class="k-switch-control"><KSwitch.Thumb class="k-switch-thumb" /></KSwitch.Control>
                            <KSwitch.Label>
                              <div class="fault-label">{pick(f.label)} {active() ? `· ${t('faultActive')}` : ''}</div>
                              <div class="fault-desc">{pick(f.description)}</div>
                            </KSwitch.Label>
                          </KSwitch>
                        </div>
                      );
                    }}
                  </For>
                  <Show when={sc().faults.length === 0}><div class="help">—</div></Show>
                  <button class="btn small" onClick={() => resetParamsAndFaults()}>{t('reset')}</button>
                </>
              )}
            </Show>
          </div>
        </Show>
        <div class="sidebar-bottom">
          <button class={`btn small ${paramsOpen() ? 'primary' : ''}`} onClick={() => { setParamsOpen(!paramsOpen()); setFaultsOpen(false); }} aria-pressed={paramsOpen() ? "true" : "false"}>
            {t('params')}
          </button>
          <button class={`btn small ${faultsOpen() ? 'primary' : ''}`} onClick={() => { setFaultsOpen(!faultsOpen()); setParamsOpen(false); }} aria-pressed={faultsOpen() ? "true" : "false"}>
            {t('faults')}
          </button>
        </div>
      </aside>
    </Show>
  );
}

import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  simState, selectedPacket, setSelectedPacket, highlight, setHighlight, timeline, time, scenario,
  setDrawerTab, setDrawerCollapsed, currentEvent, activeStep,
} from '../../app/store.ts';
import { pick, t } from '../../i18n/lang.ts';
import { protoMeta } from '../../i18n/labels.ts';
import type { Field, Layer, PacketState } from '../../engine/types.ts';
import { packetFrameBytes } from '../../engine/packet.ts';
import { eventPacketId } from '../../app/eventSummary.ts';

interface Segment { field: Field; row: number; start: number; span: number; first: boolean; }

function buildBitRows(layer: Layer): { rows: Segment[][]; totalBits: number } {
  const fields = layer.fields.filter((f) => f.bits > 0);
  const totalBits = fields.reduce((n, f) => n + f.bits, 0);
  const rowCount = Math.max(1, Math.ceil(totalBits / 32));
  const rows: Segment[][] = Array.from({ length: rowCount }, () => []);
  let bit = 0;
  for (const field of fields) {
    let remaining = field.bits;
    let first = true;
    while (remaining > 0) {
      const row = Math.floor(bit / 32);
      const col = bit % 32;
      const take = Math.min(remaining, 32 - col);
      rows[row].push({ field, row, start: col, span: take, first });
      bit += take;
      remaining -= take;
      first = false;
    }
  }
  return { rows, totalBits };
}

function hexDump(layers: Layer[]): string {
  const bytes: number[] = [];
  try {
    if (layers.length > 0) bytes.push(...packetFrameBytes(layers[0]));
  } catch { /* ignore */ }
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const hex = chunk.map((b) => b.toString(16).padStart(2, '0')).join(' ');
    const ascii = chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${i.toString(16).padStart(4, '0')}  ${hex.padEnd(47, ' ')}  ${ascii}`);
  }
  return lines.join('\n');
}

function layerColor(proto: string): string {
  return `var(${protoMeta[proto as keyof typeof protoMeta]?.colorVar ?? '--text-muted'})`;
}

export default function Inspector() {
  const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set());
  const [showHex, setShowHex] = createSignal(false);
  const [hoverInfo, setHoverInfo] = createSignal<{ field: Field; packetId: string; x: number; y: number } | undefined>();

  const packets = createMemo<PacketState[]>(() => {
    const st = simState();
    if (!st) return [];
    return Object.values(st.packets).sort((a, b) => a.txT - b.txT || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  });

  const activePacket = createMemo<PacketState | undefined>(() => {
    const st = simState();
    if (!st) return undefined;
    const sel = selectedPacket();
    if (sel && st.packets[sel]) return st.packets[sel];
    const pid = eventPacketId(currentEvent());
    if (pid && st.packets[pid]) return st.packets[pid];
    return undefined;
  });

  function moveTooltip(e: MouseEvent, field: Field, packetId: string) {
    const width = 340;
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const x = Math.max(8, Math.min(e.clientX + 12, winW - width - 8));
    const y = e.clientY + 16 + 120 > winH ? Math.max(8, e.clientY - 136) : e.clientY + 16;
    setHoverInfo({ field, packetId, x, y });
  }

  function toggleLayer(key: string) {
    const next = new Set(collapsed());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setCollapsed(next);
  }

  function selectPacket(id: string) {
    setSelectedPacket(id);
    setHighlight({ type: 'packet', id });
  }

  function selectField(packetId: string, field: Field) {
    setSelectedPacket(packetId);
    setHighlight({ type: 'field', id: field.id, packetId });
    setDrawerTab('inspector');
    setDrawerCollapsed(false);
  }

  function renderLayer(packet: PacketState, layer: Layer, idx: number) {
    const key = `${packet.id}:${idx}`;
    const isCollapsed = () => collapsed().has(key);
    const { rows, totalBits } = buildBitRows(layer);
    const derivedFields = layer.fields.filter((f) => f.bits === 0);
    const meta = protoMeta[layer.proto];
    const activeFieldId = () => {
      const h = highlight();
      return h?.type === 'field' ? h.id : undefined;
    };
    return (
      <div class={`layer-box ${layer.proto === 'vxlan' ? 'vxlan' : ''}`}>
        <button class="layer-header" onClick={() => toggleLayer(key)} aria-expanded={!isCollapsed() ? "true" : "false"}>
          <span>{isCollapsed() ? '▸' : '▾'}</span>
          <span class="proto-tag" style={{ 'border-color': layerColor(layer.proto) }}>
            {meta?.abbr ?? layer.proto}
          </span>
          <strong>{pick(meta?.name) ?? layer.proto}</strong>
          <span style={{ color: 'var(--text-muted)' }}>{t('offset')} {layer.bitOffset}</span>
        </button>
        <Show when={!isCollapsed()}>
          <div style={{ padding: '4px 8px 0' }}>
            <div class="bit-scroll">
              <div class="bit-inner">
                <div class="bit-ruler" aria-hidden="true">
                  <div class="bit-ticks">
                    <For each={Array.from({ length: 32 }, (_, i) => i)}>
                      {(i) => <span class={`bit-tick${i % 8 === 0 ? ' major' : ''}${i === 0 ? ' first' : ''}${i === 31 ? ' last' : ''}`} />}
                    </For>
                  </div>
                  <span class="bit-ruler-label" style={{ left: '0%' }}>0</span>
                  <span class="bit-ruler-label center" style={{ left: '25%' }}>8</span>
                  <span class="bit-ruler-label center" style={{ left: '50%' }}>16</span>
                  <span class="bit-ruler-label center" style={{ left: '75%' }}>24</span>
                  <span class="bit-ruler-label" style={{ right: '0' }}>32</span>
                </div>
                <For each={rows}>
                  {(row) => (
                    <div class="bit-grid">
                      <For each={row}>
                        {(seg) => {
                          const f = seg.field;
                          const active = () => activeFieldId() === f.id;
                          return (
                            <button
                              class={`field-block ${active() ? 'active' : ''}`}
                              style={{ 'grid-column': `${seg.start + 1} / span ${seg.span}`, '--field-color': layerColor(layer.proto) }}
                              onMouseEnter={(e) => moveTooltip(e, f, packet.id)}
                              onMouseMove={(e) => moveTooltip(e, f, packet.id)}
                              onMouseLeave={() => setHoverInfo(undefined)}
                              onClick={(e) => { e.stopPropagation(); selectField(packet.id, f); }}
                            >
                              <span class="f-name">{seg.first ? (pick(f.name) ?? f.id) : '↳'} </span>
                              <span class="f-val">{f.display}</span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  )}
                </For>
              </div>
            </div>
            <Show when={layer.payloadBytes && layer.payloadBytes.length > 0}>
              <div class="payload-box">
                <div class="payload-title">
                  <strong>{t('payload')}</strong>
                  <span>{layer.payloadBytes!.length} {t('bytes')}</span>
                </div>
                <div class="payload-hex">{layer.payloadBytes!.map((b) => b.toString(16).padStart(2, '0')).join(' ')}</div>
                <div class="payload-ascii">{layer.payloadBytes!.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('')}</div>
              </div>
            </Show>
            <div class="row-meta">
              {totalBits} bit · {layer.fields.length} {t('field')}
            </div>
            <Show when={derivedFields.length > 0}>
              <div class="row-meta">
                <For each={derivedFields}>
                  {(f) => (
                    <div>
                      <strong>{pick(f.name) ?? f.id}</strong>: <span class="mono-cell">{f.display}</span>
                      <span style={{ color: 'var(--text-muted)' }}> · {f.rfc}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </div>
    );
  }

  return (
    <div>
      <div class="inspector-head">
        <span>{t('selectPacket')}</span>
        <select
          class="select"
          value={activePacket()?.id ?? ''}
          onChange={(e) => selectPacket(e.currentTarget.value)}
          aria-label={t('selectPacket')}
        >
          <Show when={!activePacket()}>
            <option value="">{t('noPacket')}</option>
          </Show>
          <For each={packets()}>
            {(p) => (
              <option value={p.id}>
                {p.id} · {p.layers[0]?.proto ?? '?'} · {p.status}
              </option>
            )}
          </For>
        </select>
        <button class="btn small" title={t('hexDumpHint')} onClick={() => setShowHex(!showHex())} aria-pressed={showHex() ? "true" : "false"}>
          {t('hexDump')}
        </button>
      </div>
      <Show when={activePacket()} fallback={<div class="stage-empty">{t('noPacket')}</div>}>
        {(p) => (
          <>
            <div class="inspector-head">
              <span class="badge">{p().id}</span>
              <span class="legend-item"><span class="legend-swatch" style={{ border: '1.5px solid var(--primary)', background: 'color-mix(in srgb, var(--primary) 14%, transparent)' }} /> {t('fieldHighlight')}</span>
              <For each={p().layers}>{(l) => (
                <span class="legend-item"><span class="legend-dot" style={{ background: layerColor(l.proto) }} />{protoMeta[l.proto]?.abbr ?? l.proto}</span>
              )}</For>
            </div>
            <For each={p().layers}>
              {(layer, idx) => {
                const pkt = p();
                const vxlanIdx = pkt.layers.findIndex((l) => l.proto === 'vxlan');
                const isInner = vxlanIdx >= 0 && idx() > vxlanIdx;
                if (isInner) return null;
                if (layer.proto === 'vxlan') {
                  const vni = layer.fields.find((f) => f.id === 'vxlan.vni')?.display ?? '?';
                  const innerLayers = pkt.layers.slice(idx() + 1);
                  return (
                    <>
                      {renderLayer(pkt, layer, idx())}
                      <div class="vxlan-box">
                        <span class="vxlan-label">VXLAN VNI {vni}</span>
                        <For each={innerLayers}>
                          {(inner, j) => renderLayer(pkt, inner, idx() + 1 + j())}
                        </For>
                      </div>
                    </>
                  );
                }
                return renderLayer(pkt, layer, idx());
              }}
            </For>
            <Show when={showHex()}>
              <pre class="hex-dump">{hexDump(p().layers)}</pre>
              <div class="row-meta">{t('hexDumpNote')}</div>
            </Show>
          </>
        )}
      </Show>
      <Show when={hoverInfo()}>
        {(info) => (
          <div
            class="floating-tooltip"
            role="tooltip"
            style={{ left: `${info().x}px`, top: `${info().y}px` }}
          >
            <div>
              <strong>{pick(info().field.name)}</strong>{' '}
              <span class="mono">{info().field.id}</span>{' '}
              <span class="badge">{info().field.bits} bit</span>
              <Show when={info().field.computed}><span class="badge">{t('computed')}</span></Show>
            </div>
            <div>{t('value')}: <span class="mono">{info().field.display}</span> ({t('raw')} {String(info().field.value)})</div>
            <div>{pick(info().field.desc)}</div>
            <div>{t('rfc')}: <span class="mono">{info().field.rfc}</span></div>
          </div>
        )}
      </Show>
    </div>
  );
}

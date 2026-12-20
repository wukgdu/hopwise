import { createSignal, For } from 'solid-js';
import { Dialog } from '@kobalte/core/dialog';
import { t, pick } from '../i18n/lang.ts';
import { protoMeta } from '../i18n/labels.ts';
import type { ProtoId } from '../engine/types.ts';

const PROTO_ORDER: ProtoId[] = ['ethernet', 'vlan', 'arp', 'ipv4', 'ipv6', 'icmp', 'tcp', 'udp', 'ospf', 'bgp', 'vxlan'];

function protoColor(proto: ProtoId): string {
  return `var(${protoMeta[proto].colorVar})`;
}

export default function LegendDialog() {
  const [open, setOpen] = createSignal(false);
  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <Dialog.Trigger class="icon-btn" title={t('legend')} aria-label={t('legend')}>
        ▦ {t('legend')}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay class="k-dialog-overlay" />
        <Dialog.Content class="k-dialog-content legend-dialog-content">
          <div class="legend-head">
            <Dialog.Title class="k-dialog-title">{t('legendTitle')}</Dialog.Title>
            <Dialog.CloseButton class="btn small" aria-label={t('close')}>✕ {t('close')}</Dialog.CloseButton>
          </div>
          <div class="legend-grid">
            <section class="legend-section">
              <h4>{t('legendLayers')}</h4>
              <For each={PROTO_ORDER}>
                {(proto) => (
                  <div class="legend-row">
                    <span class="legend-swatch-box">
                      {proto === 'vxlan'
                        ? <span class="legend-vxlan-swatch" />
                        : <span class="legend-proto-chip" style={{ 'border-color': protoColor(proto) }}>{protoMeta[proto].abbr}</span>}
                    </span>
                    <span>{protoMeta[proto].abbr} · {pick(protoMeta[proto].name)}</span>
                  </div>
                )}
              </For>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-proto-chip" style={{ 'border-color': 'var(--border)' }}>IP</span></span>
                <span>{t('legendLayerColor')}</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendNodes')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                    <rect x="3" y="3" width="22" height="12" rx="3" fill="var(--surface)" stroke="var(--border)" stroke-width="1.5" />
                    <rect x="8" y="6" width="12" height="5" rx="1" fill="var(--surface-muted)" />
                  </svg>
                </span>
                <span>{t('hostKind')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                    <rect x="4" y="2" width="20" height="16" rx="2" fill="var(--surface)" stroke="var(--border)" stroke-width="1.5" />
                    <path d="M8 8 H20 M20 8 L17 5 M20 8 L17 11 M20 13 H8 M8 13 L11 10 M8 13 L11 16" fill="none" stroke="var(--text-muted)" stroke-width="1.2" />
                  </svg>
                </span>
                <span>{t('switchKind')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                    <circle cx="14" cy="10" r="8" fill="var(--surface)" stroke="var(--border)" stroke-width="1.5" />
                    <path d="M7 10 H21 M7 10 L10 7.5 M7 10 L10 12.5 M21 10 L18 7.5 M21 10 L18 12.5 M14 3 V17 M14 3 L11.5 6 M14 3 L16.5 6 M14 17 L11.5 14 M14 17 L16.5 14" fill="none" stroke="var(--text-muted)" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </span>
                <span>{t('routerKind')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                    <polygon points="14,2 25,7 25,14 14,19 3,14 3,7" fill="var(--surface)" stroke="var(--border)" stroke-width="1.5" />
                    <text x="14" y="12" text-anchor="middle" font-size="6" fill="var(--text-muted)">VTEP</text>
                  </svg>
                </span>
                <span>{t('vtepKind')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                    <rect x="5" y="3" width="18" height="14" rx="3" fill="var(--surface)" stroke="var(--primary)" stroke-width="2.5" />
                  </svg>
                </span>
                <span>{t('legendNodeSelected')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true">
                    <rect x="5" y="3" width="18" height="14" rx="3" fill="var(--surface)" stroke="var(--highlight)" stroke-width="2.5" />
                  </svg>
                </span>
                <span>{t('legendNodeFocused')}</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendLinks')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-line-up" /></span>
                <span>{t('linkLegend')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-line-down" /></span>
                <span>{t('linkDown')} · ┄ · ✕ · --danger</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-mono-tag">L12 · cost 10</span></span>
                <span>{t('legendLinkLabel')}</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendPackets')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-packet" style={{ background: 'var(--proto-ipv4)' }} /></span>
                <span>{t('legendPacketNormal')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box">
                  <span class="legend-packet-vxlan"><span style={{ background: 'var(--proto-ipv4)' }} /></span>
                </span>
                <span>{t('legendPacketVxlan')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-vxlan-swatch" /></span>
                <span>{t('legendVxlanHeader')}</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendHighlights')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-field-swatch" /></span>
                <span>{t('legendFieldHover')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="badge">{t('computed')}</span></span>
                <span>{t('legendComputedBadge')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-selected-box" /></span>
                <span>{t('legendRowActive')}</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendTableRows')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-row-mark" style={{ 'border-left-color': 'var(--primary)' }} /></span>
                <span>{t('added')} · --primary</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-row-mark" style={{ 'border-left-color': 'var(--highlight)' }} /></span>
                <span>{t('modified')} · --highlight</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-row-mark" style={{ 'border-left-color': 'var(--danger)' }} /></span>
                <span>{t('removed')} · strikethrough · --danger</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendTimeline')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-tick-dot" /></span>
                <span>{t('legendTimelineNet')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-tick-square" /></span>
                <span>{t('legendTimelineTable')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-tick-diamond" /></span>
                <span>{t('legendTimelineProto')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-tick-bar" /></span>
                <span>{t('legendTimelineDrop')}</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-step-tick" /></span>
                <span>{t('legendStepTick')}</span>
              </div>
            </section>

            <section class="legend-section">
              <h4>{t('legendFsm')}</h4>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-fsm-current" /></span>
                <span>{t('stateCurrent')} · --primary</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-fsm-traversed" /></span>
                <span>{t('traversed')} · ━</span>
              </div>
              <div class="legend-row">
                <span class="legend-swatch-box"><span class="legend-fsm-untraversed" /></span>
                <span>{t('untraversed')} · ┄</span>
              </div>
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}

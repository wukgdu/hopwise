import { createMemo, For, Show } from 'solid-js';
import {
  timeline, time, playing, speed, setSpeed, setPlayingState, nextEvent, prevEvent,
  setTime, currentEvent, scenario, visibleSteps,
} from '../../app/store.ts';
import { t } from '../../i18n/lang.ts';
import { eventKindColors } from '../../i18n/labels.ts';
import { eventsForStep } from '../../engine/timeline.ts';
import { eventSummary } from '../../app/eventSummary.ts';

function fmtMs(ms: number): string {
  if (ms >= 60000) {
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return `${m}m${s.toString().padStart(2, '0')}s`;
  }
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)}s`;
  return `${Math.round(ms)}ms`;
}

export default function TimelineBar() {
  const duration = createMemo(() => Math.max(1, timeline()?.duration ?? 1));
  const eventTicks = createMemo(() => timeline()?.events ?? []);

  const eventPos = createMemo(() => {
    const tl = timeline();
    const ev = currentEvent();
    if (!tl || !ev) return { index: 0, total: tl?.events.length ?? 0 };
    const i = tl.events.findIndex((e) => e.id === ev.id);
    return { index: i >= 0 ? i + 1 : 0, total: tl.events.length };
  });

  function tickShape(kind: string): { radius: string; width: string; height: string; transform?: string } {
    if (kind.startsWith('table')) return { radius: '2px', width: '4px', height: '10px' };
    if (kind.startsWith('proto')) return { radius: '2px', width: '4px', height: '10px', transform: 'translateX(-50%) rotate(45deg)' };
    if (kind === 'net.drop' || kind === 'net.link') return { radius: '2px', width: '4px', height: '12px' };
    return { radius: '999px', width: '6px', height: '6px' };
  }

  function onScrub(e: Event) {
    const v = Number((e.currentTarget as HTMLInputElement).value);
    setPlayingState(false);
    setTime(v);
  }

  const stepMarkers = createMemo(() => {
    const tl = timeline();
    const sc = scenario();
    if (!tl || !sc) return [];
    return visibleSteps().map((s, i) => {
      const ev = eventsForStep(tl, s.bind);
      return ev ? { t: ev.t, i } : undefined;
    }).filter(Boolean) as Array<{ t: number; i: number }>;
  });

  return (
    <footer class="timeline-bar" aria-label={t('timelineAria')}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
        <button
          class="btn small"
          title={`${t('prevEvent')} (←)`}
          data-nav-shortcut="true"
          disabled={eventPos().index <= 1}
          onClick={() => prevEvent()}
        >← {t('prevEvent')}</button>
        <button
          class="icon-btn primary"
          style={{ 'border-color': 'var(--primary)' }}
          data-nav-shortcut="true"
          title={`${playing() ? t('pause') : t('play')} (Space)`}
          aria-label={playing() ? t('pause') : t('play')}
          onClick={() => setPlayingState(!playing())}
        >
          {playing() ? '⏸' : '▶'}
        </button>
        <button
          class="btn small"
          title={`${t('nextEvent')} (→)`}
          data-nav-shortcut="true"
          disabled={eventPos().index >= eventPos().total}
          onClick={() => nextEvent()}
        >{t('nextEvent')} →</button>
      </div>
      <div class="timeline-track">
        <div class="timeline-events" aria-hidden="true">
          <For each={eventTicks()}>
            {(ev) => {
              const left = () => Math.max(0, Math.min(100, (ev.t / duration()) * 100));
              const shape = tickShape(ev.kind);
              const color = `var(${eventKindColors[ev.kind] ?? '--text-muted'})`;
              const isCur = () => currentEvent()?.id === ev.id;
              return (
                <span
                  class="timeline-tick"
                  title={`${eventSummary(ev, scenario())} @ ${fmtMs(ev.t)}`}
                  style={{
                    left: `${left()}%`,
                    background: color,
                    width: shape.width,
                    height: shape.height,
                    'border-radius': shape.radius,
                    transform: shape.transform ?? 'translateX(-50%)',
                    opacity: isCur() ? 1 : 0.75,
                    outline: isCur() ? '1.5px solid var(--highlight)' : undefined,
                  }}
                />
              );
            }}
          </For>
          <For each={stepMarkers()}>
            {(sm) => (
              <span
                title={`${t('stepMarker')} ${sm.i + 1}`}
                style={{
                  position: 'absolute', left: `${Math.min(100, (sm.t / duration()) * 100)}%`, top: '-8px',
                  width: '2px', height: '6px', background: 'var(--primary)', transform: 'translateX(-50%)', opacity: 0.7,
                }}
              />
            )}
          </For>
        </div>
        <input
          class="timeline-range"
          type="range"
          min="0"
          max={duration()}
          step="1"
          value={time()}
          onInput={onScrub}
          style={{ '--progress': `${Math.max(0, Math.min(100, (time() / duration()) * 100))}%` }}
          aria-label={t('playhead')}
          aria-valuetext={`${fmtMs(time())} / ${fmtMs(duration())}`}
        />
        <div class="timeline-ticks" aria-hidden="true">
          <span>0</span>
          <span>{fmtMs(duration() / 2)}</span>
          <span>{fmtMs(duration())}</span>
        </div>
      </div>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <span class="badge" title={t('event')}>{t('event')} {eventPos().index} / {eventPos().total}</span>
        <span class="badge" title={t('time')}>{fmtMs(time())} / {fmtMs(duration())}</span>
        <label style={{ display: 'flex', 'align-items': 'center', gap: '4px', 'font-size': '12px', color: 'var(--text-muted)' }}>
          {t('speed')}
          <select class="select" value={String(speed())} onChange={(e) => setSpeed(Number(e.currentTarget.value))}>
            <option value="0.25">0.25×</option>
            <option value="0.5">0.5×</option>
            <option value="1">1×</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
        </label>
      </div>
    </footer>
  );
}

import { Tabs } from '@kobalte/core/tabs';
import { Show } from 'solid-js';
import Inspector from './Inspector.tsx';
import TablesPanel from './TablesPanel.tsx';
import FsmPanel from './FsmPanel.tsx';
import { drawerTab, setDrawerTab, drawerCollapsed, setDrawerCollapsed, drawerHeight, setDrawerHeight } from '../../app/store.ts';
import { t } from '../../i18n/lang.ts';

export default function Drawer() {
  function startDrag(e: PointerEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = drawerHeight();
    const parent = (e.currentTarget as HTMLElement).parentElement;
    const total = parent?.clientHeight ?? 600;
    const move = (ev: PointerEvent) => {
      const dy = startY - ev.clientY;
      const pct = Math.max(18, Math.min(80, startH + (dy / total) * 100));
      setDrawerHeight(pct);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <>
      <div class="divider" role="separator" aria-orientation="horizontal" aria-label={t('resizeDrawer')} onPointerDown={startDrag} onDblClick={() => setDrawerCollapsed(!drawerCollapsed())} />
      <section class={`drawer ${drawerCollapsed() ? 'collapsed' : ''}`} style={{ height: drawerCollapsed() ? '34px' : `${drawerHeight()}%` }}>
        <Tabs class="drawer-tabs" value={drawerTab()} onChange={(v) => { setDrawerTab(v as any); setDrawerCollapsed(false); }}>
          <Tabs.List class="k-tabs-list">
            <Tabs.Trigger class="k-tabs-trigger" value="inspector">{t('inspector')}</Tabs.Trigger>
            <Tabs.Trigger class="k-tabs-trigger" value="tables">{t('tables')}</Tabs.Trigger>
            <Tabs.Trigger class="k-tabs-trigger" value="fsm">{t('fsm')}</Tabs.Trigger>
            <span style={{ flex: '1' }} />
            <button class="icon-btn" style={{ height: '24px', padding: '0 6px' }} onClick={() => setDrawerCollapsed(!drawerCollapsed())} aria-label={drawerCollapsed() ? t('drawerExpand') : t('drawerCollapse')}>
              {drawerCollapsed() ? '▴' : '▾'}
            </button>
          </Tabs.List>
          <Show when={!drawerCollapsed()}>
            <div class="drawer-content">
              <Tabs.Content value="inspector">
                <Inspector />
              </Tabs.Content>
              <Tabs.Content value="tables">
                <TablesPanel />
              </Tabs.Content>
              <Tabs.Content value="fsm">
                <FsmPanel />
              </Tabs.Content>
            </div>
          </Show>
        </Tabs>
      </section>
    </>
  );
}

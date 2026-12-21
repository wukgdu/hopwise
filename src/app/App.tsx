import { onSettled, Show } from 'solid-js';
import Stage from '../stage/Stage.tsx';
import Drawer from '../panels/drawer/Drawer.tsx';
import ExplainPanel from '../panels/explain/ExplainPanel.tsx';
import Catalog from '../panels/catalog/Catalog.tsx';
import TimelineBar from '../panels/timeline/TimelineBar.tsx';
import LegendDialog from '../panels/LegendDialog.tsx';
import AboutDialog from '../panels/AboutDialog.tsx';
import OnboardingDialog from '../panels/OnboardingDialog.tsx';
import {
  initApp, scenario, chapterId, catalog, parseRoute, selectScenarioById, toggleLang, toggleTheme, theme,
  sidebarCollapsed, setSidebarCollapsed, togglePlay, nextEvent, prevEvent, nextStep, prevStep, setTime,
  timeline, setDrawerTab, setDrawerCollapsed, drawerCollapsed, drawerTab, clearHighlight, highlight, paramsOpen, setParamsOpen,
  faultsOpen, setFaultsOpen, currentEvent, setSelectedNode, simState,
} from './store.ts';
import { lang, pick, t } from '../i18n/lang.ts';
import { shouldIgnoreShortcutForFocus } from './shortcuts.ts';
import { chapterGroup, protoMeta } from '../i18n/labels.ts';

export default function App() {
  const chapter = () => catalog.find((c) => c.id === chapterId());
  const groupKey = () => (chapterId() ?? '').split('.')[0];

  onSettled(() => {
    void initApp();

    const isInteractive = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a' || tag === 'summary') return true;
      return !!el.closest('button, a, input, textarea, select, summary, [role="button"], [contenteditable="true"]');
    };
    const isNavControl = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      return !!el.closest('[data-nav-shortcut="true"]');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (highlight()) clearHighlight();
        else if (paramsOpen()) setParamsOpen(false);
        else if (faultsOpen()) setFaultsOpen(false);
        return;
      }
      if (shouldIgnoreShortcutForFocus(e, isInteractive(e.target), isNavControl(e.target))) return;
      const tl = timeline();
      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) nextStep(); else nextEvent();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) prevStep(); else prevEvent();
      } else if (e.key === 'Home') {
        e.preventDefault();
        setTime(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        if (tl) setTime(tl.duration);
      } else if (e.key >= '1' && e.key <= '4') {
        e.preventDefault();
        if (e.key === '1') { setDrawerTab('inspector'); setDrawerCollapsed(false); }
        if (e.key === '2') { setDrawerTab('tables'); setDrawerCollapsed(false); }
        if (e.key === '3') { setDrawerTab('fsm'); setDrawerCollapsed(false); }
        if (e.key === '4') setDrawerCollapsed(!drawerCollapsed());
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        toggleLang();
      }
    };

    const onHashChange = () => {
      const { chapter: c, scenario: s } = parseRoute();
      if (c !== chapterId() || (s && s !== scenario()?.id)) {
        void selectScenarioById(c, s, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('popstate', onHashChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('popstate', onHashChange);
    };
  });

  return (
    <div class="app-shell">
      <header class="topbar">
        <button class="icon-btn" title={sidebarCollapsed() ? t('expand') : t('collapse')} onClick={() => setSidebarCollapsed(!sidebarCollapsed())} aria-label={t('catalog')}>
          ☰
        </button>
        <span class="brand">{t('appName')}</span>
        <div class="crumb" aria-label={t('scenario')}>
          <span>{chapterGroup[groupKey()] ? pick(chapterGroup[groupKey()] as any) : ''}</span>
          <span> › </span>
          <Show when={chapter()} fallback={<span>—</span>}>
            {(c) => <span>{pick(c().title)}</span>}
          </Show>
          <span> › </span>
          <Show when={scenario()} fallback={<span>—</span>}>
            {(s) => <strong>{pick(s().title)}</strong>}
          </Show>
          <Show when={scenario()?.difficulty}>
            <span class="badge" style={{ 'margin-left': '8px' }}>
              {t('difficulty')}: {t(scenario()!.difficulty!)}
            </span>
          </Show>
        </div>
        <LegendDialog />
        <OnboardingDialog />
        <button class="icon-btn" onClick={() => toggleLang()} title={`${t('switchLanguage')} (L)`} aria-label={t('switchLanguage')}>
          {lang() === 'zh' ? '中文 / EN' : 'EN / 中文'}
        </button>
        <button class="icon-btn" onClick={() => toggleTheme()} title={`${t('switchTheme')}`} aria-label={t('switchTheme')}>
          {theme() === 'light' ? `☀ ${t('light')}` : `☾ ${t('dark')}`}
        </button>
        <AboutDialog />
      </header>
      <div
        class="main-grid"
        style={{ 'grid-template-columns': `${sidebarCollapsed() ? '56px' : '248px'} minmax(0, 1fr) clamp(360px, 32vw, 392px)` }}
      >
        <Catalog />
        <main class="center-col">
          <Stage />
          <Drawer />
        </main>
        <ExplainPanel />
      </div>
      <TimelineBar />
    </div>
  );
}

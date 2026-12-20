import { createSignal, For, Show } from 'solid-js';
import { Dialog } from '@kobalte/core/dialog';
import { t, pick } from '../i18n/lang.ts';
import { scenario } from '../app/store.ts';
import { dismissOnboarding, isOnboardingDismissed } from '../app/onboarding.ts';
import type { Localized } from '../engine/types.ts';

const L = (zh: string, en: string): Localized => ({ zh, en });

interface GuideSlide {
  title: Localized;
  body: Localized;
  tips: Localized[];
}

const SLIDES: GuideSlide[] = [
  {
    title: L('欢迎使用 Hopwise（逐跳）', 'Welcome to Hopwise'),
    body: L(
      'Hopwise 把报文封装、逐跳转发、表项变化和协议状态机做成一条可播放的时间线。左侧选择章节与场景，中间查看拓扑、报文和表，右侧阅读讲解。',
      'Hopwise turns packet encapsulation, hop-by-hop forwarding, table changes and protocol state machines into a playable timeline. Pick a chapter and scenario on the left, inspect the topology, packets and tables in the middle, and read the explanation on the right.',
    ),
    tips: [
      L('拖拽舞台空白区域平移，滚轮以指针为中心缩放，右上角按钮可适应窗口。', 'Drag blank stage space to pan, use the wheel to zoom around the pointer, and use the top-right button to fit the view.'),
      L('点击节点、链路、报文、表行或状态可锁定高亮；字段可悬停查看详情或点击锁定。', 'Click a node, link, packet, table row or state to lock a highlight; hover or click a field for details.'),
    ],
  },
  {
    title: L('讲解步骤 vs 时间线事件', 'Explanation steps vs timeline events'),
    body: L(
      '右侧是“讲解步骤”（教学大纲，粒度较粗）；底部时间轴上的每个小标记是“事件”（仿真的细粒度轨迹）。一个步骤可能覆盖多个事件。',
      'The right panel contains "explanation steps" (the coarse lesson outline); each small marker on the bottom timeline is an "event" (one fine-grained simulation step). One explanation step may cover several events.',
    ),
    tips: [
      L('切换步骤：右侧“← 上一步 / 下一步 →”或 Shift+←/→，时间轴会跳到该步骤绑定的关键事件。', 'Switch steps: use “← Previous step / Next step →” on the right, or Shift+←/→; the timeline jumps to the key event bound to that step.'),
      L('切换事件：底部“← 上一事件 / 下一事件 →”或 ←/→；“事件 n / total”显示当前位置，同一时间戳有多个事件时也会逐个切换。', 'Switch events: use “← Previous event / Next event →” at the bottom, or ←/→; “Event n / total” shows your position, and multiple events at the same timestamp are stepped through one by one.'),
    ],
  },
  {
    title: L('回放、表视图与状态机', 'Playback, tables and state machines'),
    body: L(
      '底部播放/暂停、倍速和滑块可回放任意时刻；舞台、讲解、表格和状态机都会跟随当前时间同步更新。',
      'Play/pause, speed and the scrubber at the bottom replay any moment; the stage, explanation, tables and state machines all stay in sync with the current time.',
    ),
    tips: [
      L('底部抽屉的“表视图”展示 MAC/ARP/路由/邻居/LSDB 等表项的增删改。', 'The “Tables” tab in the bottom drawer shows additions, updates and removals in MAC/ARP/routing/neighbor/LSDB tables.'),
      L('“状态机”标签展示 TCP、OSPF、BGP、IS-IS 等状态迁移路径；空格键可快速播放/暂停。', 'The “State Machine” tab visualizes TCP, OSPF, BGP, IS-IS and other state transitions; Space toggles playback.'),
    ],
  },
  {
    title: L('动手实验与辅助功能', 'Experiments and helpers'),
    body: L(
      '左侧“实验参数”和“故障注入”会立即重新运行仿真并生成新的不可变时间线，方便观察协议在参数变化或故障下的反应。',
      '“Parameters” and “Fault Injection” on the left immediately re-run the simulation and generate a new immutable timeline, so you can observe protocol behavior under changed parameters or faults.',
    ),
    tips: [
      L('顶栏“图例”解释所有颜色、形状和标记；“关于”查看项目信息；右侧可切换语言与深浅主题。', 'The top-bar “Legend” explains all colors, shapes and markers; “About” shows project info; language and light/dark theme can be switched on the right.'),
      L('以后随时可点击顶栏“引导”重新打开本说明；选择“跳过，不再显示”后，引导不会自动弹出。', 'You can reopen this guide anytime with “Guide” in the top bar; after choosing “Skip, don\'t show again”, it will not open automatically again.'),
    ],
  },
];

export default function OnboardingDialog() {
  const [open, setOpen] = createSignal(!isOnboardingDismissed());
  const [slideIndex, setSlideIndex] = createSignal(0);
  const slide = () => SLIDES[Math.min(Math.max(slideIndex(), 0), SLIDES.length - 1)];

  function closeGuide() {
    dismissOnboarding();
    setOpen(false);
  }

  function finishGuide() {
    dismissOnboarding();
    setOpen(false);
  }

  return (
    <Dialog
      open={open() && !!scenario()}
      onOpenChange={(next) => {
        if (next) {
          setSlideIndex(0);
          setOpen(true);
        } else {
          closeGuide();
        }
      }}
    >
      <Dialog.Trigger class="icon-btn" title={t('onboarding')} aria-label={t('onboarding')}>
        ? {t('onboarding')}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay class="k-dialog-overlay" />
        <Dialog.Content class="k-dialog-content onboarding-dialog-content">
          <div class="onboarding-head">
            <div class="onboarding-head-left">
              <span class="onboarding-badge">{t('onboarding')}</span>
              <Dialog.Title class="k-dialog-title onboarding-slide-title">{pick(slide().title)}</Dialog.Title>
            </div>
            <div class="onboarding-head-right">
              <div class="onboarding-dots" aria-label={`${t('onboarding')} ${slideIndex() + 1} / ${SLIDES.length}`}>
                <For each={SLIDES}>
                  {(_, i) => (
                    <button
                      type="button"
                      class={`onboarding-dot ${i() === slideIndex() ? 'active' : ''}`}
                      aria-label={`${t('onboarding')} ${i() + 1}`}
                      aria-current={i() === slideIndex() ? 'step' : undefined}
                      onClick={() => setSlideIndex(i())}
                    />
                  )}
                </For>
              </div>
              <span class="step-count">{slideIndex() + 1} / {SLIDES.length}</span>
              <Dialog.CloseButton class="btn small" aria-label={t('close')}>✕ {t('close')}</Dialog.CloseButton>
            </div>
          </div>
          <div class="onboarding-body">
            <p class="onboarding-text">{pick(slide().body)}</p>
            <ul class="onboarding-tips">
              <For each={slide().tips}>
                {(tip) => <li>{pick(tip)}</li>}
              </For>
            </ul>
          </div>
          <div class="onboarding-footer">
            <button type="button" class="btn small onboarding-skip" onClick={() => closeGuide()}>
              {t('onboardingSkip')}
            </button>
            <div class="onboarding-actions">
              <button
                type="button"
                class="btn small"
                disabled={slideIndex() <= 0}
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
              >← {t('onboardingBack')}</button>
              <Show
                when={slideIndex() < SLIDES.length - 1}
                fallback={
                  <button type="button" class="btn primary" onClick={() => finishGuide()}>
                    {t('onboardingStart')}
                  </button>
                }
              >
                <button
                  type="button"
                  class="btn primary"
                  onClick={() => setSlideIndex((i) => Math.min(SLIDES.length - 1, i + 1))}
                >{t('onboardingNext')} →</button>
              </Show>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}

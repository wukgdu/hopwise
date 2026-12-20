import { createSignal } from 'solid-js';
import { Dialog } from '@kobalte/core/dialog';
import { t } from '../i18n/lang.ts';

export default function AboutDialog() {
  const [open, setOpen] = createSignal(false);
  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <Dialog.Trigger class="icon-btn" title={t('about')} aria-label={t('about')}>
        ⓘ {t('about')}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay class="k-dialog-overlay" />
        <Dialog.Content class="k-dialog-content about-dialog-content">
          <div class="about-head">
            <Dialog.Title class="k-dialog-title">{t('aboutTitle')}</Dialog.Title>
            <Dialog.CloseButton class="btn small" aria-label={t('close')}>✕ {t('close')}</Dialog.CloseButton>
          </div>
          <p class="about-intro">{t('aboutIntro')}</p>
          <div class="about-repo">
            <span class="about-repo-label">{t('aboutRepo')}</span>
            <a href="https://github.com/wukgdu/hopwise" target="_blank" rel="noopener noreferrer">
              github.com/wukgdu/hopwise
            </a>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}

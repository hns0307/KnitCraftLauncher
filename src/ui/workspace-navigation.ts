import { useLauncher } from './launcher-state.js';

const TARGETS = {
  appearance: '.settings-appearance', storage: '.settings-storage', java: '.settings-java',
  launch: '.settings-launch', download: '.download-settings', plugins: '.plugin-settings', about: '.settings-about',
} as const;

/** Reveal the actual settings disclosure, keeping the existing draft and plugin mounted. */
export function openPreferences(group: keyof typeof TARGETS): void {
  useLauncher.getState().setPage('settings');
  requestAnimationFrame(() => {
    if (useLauncher.getState().page !== 'settings') return;
    const target = document.querySelector<HTMLElement>(`main ${TARGETS[group]}`);
    if (!target || target.closest('[hidden]')) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    (target.querySelector('summary') ?? target).focus({ preventScroll: true });
    if (target.getBoundingClientRect().top > 130 || target.getBoundingClientRect().top < 8) {
      target.scrollIntoView({ block: 'start' });
    }
  });
}

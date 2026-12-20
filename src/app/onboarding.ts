export const ONBOARDING_STORAGE_KEY = 'hopwise.onboarding.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function isOnboardingDismissed(storage: StorageLike | undefined = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(ONBOARDING_STORAGE_KEY) === 'dismissed';
  } catch {
    return false;
  }
}

export function dismissOnboarding(storage: StorageLike | undefined = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(ONBOARDING_STORAGE_KEY, 'dismissed');
  } catch {
    /* storage may be unavailable (private mode); ignore */
  }
}

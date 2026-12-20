import { describe, expect, it } from 'bun:test';
import { dismissOnboarding, isOnboardingDismissed, ONBOARDING_STORAGE_KEY, type StorageLike } from '../../src/app/onboarding.ts';

describe('onboarding preference persistence', () => {
  it('shows on first visit and stays dismissed after skip/close', () => {
    const map = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => { map.set(key, value); },
    };
    expect(isOnboardingDismissed(storage)).toBe(false);
    dismissOnboarding(storage);
    expect(map.get(ONBOARDING_STORAGE_KEY)).toBe('dismissed');
    expect(isOnboardingDismissed(storage)).toBe(true);
    // A different browser profile / fresh storage starts with the guide again.
    const fresh = new Map<string, string>();
    expect(isOnboardingDismissed({
      getItem: (key) => fresh.get(key) ?? null,
      setItem: (key, value) => { fresh.set(key, value); },
    })).toBe(false);
  });

  it('handles unavailable/throwing storage gracefully', () => {
    expect(isOnboardingDismissed(undefined)).toBe(false);
    expect(() => dismissOnboarding(undefined)).not.toThrow();
    const broken: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(isOnboardingDismissed(broken)).toBe(false);
    expect(() => dismissOnboarding(broken)).not.toThrow();
  });
});

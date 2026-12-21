import { describe, expect, it } from 'bun:test';
import { isTimelineArrowKey, shouldIgnoreShortcutForFocus } from '../../src/app/shortcuts.ts';

describe('keyboard navigation shortcuts', () => {
  it('handles left/right arrows regardless of Shift and ignores modifier chords', () => {
    expect(isTimelineArrowKey({ key: 'ArrowLeft' })).toBe(true);
    expect(isTimelineArrowKey({ key: 'ArrowRight', shiftKey: true } as any)).toBe(true);
    expect(isTimelineArrowKey({ key: 'ArrowLeft', ctrlKey: true })).toBe(false);
    expect(isTimelineArrowKey({ key: 'ArrowRight', metaKey: true })).toBe(false);
    expect(isTimelineArrowKey({ key: ' ' })).toBe(false);
  });

  it('allows timeline arrows while timeline/step navigation buttons are focused', () => {
    expect(shouldIgnoreShortcutForFocus({ key: 'ArrowLeft' }, true, true)).toBe(false);
    expect(shouldIgnoreShortcutForFocus({ key: 'ArrowRight' }, true, true)).toBe(false);
    expect(shouldIgnoreShortcutForFocus({ key: ' ' }, true, true)).toBe(true);
    expect(shouldIgnoreShortcutForFocus({ key: 'ArrowLeft' }, true, false)).toBe(true);
    expect(shouldIgnoreShortcutForFocus({ key: 'ArrowLeft' }, false, false)).toBe(false);
  });
});

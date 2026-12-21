export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

/** Keys that navigate timeline events/steps even while a transport button has focus. */
export function isTimelineArrowKey(e: KeyLike): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  return e.key === 'ArrowLeft' || e.key === 'ArrowRight';
}

/** Interactive controls normally consume shortcuts, except timeline arrows on timeline/step nav buttons. */
export function shouldIgnoreShortcutForFocus(e: KeyLike, interactive: boolean, navControl: boolean): boolean {
  if (!interactive) return false;
  return !(navControl && isTimelineArrowKey(e));
}

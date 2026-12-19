/**
 * Query-param sync for the full-screen option editor.
 * Supports browser Back/Forward and refresh recovery without a separate route page.
 *
 * Params: `option` = option id | `new`, `optionScene` = 0–3 scene index.
 */

import { clampTourOptionSceneIndex } from './listing-option-progression';

export const OPTION_EDITOR_URL_PARAM = 'option';
export const OPTION_EDITOR_SCENE_PARAM = 'optionScene';
export const OPTION_EDITOR_NEW_ID = 'new';

export type OptionEditorUrlState = {
  optionId: string;
  sceneIndex: number;
};

const OPTION_SETUP_PART_KEY = 'traverion-option-setup-part-v1';

export function readOptionSetupPart(): 0 | 1 {
  if (typeof window === 'undefined') return 0;
  return window.sessionStorage.getItem(OPTION_SETUP_PART_KEY) === '1' ? 1 : 0;
}

export function writeOptionSetupPart(part: 0 | 1): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(OPTION_SETUP_PART_KEY, part === 1 ? '1' : '0');
}

export function clearOptionSetupPart(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(OPTION_SETUP_PART_KEY);
}

const OPTION_MEETING_PART_KEY = 'traverion-option-meeting-part-v1';

export function readOptionMeetingPart(): 0 | 1 | 2 | 3 {
  if (typeof window === 'undefined') return 0;
  const raw = window.sessionStorage.getItem(OPTION_MEETING_PART_KEY);
  if (raw === '1' || raw === '2' || raw === '3') return Number(raw) as 1 | 2 | 3;
  return 0;
}

export function writeOptionMeetingPart(part: 0 | 1 | 2 | 3): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(OPTION_MEETING_PART_KEY, String(part));
}

export function clearOptionMeetingPart(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(OPTION_MEETING_PART_KEY);
}

const OPTION_PRICING_PART_KEY = 'traverion-option-pricing-part-v1';

export function readOptionPricingPart(): 0 | 1 | 2 {
  if (typeof window === 'undefined') return 0;
  const raw = window.sessionStorage.getItem(OPTION_PRICING_PART_KEY);
  if (raw === '1' || raw === '2') return Number(raw) as 1 | 2;
  return 0;
}

export function writeOptionPricingPart(part: 0 | 1 | 2): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(OPTION_PRICING_PART_KEY, String(part));
}

export function clearOptionPricingPart(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(OPTION_PRICING_PART_KEY);
}

export function readOptionEditorUrl(
  search: string = typeof window !== 'undefined' ? window.location.search : ''
): OptionEditorUrlState | null {
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const optionId = params.get(OPTION_EDITOR_URL_PARAM)?.trim() ?? '';
  if (!optionId) return null;
  const rawScene = params.get(OPTION_EDITOR_SCENE_PARAM);
  const sceneIndex = clampTourOptionSceneIndex(
    rawScene != null && rawScene !== '' ? Number(rawScene) : 0
  );
  return { optionId, sceneIndex };
}

export function writeOptionEditorUrl(
  state: OptionEditorUrlState | null,
  mode: 'push' | 'replace' = 'replace'
): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!state) {
    url.searchParams.delete(OPTION_EDITOR_URL_PARAM);
    url.searchParams.delete(OPTION_EDITOR_SCENE_PARAM);
  } else {
    url.searchParams.set(OPTION_EDITOR_URL_PARAM, state.optionId);
    url.searchParams.set(OPTION_EDITOR_SCENE_PARAM, String(clampTourOptionSceneIndex(state.sceneIndex)));
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current && mode === 'replace') return;
  // Preserve existing history.state (e.g. supplierListingEditor token) so Back from the
  // option editor does not look like leaving the listing wizard.
  const prev = window.history.state;
  const base =
    typeof prev === 'object' && prev !== null
      ? { ...(prev as Record<string, unknown>) }
      : ({} as Record<string, unknown>);
  const nextState = { ...base, traverionOptionEditor: Boolean(state) };
  if (mode === 'push') {
    window.history.pushState(nextState, '', next);
  } else {
    window.history.replaceState(nextState, '', next);
  }
}

export function optionEditorUrlId(editingId: string | null, isCreate: boolean): string {
  if (isCreate || !editingId) return OPTION_EDITOR_NEW_ID;
  return editingId;
}

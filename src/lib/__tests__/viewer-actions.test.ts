import { describe, expect, it } from 'vitest';
import { buildViewerActions, buildViewerUtilityActions, type ViewerActionContext } from '../viewer-actions';

const fullImage: ViewerActionContext = {
  isVideo: false,
  isFavorite: false,
  canUseAsSource: true,
  canMove: true,
  enhanceEligibility: 'ready',
  isEnhancing: false,
  hasEnhanced: true,
  showingOriginal: false,
};

describe('viewer action models', () => {
  it('keeps hamburger actions separate from direct chrome and utility controls', () => {
    expect(buildViewerActions(fullImage).map((action) => action.id)).toEqual(['similar', 'move', 'delete']);
    expect(buildViewerUtilityActions(fullImage).map((action) => action.id)).toEqual(['enhance', 'queue', 'toggle-version']);
    expect(buildViewerActions(fullImage).at(-1)).toMatchObject({ group: 'danger', danger: true });
  });

  it('omits Similar for video and when the caller lacks the capability', () => {
    expect(buildViewerActions({ ...fullImage, isVideo: true }).map((action) => action.id)).toEqual(['move', 'delete']);
    expect(buildViewerActions({ ...fullImage, canUseAsSource: false }).map((action) => action.id)).not.toContain('similar');
    expect(buildViewerUtilityActions({ ...fullImage, isVideo: true })).toEqual([]);
  });

  it('hides Move when the caller does not support it', () => {
    expect(buildViewerActions({ ...fullImage, canMove: false }).map((action) => action.id)).toEqual(['similar', 'delete']);
  });

  it('keeps Enhance visible with explanations for unavailable eligibility states', () => {
    expect(buildViewerUtilityActions({ ...fullImage, enhanceEligibility: 'too-large' })[0]).toMatchObject({
      disabled: true,
      hint: 'This image is too large to enhance on this device.',
    });
    expect(buildViewerUtilityActions({ ...fullImage, enhanceEligibility: 'unavailable' })[0]).toMatchObject({
      disabled: true,
      hint: 'Enhancement is not available on this device.',
    });
    expect(buildViewerUtilityActions({ ...fullImage, enhanceEligibility: 'checking' })[0].disabled).toBe(true);
  });

  it('prevents duplicate runs while enhancing but preserves version access', () => {
    const actions = buildViewerUtilityActions({ ...fullImage, isEnhancing: true });
    expect(actions[0]).toMatchObject({ label: 'Enhancing…', disabled: true });
    expect(actions.some((action) => action.id === 'queue')).toBe(false);
    expect(actions.some((action) => action.id === 'toggle-version')).toBe(true);
  });

  it('only offers queueing when the image is ready and not already running', () => {
    expect(buildViewerUtilityActions({ ...fullImage, enhanceEligibility: 'too-large' }).some((action) => action.id === 'queue')).toBe(false);
    expect(buildViewerUtilityActions({ ...fullImage, enhanceEligibility: 'ready' }).some((action) => action.id === 'queue')).toBe(true);
  });

  it('reflects original/enhanced labels', () => {
    expect(buildViewerUtilityActions(fullImage).find((action) => action.id === 'toggle-version')?.label).toBe('Show original');
    expect(buildViewerUtilityActions({ ...fullImage, showingOriginal: true }).find((action) => action.id === 'toggle-version')?.label).toBe('Show enhanced 2×');
  });
});

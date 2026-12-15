import type { Ionicons } from '@expo/vector-icons';

export type ViewerActionId =
  | 'favorite'
  | 'share'
  | 'info'
  | 'similar'
  | 'enhance'
  | 'queue'
  | 'toggle-version'
  | 'move'
  | 'delete';

export type ViewerActionGroup = 'item' | 'discover' | 'enhance' | 'organize' | 'danger';
export type ViewerEnhanceEligibility = 'ready' | 'too-large' | 'checking' | 'unavailable' | null;

export interface ViewerActionContext {
  isVideo: boolean;
  isFavorite: boolean;
  canUseAsSource: boolean;
  canMove: boolean;
  enhanceEligibility: ViewerEnhanceEligibility;
  isEnhancing: boolean;
  hasEnhanced: boolean;
  /** Scale of the enhanced version currently displayed (2 or 4), if any. */
  enhancedScale?: number | null;
  showingOriginal: boolean;
}

export interface ViewerAction {
  id: ViewerActionId;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  group: ViewerActionGroup;
  disabled?: boolean;
  hint?: string;
  danger?: boolean;
  selected?: boolean;
}

/** Hamburger actions. Favorite/Share/Info live directly in viewer chrome. */
export function buildViewerActions(context: ViewerActionContext): ViewerAction[] {
  const actions: ViewerAction[] = [];
  if (!context.isVideo && context.canUseAsSource) {
    actions.push({ id: 'similar', label: 'Find similar images', icon: 'sparkles-outline', group: 'discover' });
  }
  if (context.canMove) {
    actions.push({ id: 'move', label: 'Move to folder', icon: 'folder-open-outline', group: 'organize' });
  }
  actions.push({ id: 'delete', label: 'Delete', icon: 'trash-outline', group: 'danger', danger: true });
  return actions;
}

/** Bottom-left utility drawer. Enhance stays visible with an explanation when unavailable. */
export function buildViewerUtilityActions(context: ViewerActionContext): ViewerAction[] {
  if (context.isVideo) return [];
  const actions: ViewerAction[] = [];
  const ready = context.enhanceEligibility === 'ready';
  const tooLarge = context.enhanceEligibility === 'too-large';
  const checking = context.enhanceEligibility === 'checking' || context.enhanceEligibility === null;

  actions.push({
    id: 'enhance',
    label: context.isEnhancing ? 'Enhancing…' : 'Enhance now',
    icon: 'color-wand-outline',
    group: 'enhance',
    disabled: context.isEnhancing || !ready,
    hint: context.isEnhancing
      ? 'Enhancement is already in progress.'
      : tooLarge
        ? 'This image is too large to enhance on this device.'
        : checking
          ? 'Checking whether this image can be enhanced.'
          : !ready
            ? 'Enhancement is not available on this device.'
            : undefined,
  });

  if (ready && !context.isEnhancing) {
    actions.push({ id: 'queue', label: 'Add to enhance queue', icon: 'list-circle-outline', group: 'enhance' });
  }
  if (context.hasEnhanced) {
    actions.push({
      id: 'toggle-version',
      label: context.showingOriginal ? `Show enhanced ${context.enhancedScale ?? 2}×` : 'Show original',
      icon: 'swap-horizontal-outline',
      group: 'enhance',
    });
  }
  return actions;
}

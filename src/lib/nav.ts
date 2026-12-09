import { router, type Href } from 'expo-router';

/**
 * Goes back when there is somewhere to go; otherwise replaces the current screen
 * with `fallback`. Prevents the dev-only "GO_BACK was not handled" warning when a
 * screen is the root of the stack (deep link, restored state, etc.).
 */
export function goBack(fallback: Href = '/'): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

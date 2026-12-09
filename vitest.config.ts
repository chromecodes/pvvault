import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
  resolve: {
    // react-native's Flow entry breaks Vite's parser; theme tests run against
    // react-native-web's StyleSheet, and quick-crypto is mocked per-test-file.
    alias: [
      { find: /^react-native$/, replacement: 'react-native-web' },
      { find: /^react-native-quick-crypto$/, replacement: '@no-op' },
    ],
  },
});

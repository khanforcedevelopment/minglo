import { baseConfig } from '../../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    rules: {
      // NestJS DI relies on runtime class references in constructor parameters,
      // so `import type` would break injection.
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
];

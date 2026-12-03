import expoConfig from 'eslint-config-expo/flat.js';
import { baseIgnores } from '../../eslint.config.mjs';

export default [
  baseIgnores,
  ...expoConfig,
  {
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
];

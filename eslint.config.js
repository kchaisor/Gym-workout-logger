import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'dist-server', 'dev-dist'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // `const { drop, ...keep } = row` is how fields are left out.
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
      // The Grok Bot private app gate handles sign-in; importing this blocks publish_app.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/cursor/identity', '**/cursor/identity.*'],
              message: 'The private app gate handles auth, and this import blocks publish_app.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/server/**/*.ts'],
    languageOptions: {
      parserOptions: { project: './tsconfig.server.test.json', tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // A forgotten await in here can commit a transaction before its writes land.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        document: 'readonly',
        fetch: 'readonly',
        getComputedStyle: 'readonly',
        indexedDB: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        URL: 'readonly',
        window: 'readonly',
      },
    },
  },
);

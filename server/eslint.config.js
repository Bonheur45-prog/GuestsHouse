import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'migrations', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      // Use the logger (src/config/logger.ts): it hides passwords, tokens and ID numbers.
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'pg', message: 'Only src/data talks to the database. Use inCompany() or asPlatform().' },
            {
              name: 'drizzle-orm/node-postgres',
              message: 'Only src/data talks to the database. Use inCompany() or asPlatform().',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/data/**/*.ts', 'test/db/globalSetup.ts', 'test/db/tenancy.test.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['src/cli/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);

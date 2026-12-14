import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['node_modules/**', 'site/node_modules/**', 'site/dist/**', 'site/.astro/**', 'help/node_modules/**', 'help/dist/**', 'help/.astro/**', 'dist/**', '.wrangler/**', 'coverage/**', '.prova-bundle/**', 'scripts/prova-entries/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['public/sw.js'],
    languageOptions: {
      globals: {
        ...globals.serviceworker,
      },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', '*.ts', '*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker,
      },
    },
  },
  {
    // As abas, opções e itens de menu do React Aria montam-se numa passagem depois do resto:
    // ler com getBy* logo a seguir a outro find* falha às vezes. Nos testes, use findBy*.
    files: ['src/**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.property.name=/^(get|getAll)ByRole$/][arguments.0.value=/^(tab|option|menuitem|menuitemradio|menuitemcheckbox)$/]",
          message:
            'Abas, opções e itens de menu do React Aria aparecem numa passagem seguinte: use await findByRole / findAllByRole.',
        },
      ],
    },
  },
  {
    files: ['docs/design/tools/*.mjs', 'site/*.mjs', 'help/*.mjs', 'help/scripts/**/*.mjs', 'scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // Scripts CommonJS de Node junto dos mocks (ex.: marketing/*/tools/render-static.cjs).
    files: ['docs/design/**/tools/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // As ferramentas dos mocks correm no Node mas mandam funções ao navegador (Playwright
    // `page.evaluate`, jsdom em expand_dc.mjs): `document` e `getComputedStyle` são do navegador.
    files: ['docs/design/tools/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
)

import js from '@eslint/js';

export default [
    {
        ignores: [
            'node_modules/**',
            'coverage/**',
            'docs/**',
            'schemas/**',
            'icons/**',
        ],
    },
    js.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                console: 'readonly',
                logError: 'readonly',
                TextDecoder: 'readonly',
                TextEncoder: 'readonly',
                global: 'readonly',
            },
        },
        rules: {
            'no-empty': ['error', {allowEmptyCatch: true}],
            'no-unused-vars': ['error', {
                argsIgnorePattern: '^_',
                varsIgnorePattern: '^_',
                caughtErrors: 'none',
            }],
        },
    },
];

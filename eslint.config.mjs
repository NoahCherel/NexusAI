import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettierConfig from 'eslint-config-prettier';

const eslintConfig = defineConfig([
    ...nextVitals,
    ...nextTs,
    prettierConfig,
    {
        rules: {
            // React Compiler advice (eslint-plugin-react-hooks 7.1): the app does not use the
            // compiler, and the flagged effects (state reset on prop change, async loads) work.
            // Kept visible as warnings; fix them when a component is reworked anyway.
            'react-hooks/set-state-in-effect': 'warn',
        },
    },
    // Override default ignores of eslint-config-next.
    globalIgnores([
        // Default ignores of eslint-config-next:
        '.next/**',
        'out/**',
        'build/**',
        'next-env.d.ts',
        // Vendored SillyTavern extension, maintained as a separate repository/license.
        'Megumin-Suite/**',
    ]),
]);

export default eslintConfig;

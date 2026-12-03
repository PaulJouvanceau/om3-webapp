import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";
import importPlugin from "eslint-plugin-import";
import tsParser from "@typescript-eslint/parser";
import tsPlugin from "@typescript-eslint/eslint-plugin";

const SOURCES = ["**/*.{js,jsx,ts,tsx}"];
const TYPESCRIPT = ["**/*.{ts,tsx}"];
// The globals vitest sets (globals: true in vite.config.js), jest its alias (setupTests.js);
// globals 14 has no set of them.
const VITEST = Object.fromEntries(
    ["describe", "test", "it", "expect", "vi", "jest", "beforeAll", "afterAll", "beforeEach", "afterEach", "suite", "bench", "expectTypeOf", "assertType"]
        .map((name) => [name, "readonly"]),
);
const TESTS = ["**/tests/**", "**/*.test.{js,jsx,ts,tsx}", "setupTests.js"];

export default [
    {ignores: ["dist/**", "node_modules/**", "coverage/**"]},

    // Every source: the recommended rules, React and its accessibility, in the browser.
    {
        files: SOURCES,
        ...js.configs.recommended,
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            parserOptions: {ecmaFeatures: {jsx: true}},
            // process.env.NODE_ENV replaced by Vite at the build.
            globals: {...globals.browser, process: "readonly"},
        },
        settings: {
            react: {version: "detect"},
            "import/resolver": {node: {extensions: [".js", ".jsx", ".ts", ".tsx"]}},
        },
    },
    {files: SOURCES, ...react.configs.flat.recommended},
    // The automatic JSX runtime (jsx: react-jsx): no React in scope needed.
    {files: SOURCES, ...react.configs.flat["jsx-runtime"]},
    {files: SOURCES, plugins: {"react-hooks": reactHooks}, rules: reactHooks.configs.recommended.rules},
    {files: SOURCES, ...jsxA11y.flatConfigs.recommended},
    {
        files: SOURCES,
        plugins: {import: importPlugin},
        rules: {
            "import/no-duplicates": "error",
            "import/first": "error",
        },
    },
    {
        files: SOURCES,
        rules: {
            // The props are typed by TypeScript in .tsx, documented in .jsx: no runtime prop-types.
            "react/prop-types": "off",
            "no-unused-vars": ["error", {argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none"}],
        },
    },

    // TypeScript: its parser, its recommended rules in place of the ones it does better.
    {
        files: TYPESCRIPT,
        languageOptions: {parser: tsParser},
        plugins: {"@typescript-eslint": tsPlugin},
        rules: {
            ...tsPlugin.configs["eslint-recommended"].overrides[0].rules,
            ...tsPlugin.configs.recommended.rules,
            "no-unused-vars": "off",
            "@typescript-eslint/no-unused-vars": ["error", {argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none"}],
        },
    },

    // Tests: the vitest globals (globals: true in vite.config.js), and node.
    {
        files: TESTS,
        languageOptions: {globals: {...globals.node, ...VITEST}},
    },
    // The build and the tools: node.
    {
        files: ["*.config.{js,ts}", "scripts/**"],
        languageOptions: {globals: {...globals.node}},
    },
];

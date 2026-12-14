#!/usr/bin/env node
'use strict';

const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CONFIG_PKG = '@valentindft/ng-base-config';
const CONFIG_PKG_VERSION_RANGE = '^1.0.0';

/** Selector prefix, the same across every project. `--prefix` is an exception. */
const DEFAULT_PREFIX = 'app';

/** Path aliases, so a cross-layer import reads better than `../../../`. */
const PATH_ALIASES = {
  '@core/*': ['./src/app/core/*'],
  '@features/*': ['./src/app/features/*'],
  '@shared/*': ['./src/app/shared/*'],
  '@env': ['./src/environments/environment'],
};

const TEMPLATES_DIR = path.join(__dirname, '..', 'templates');

/**
 * Runs a shell command, echoing it first, and inherits stdio so the Angular
 * CLI prompts stay interactive.
 *
 * @param {string} cmd Command line to execute.
 * @returns {void}
 */
function run(cmd) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { stdio: 'inherit' });
}

/**
 * Reads the project name and the optional selector prefix from the CLI
 * arguments.
 *
 * @param {string[]} argv Arguments, without the node and script paths.
 * @returns {{ name: string | undefined, prefix: string }} Parsed options.
 */
function parseArgs(argv) {
  const [name, ...rest] = argv;
  const opts = { prefix: DEFAULT_PREFIX };

  for (const arg of rest) {
    if (arg.startsWith('--prefix=')) {
      opts.prefix = arg.slice('--prefix='.length);
    }
  }

  return { name, ...opts };
}

/**
 * Parses a JSON file that carries comments, as the Angular CLI generates them.
 * Does not handle `//` inside a string value.
 *
 * @param {string} filePath Path to the file to read.
 * @returns {object} Parsed content.
 */
function readJsonC(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  return JSON.parse(stripped);
}

const { name, prefix } = parseArgs(process.argv.slice(2));

if (!name) {
  console.error('Usage : create-ng-app <nom-app> [--prefix=xxx]');
  console.error('Exemple : create-ng-app nextframe');
  console.error(`--prefix est une exception : le défaut est « ${DEFAULT_PREFIX} » partout.`);
  process.exit(1);
}

// 1. Scaffold Angular with the latest CLI. Remaining prompts (SSR, zoneless,
//    depending on the Angular version) show up as usual.
run(`npx -y @angular/cli@latest new ${name} --style=scss --routing`);

process.chdir(name);
run('git branch -M main');

// 2. Drop the .prettierrc `ng new` just wrote: the shared config is wired
//    through the "prettier" key of package.json, which wins anyway.
for (const file of ['.prettierrc', '.prettierrc.json', '.prettierrc.js', 'prettier.config.js']) {
  fs.rmSync(file, { force: true });
}

// 3. Lint, format and git-hook tooling, plus the shared config.
run(
  `npm install -D ${CONFIG_PKG}@${CONFIG_PKG_VERSION_RANGE} eslint @eslint/js typescript-eslint angular-eslint prettier husky lint-staged stylelint stylelint-config-standard-scss`,
);

// 4. ESLint. The .mjs extension forces ESM whatever the package.json "type" is.
fs.writeFileSync(
  'eslint.config.mjs',
  `import buildConfig from '${CONFIG_PKG}/eslint';

export default buildConfig({ prefix: '${prefix}' });
`,
);

// 5. Prettier and the npm scripts.
const pkgPath = 'package.json';
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
pkg.prettier = `${CONFIG_PKG}/prettier`;
pkg.scripts = {
  ...pkg.scripts,
  lint: 'eslint .',
  'lint:styles': 'stylelint "**/*.{scss,css}"',
  format: 'prettier --write .',
};
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

// 6. Stylelint and lint-staged. Both need their own file: package.json only
//    takes inline objects, not a reference to an external package.
fs.writeFileSync(
  'lint-staged.config.cjs',
  `module.exports = require('${CONFIG_PKG}/lint-staged');\n`,
);
fs.writeFileSync('stylelint.config.cjs', `module.exports = require('${CONFIG_PKG}/stylelint');\n`);

// 7. TypeScript: shared strict base on top of what `ng new` generated, plus the
//    path aliases. Adding the base twice is guarded against.
const tsconfigPath = 'tsconfig.json';
const tsconfig = readJsonC(tsconfigPath);
const existingExtends = tsconfig.extends ? [].concat(tsconfig.extends) : [];
const sharedTsconfig = `${CONFIG_PKG}/tsconfig/base.json`;
tsconfig.extends = existingExtends.includes(sharedTsconfig)
  ? existingExtends
  : [...existingExtends, sharedTsconfig];
tsconfig.compilerOptions = { ...(tsconfig.compilerOptions || {}), paths: PATH_ALIASES };
fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2) + '\n');

// 8. Folder structure, and the environments the `@env` alias points at.
for (const dir of ['core', 'shared', 'features']) {
  fs.mkdirSync(`src/app/${dir}`, { recursive: true });
  fs.writeFileSync(`src/app/${dir}/.gitkeep`, '');
}
run('npx ng generate environments');

// 9. SCSS theme. `src/styles` goes on the Sass load path below, so a component
//    style just needs `@use 'theme' as *;`.
fs.mkdirSync('src/styles', { recursive: true });
const stylesTemplates = path.join(TEMPLATES_DIR, 'styles');
for (const file of fs.readdirSync(stylesTemplates)) {
  fs.copyFileSync(path.join(stylesTemplates, file), `src/styles/${file}`);
}

fs.writeFileSync(
  'src/styles.scss',
  `// Document-level styles only. Everything else belongs to component styles,
// which reach the theme through \`@use 'theme' as *;\`.
//
// Paths are relative here: this file sits at the root of src/, outside the
// styles/ folder declared as a load path.

@use './styles/reset';
`,
);

// Load path on `build` only: the `test` target declares no options and
// inherits from `build`, so giving it some would break that inheritance.
const ngJsonPath = 'angular.json';
const ngJson = JSON.parse(fs.readFileSync(ngJsonPath, 'utf8'));
const project = Object.values(ngJson.projects)[0];
const targets = project.architect || project.targets;
targets.build.options = {
  ...(targets.build.options || {}),
  stylePreprocessorOptions: { includePaths: ['src/styles'] },
};
fs.writeFileSync(ngJsonPath, JSON.stringify(ngJson, null, 2) + '\n');

// 10. Node version, read by nvm, Vercel and Netlify.
fs.writeFileSync('.nvmrc', '24\n');

// 11. CI.
fs.mkdirSync('.github/workflows', { recursive: true });
fs.writeFileSync(
  '.github/workflows/ci.yml',
  `name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  lint-and-test:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@v7

      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: npm

      - run: npm ci

      - name: Lint
        run: npm run lint

      - name: Lint styles
        run: npm run lint:styles

      - name: Test
        run: npm test -- --watch=false
`,
);

// 12. Git hooks.
run('npx husky init');
fs.writeFileSync('.husky/pre-commit', 'npx lint-staged\n');
fs.writeFileSync('.husky/pre-push', 'npm test -- --watch=false\n');

// 13. Baseline commit.
run('git add -A');
run('git commit -m "chore: scaffold via create-ng-app (eslint/prettier/ts/husky communs)"');

console.log(`\n${name} est prêt : Angular, ESLint/Prettier/Stylelint/TS partagés, thème SCSS.\n`);

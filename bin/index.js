#!/usr/bin/env node
'use strict';

const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Le package est public sur npmjs — aucune configuration de registre ni de
// token n'est necessaire sur la machine.
const CONFIG_PKG = '@valentindft/ng-base-config';
const CONFIG_PKG_VERSION_RANGE = '^1.0.0';

// Prefix de selecteur par defaut, le meme sur tous mes projets.
const DEFAULT_PREFIX = 'app';

// Alias de chemin, pour que tout import qui franchit une couche soit lisible
// au lieu de remonter en '../../../'.
const PATH_ALIASES = {
  '@core/*': ['./src/app/core/*'],
  '@features/*': ['./src/app/features/*'],
  '@shared/*': ['./src/app/shared/*'],
  '@env': ['./src/environments/environment'],
};

const TEMPLATES_DIR = path.join(__dirname, '..', 'templates');

function run(cmd) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { stdio: 'inherit' });
}

function parseArgs(argv) {
  const [name, ...rest] = argv;
  const opts = { prefix: DEFAULT_PREFIX };
  for (const arg of rest) {
    if (arg.startsWith('--prefix=')) opts.prefix = arg.slice('--prefix='.length);
  }
  return { name, ...opts };
}

function readJsonC(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  return JSON.parse(stripped);
}

const { name, prefix } = parseArgs(process.argv.slice(2));

if (!name) {
  console.error('Usage: create-ng-app <nom-app> [--prefix=xxx]');
  console.error('Exemple: create-ng-app nextframe');
  console.error(`--prefix est une exception : le defaut est '${DEFAULT_PREFIX}' sur tous les projets.`);
  process.exit(1);
}

// 1. Scaffold Angular — toujours la dernière version de la CLI.
//    Les prompts restants (SSR, zoneless, etc. selon la version d'Angular)
//    s'affichent normalement, tu y réponds toi meme.
run(`npx -y @angular/cli@latest new ${name} --style=scss --routing`);

process.chdir(name);

// Renomme la branche 'master' en 'main'
run('git branch -M main');

// 1bis. `ng new` depose son propre .prettierrc. Il prendrait le pas sur la
//       config partagee branchee plus bas via la cle "prettier" du
//       package.json — ou, au mieux, resterait un doublon muet. On le retire.
for (const f of ['.prettierrc', '.prettierrc.json', '.prettierrc.js', 'prettier.config.js']) {
  fs.rmSync(f, { force: true });
}

// 2. Outils de lint/format/git-hooks + la config partagée (npmjs, public)
run(
  `npm install -D ${CONFIG_PKG}@${CONFIG_PKG_VERSION_RANGE} eslint @eslint/js typescript-eslint angular-eslint prettier husky lint-staged stylelint stylelint-config-standard-scss`,
);

// 3. eslint.config.mjs — appelle la factory partagée avec le prefix du projet
// .mjs force ESM quel que soit le "type" du package.json (Angular 17+ = "type" :"module")
fs.writeFileSync(
  'eslint.config.mjs',
  `import buildConfig from '${CONFIG_PKG}/eslint';

export default buildConfig({ prefix: '${prefix}' });
`,
);

// 4. Branchement prettier / lint-staged / scripts dans package.json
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

// 4bis. Lint-staged dans un fichier dédié — package.json ne supporte que
//       des objets en inline, pas des références de packages externes
fs.writeFileSync(
    'lint-staged.config.cjs',
    `module.exports = require('${CONFIG_PKG}/lint-staged');\n`,
);

// 4ter. Stylelint
fs.writeFileSync(
  'stylelint.config.cjs',
  `module.exports = require('${CONFIG_PKG}/stylelint');\n`,
);

// 5. tsconfig.json — étend la base partagée en plus de ce que ng new a généré
const tsconfigPath = 'tsconfig.json';
const tsconfig = readJsonC(tsconfigPath);
const existingExtends = tsconfig.extends
  ? [].concat(tsconfig.extends)
  : [];
const sharedTsconfig = `${CONFIG_PKG}/tsconfig/base.json`;
tsconfig.extends = existingExtends.includes(sharedTsconfig)
  ? existingExtends
  : [...existingExtends, sharedTsconfig];
tsconfig.compilerOptions = { ...(tsconfig.compilerOptions || {}), paths: PATH_ALIASES };
fs.writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2) + '\n');

// 5bis. Structure de dossiers Angular
for (const dir of ['core', 'shared', 'features']) {
  fs.mkdirSync(`src/app/${dir}`, { recursive: true });
  fs.writeFileSync(`src/app/${dir}/.gitkeep`, '');
}

// 5ter. src/environments/ — pour que l'alias @env resolve
run('npx ng generate environments');

// 5quater. Theme SCSS : tokens, breakpoints, mixins, reset, barrel.
//          `src/styles` part en includePaths, donc un composant fait
//          `@use 'theme' as *;` sans chemin relatif.
fs.mkdirSync('src/styles', { recursive: true });
const stylesTemplates = path.join(TEMPLATES_DIR, 'styles');
for (const file of fs.readdirSync(stylesTemplates)) {
  fs.copyFileSync(path.join(stylesTemplates, file), `src/styles/${file}`);
}

fs.writeFileSync(
  'src/styles.scss',
  `// Styles globaux.
//
// Ce fichier ne porte que le document : reset et typographie de base. Tout le
// reste vit dans les styles de composants, qui consomment le theme via
// \`@use 'theme' as *;\` (resolu par stylePreprocessorOptions.includePaths).
//
// Les chemins sont relatifs ici : ce fichier est a la racine de src/, hors du
// dossier styles/ declare en load path.

@use './styles/reset';
`,
);

// 5quinquies. angular.json — declare src/styles en load path Sass
const ngJsonPath = 'angular.json';
const ngJson = JSON.parse(fs.readFileSync(ngJsonPath, 'utf8'));
const project = Object.values(ngJson.projects)[0];
const targets = project.architect || project.targets;
// Uniquement sur `build` : la cible `test` ne declare aucune option et herite
// de `build`. Lui en ajouter casserait cet heritage.
targets.build.options = {
  ...(targets.build.options || {}),
  stylePreprocessorOptions: { includePaths: ['src/styles'] },
};
fs.writeFileSync(ngJsonPath, JSON.stringify(ngJson, null, 2) + '\n');

// 6. .nvmrc — fixe la version Node pour nvm, Vercel et Netlify
fs.writeFileSync('.nvmrc', '24\n');

// 7. GitHub Actions CI — lint + tests sur chaque push/PR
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

// 8. Husky
run('npx husky init');
fs.writeFileSync('.husky/pre-commit', 'npx lint-staged\n');
fs.writeFileSync('.husky/pre-push', 'npm test -- --watch=false\n');

// 9. Commit de la base
run('git add -A');
run('git commit -m "chore: scaffold via create-ng-app (eslint/prettier/ts/husky communs)"');

console.log(
  `\n${name} est prêt : Angular dernière version + ESLint/Prettier/TS partages + Husky configures.\n`,
);

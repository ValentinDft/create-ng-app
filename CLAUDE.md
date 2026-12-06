<!-- prettier-ignore -->
@~/Desktop/Code/memory/stack/angular.md
@~/Desktop/Code/memory/stack/design.md

<!-- Ne retire pas le `prettier-ignore` ci-dessus : en Markdown GFM un `~` isolé ouvre un barré,
     donc Prettier réécrirait `@~/…` en `@~~/…` et casserait les imports. -->

Ce CLI met en place les conventions décrites dans les fichiers importés ci-dessus — source de
vérité : `~/Desktop/Code/memory`. Toute convention que le scaffolding installe doit venir de là ;
l'inverse n'est pas vrai, le CLI n'est pas la référence.

# @valentindft/create-ng-app

CLI de scaffolding : `npx @valentindft/create-ng-app <nom>`. Orchestre `ng new` puis branche
`@valentindft/ng-base-config` et tout le socle commun. Repo :
`github.com/ValentinDft/create-ng-app`.

Vue d'ensemble du toolkit : la mémoire, `projets/angular-base-toolkit.md`.

## Structure

- `bin/index.js` — le script, en CommonJS, exécuté par `npx`. Séquentiel et sans dépendance : tout
  passe par `node:fs`, `node:path` et `execSync`.
- `templates/styles/` — le thème SCSS copié tel quel dans `src/styles/` du projet généré. Les
  modifier ici change tous les futurs projets, pas les existants.

Le détail des étapes est dans le `README.md`, et les commentaires du script sont la référence.

## Contraintes à connaître

- **`includePaths` ne se pose que sur la cible `build`** d'`angular.json`. La cible `test` ne
  déclare aucune option et **hérite** de `build` ; lui ajouter des options casserait cet héritage.
- **Le `.prettierrc` de `ng new` est supprimé.** La config Prettier vient de la clé `prettier` du
  `package.json`. Laisser les deux crée un doublon muet, et Prettier résout `package.json` en
  premier — le fichier local ne sert donc à rien tout en ayant l'air de servir.
- `prefix` vaut `app` par défaut. `--prefix=` reste accepté pour un cas particulier, mais la
  convention est `app` partout. Une ancienne version déduisait le prefix des 3 premières lettres du
  nom : c'est ce qui a donné `pix` à Pixel War.
- Les alias `@core/*`, `@features/*`, `@shared/*`, `@env` sont écrits dans `compilerOptions.paths`
  du `tsconfig.json`. `@env` suppose `src/environments/`, d'où l'appel à
  `ng generate environments` juste avant.
- L'ajout de l'`extends` partagé est **idempotent** : relancer le script n'empile pas deux fois la
  même entrée.
- `templates/styles/_variables.scss` ne contient que des **placeholders** neutres, de quoi que le
  reset et les mixins compilent. Un projet les remplace par ses vrais tokens dès que son identité
  visuelle existe. Ne pas y mettre les couleurs d'un projet particulier.
- `readJsonC()` retire les commentaires avant de parser le `tsconfig.json` généré par Angular. Il ne
  gère pas les `//` dans une valeur de chaîne : à garder en tête si on lui donne un autre fichier.
- `files` dans `package.json` doit lister `bin` **et** `templates`, sinon le package publié est
  inutilisable.

## Publication

Identique à `ng-base-config` : bumper `version`, commiter, `git tag vX.Y.Z && git push --tags`.
GitHub Actions publie sur npmjs via le trusted publishing (OIDC), et échoue si le tag ne correspond
pas à la `version` du `package.json`.

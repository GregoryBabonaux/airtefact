<h1 align="center">AIrtefact</h1>

<p align="center">
  <strong>Publier et relire, chez soi, les pages HTML que fabriquent vos agents IA</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Français</b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="Licence : MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg" alt="Node 22 ou plus"></a>
  <a href="docs/mcp.md"><img src="https://img.shields.io/badge/MCP-serveur-E2552D.svg" alt="Serveur MCP intégré"></a>
  <a href="https://github.com/anvilnine/artifacts"><img src="https://img.shields.io/badge/fork%20de-anvilnine%2Fartifacts-555.svg" alt="Fork de anvilnine/artifacts"></a>
</p>

<p align="center">
  <img src="docs/images/airtefact-viewer.jpg" alt="AIrtefact : la liste des artefacts à gauche, un artefact au centre avec deux commentaires épinglés, les fils de discussion à droite" width="900"><br>
  <sub>La liste à gauche, l'artefact au centre, les commentaires de relecture à droite.</sub>
</p>

---

Un agent écrit une page HTML et la publie en un appel MCP. Vous l'ouvrez dans le tableau de bord,
vous cliquez sur n'importe quel élément de la page et vous y épinglez une remarque. L'agent lit les
remarques ouvertes par MCP, publie une version corrigée, répond et clôt. Tout tourne dans un seul
conteneur sur votre serveur, en privé par défaut.

AIrtefact fonctionne avec n'importe quel client MCP : Claude Code, les applications Claude (comme
connecteur personnalisé), Codex, Cursor, ou vos propres scripts via l'API REST.

## Un fork de anvilnine/artifacts

AIrtefact est construit sur [**anvilnine/artifacts**](https://github.com/anvilnine/artifacts),
d'[Anvil Nine](https://anvilnine.com) : un hébergeur d'artefacts auto-hébergé, dans l'esprit de
Claude, publié sous licence MIT. La publication, le serveur MCP, les clés d'API à portée limitée,
les liens privés, les backends de stockage, la CLI et la plupart des fonctions listées dans
[Hérité du projet d'origine](#hérité-du-projet-dorigine) viennent de ce projet. Un grand merci à
ses auteurs.

Ce fork ajoute ce dont un circuit de relecture a besoin : des commentaires que l'agent peut
traiter, un tableau de bord qui affiche l'artefact sur place, des dossiers et des tags visibles,
l'aperçu à différentes tailles d'écran, un stockage de données pour les artefacts et l'export ZIP.
Le détail suit.

## Ce qu'apporte AIrtefact

- **Commentaires épinglés.** Cliquez sur **Comment**, puis sur un élément de la page, et écrivez
  une remarque. Une pastille numérotée reste accrochée à l'élément, les fils s'affichent dans un
  volet latéral, et l'agent les lit avec `list_comments` avant de répondre avec `reply_comment` et
  `resolve_comment`. Les commentaires sont stockés à côté de l'artefact et le suivent s'il est
  renommé.
- **Les artefacts affichés dans le tableau de bord.** La liste occupe un volet à gauche dont la
  largeur se règle et se mémorise, et l'artefact sélectionné occupe le reste de l'écran. **Full
  page** replie la liste. La sélection est dans l'URL : un rechargement ou un lien partagé rouvre le
  même artefact. Fermer un artefact ramène à une page d'accueil avec une zone de dépôt, des actions
  rapides et les artefacts récents.
- **Tailles d'écran.** Prévisualisez un artefact en Mobile 375×812, Tablet 768×1024, Laptop
  1280×800 ou Desktop 1440×900, en portrait ou en paysage. La page est rendue à cette taille réelle
  (ses media queries s'appliquent), puis réduite pour tenir à l'écran. Les pastilles et les clics de
  commentaire restent précis.
- **Dossiers et tags.** Les projets s'affichent comme des dossiers repliables avec leur nombre
  d'artefacts. Une barre liste tous les tags et filtre la liste d'un clic.
- **Un stockage de données pour les artefacts.** La page d'un artefact privé peut garder des
  documents JSON sur le serveur (collections, filtres, tri) au lieu de `localStorage` : une
  checklist ou un sondage affiche le même état sur tous les appareils. Un fichier SQLite dans
  `/data`. Les agents relisent ces données avec `get_artifact_data`. Voir
  [Stockage de données](#stockage-de-données).
- **Téléchargement en ZIP.** Chaque artefact, sauf une redirection, se télécharge avec tous ses
  fichiers, tel qu'il a été publié.
- **Prêt pour Coolify et les reverse proxies.** Un `HEALTHCHECK` Docker qui fonctionne sans curl,
  un réglage `DASHBOARD_URL` pour l'installation à deux hôtes, et une interface plus sobre (fond
  uni, lignes compactes, pas de halo au survol).

<p align="center">
  <img src="docs/images/airtefact-mobile.jpg" alt="Le même artefact prévisualisé en taille Mobile, 375 sur 812" width="900"><br>
  <sub>Le même artefact en taille Mobile : ses propres règles responsive s'appliquent, les pastilles suivent.</sub>
</p>

## Hérité du projet d'origine

Tout ce que fait [anvilnine/artifacts](https://github.com/anvilnine/artifacts) est toujours là :

- **Types de contenu :** HTML, un composant React seul (JSX/TSX, sans étape de build), Markdown,
  diagrammes BPMN 2.0, PDF, sites statiques zippés, redirections, et builds APK/AAB/IPA avec une
  page d'installation.
- **Publier de partout :** glisser-déposer dans le tableau de bord, la [CLI](docs/cli.md),
  l'[API REST](docs/api.md) et le [serveur MCP](docs/mcp.md) intégré.
- **Contrôle d'accès :** des comptes administrateur et membre, des clés d'API révocables à portée limitée
  (`read`, `publish`, `full`), des artefacts privés ouverts par des liens signés que l'on peut
  renouveler, des artefacts protégés par mot de passe, des slugs impossibles à deviner et `noindex`
  partout.
- **Backends de stockage :** fichiers simples (par défaut), buckets compatibles S3, dépôt git,
  Postgres ou SQLite.
- **Le reste :** dates d'expiration, QR codes, aperçus de liens, cadre de visualisation optionnel,
  personnalisation de la marque, [intégration dans d'autres pages](docs/embedding.md) et
  déploiements de prévisualisation depuis la CI.

## Comment fonctionne la boucle de relecture

```
 agent ── publish_artifact ──▶ AIrtefact ──▶ vous l'ouvrez dans le tableau de bord
   ▲                                                  │
   │                                Comment → clic sur un élément → remarque
   │                                                  │
   └── list_comments → update_artifact → resolve_comment ◀┘
```

## Démarrage rapide

### En local

Les artefacts doivent être servis depuis un hôte à part (voir [Sécurité](#sécurité)). En local,
`app.dev.localhost` et `art.dev.localhost` pointent tous deux vers votre machine et comptent comme
un même site, ce dont la vue de relecture a besoin.

```bash
git clone https://github.com/GregoryBabonaux/airtefact && cd airtefact
cp .env.docker.example .env.docker   # renseignez ARTIFACTS_API_KEY et le mot de passe admin
docker compose -f docker-compose.local.yml up -d --build
```

Ouvrez <http://app.dev.localhost:3000> et connectez-vous avec le compte admin défini dans
`.env.docker`.

### Publier un premier artefact

```bash
curl -s -X POST http://localhost:3000/api/artifacts \
  -H "Authorization: Bearer $ARTIFACTS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"content": "<h1>bonjour</h1>", "title": "Bonjour", "project": "Démo", "tags": ["test"]}'
```

## Déploiement

AIrtefact tient dans un conteneur (`Dockerfile`, port 3000) avec un volume sur `/data`. Il lui faut
deux noms d'hôte qui pointent vers lui, sous-domaines d'un même domaine :

| Hôte | Exemple | Rôle |
|---|---|---|
| Tableau de bord | `airtefact.example.com` | `DASHBOARD_URL` : le tableau de bord, l'API et `/mcp` |
| Artefacts | `airtefact-art.example.com` | `BASE_URL` : les pages publiées et leurs données |

| Variable | Obligatoire | Rôle |
|---|---|---|
| `ARTIFACTS_API_KEY` | oui | Clé d'administration initiale (`openssl rand -hex 32`) |
| `ARTIFACTS_ADMIN_USERNAME`, `ARTIFACTS_ADMIN_PASSWORD` | conseillé | Créent le compte admin au premier démarrage |
| `BASE_URL` | oui | Origine publique de l'hôte des artefacts |
| `DASHBOARD_URL` | oui, avec deux hôtes | Origine publique de l'hôte du tableau de bord |
| `TRUST_PROXY` | derrière un proxy | `xff` derrière Nginx Proxy Manager ou Traefik, `cloudflare` derrière un tunnel Cloudflare |
| `DATA_DIR` | non | Dossier des données, `/data` par défaut |
| `ARTIFACT_DB_PATH` | non | Fichier SQLite du stockage de données, `$DATA_DIR/artifact-data.sqlite` par défaut |

**Sur Coolify :** créez une application depuis ce dépôt avec le build pack Dockerfile, exposez le
port 3000, ajoutez un volume persistant sur `/data` et renseignez les variables ci-dessus. Donnez-lui
les deux domaines dans Coolify, ou publiez un port et faites pointer les deux noms vers lui depuis
votre reverse proxy (Nginx Proxy Manager, Traefik, Caddy). Laissez le healthcheck de Coolify
désactivé : l'image déclare le sien. Détails dans [docs/deploy.md](docs/deploy.md).

<p align="center">
  <img src="docs/images/airtefact-home.jpg" alt="La page d'accueil : une zone de dépôt, des boutons pour coller un nouvel artefact ou gérer les clés d'API, l'adresse MCP et les artefacts récents" width="900"><br>
  <sub>La page d'accueil, affichée quand aucun artefact n'est ouvert.</sub>
</p>

## Brancher vos agents

Créez une clé d'API dans le tableau de bord (icône de clé), avec la portée `publish`.

**Claude Code**, pour tous vos projets :

```bash
claude mcp add --transport http airtefact https://airtefact.example.com/mcp \
  --header "Authorization: Bearer <votre clé>" --scope user
```

**Applications Claude** (claude.ai, bureau, mobile) : ajoutez un connecteur personnalisé avec l'URL
`https://airtefact.example.com/mcp`, réglez l'authentification sur **Pas de connexion**, et ajoutez
l'en-tête de requête `Authorization` avec la valeur `Bearer <votre clé>`. Les connecteurs ajoutés
ainsi apparaissent aussi dans Claude Code.

**Autres clients :** voir [docs/mcp.md](docs/mcp.md).

### Outils MCP

| Outil | Rôle |
|---|---|
| `publish_artifact`, `update_artifact` | Publier une page, ou remplacer son contenu |
| `list_artifacts`, `get_artifact_source` | Trouver des artefacts (par tag ou dossier) et lire leur source |
| `set_artifact_tags`, `set_artifact_project` | Ranger un artefact dans un dossier, le taguer |
| `set_artifact_visibility`, `set_artifact_expiry`, `set_artifact_frame` | Accès, expiration et cadre de visualisation |
| `rename_artifact`, `disable_artifact`, `enable_artifact`, `delete_artifact` | Cycle de vie |
| `list_comments`, `reply_comment`, `resolve_comment` | Lire et clore les commentaires de relecture |
| `get_artifact_data` | Lire le stockage de données d'un artefact |

## Stockage de données

La page d'un artefact privé ou protégé par mot de passe peut garder des documents JSON sur le
serveur. Toute personne qui peut ouvrir l'artefact peut lire et écrire ses données ; les artefacts
publics n'en ont pas. Depuis la page :

```js
const db = location.pathname.split('/').slice(0, 3).join('/') + '/_db';

// ajouter un document
await fetch(db + '/tasks', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ data: { label: 'Acheter du pain', done: false } }),
});

// lister ceux qui restent à faire
const { docs } = await (await fetch(db + '/tasks?where=' + encodeURIComponent('{"done":false}'))).json();

// en cocher un
await fetch(db + '/tasks/' + docs[0].id, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ data: { done: true } }),
});
```

Limites : 64 ko par document, 5 Mo et 10 000 documents par artefact. Gardez un document par élément
pour que deux appareils ne s'écrasent jamais. Référence complète dans [docs/api.md](docs/api.md).

## Documentation

La documentation détaillée est en anglais.

| Je veux... | À lire |
|---|---|
| Déployer (Docker, Coolify, reverse proxy, variables) | [docs/deploy.md](docs/deploy.md) |
| Mettre en place les commentaires et les deux hôtes | [docs/deploy.md#review-comments](docs/deploy.md#review-comments) |
| Utiliser l'API REST (artefacts, commentaires, données, ZIP) | [docs/api.md](docs/api.md) |
| Brancher Claude Code, Codex ou un autre agent | [docs/mcp.md](docs/mcp.md) |
| Configurer la connexion et les clés d'API | [docs/auth.md](docs/auth.md) |
| Publier depuis le terminal | [docs/cli.md](docs/cli.md) |
| Comprendre le rendu JSX/TSX et la validation des zip | [docs/formats.md](docs/formats.md) |
| Intégrer un artefact dans une autre page | [docs/embedding.md](docs/embedding.md) |
| Stocker les artefacts dans S3, git, Postgres ou SQLite | [docs/deploy.md#storage-backends](docs/deploy.md#storage-backends) |

## Développement

Pas d'étape de build. Node 22 ou plus.

```bash
npm install
npm run dev          # lit .env
node --test test/*.test.js
```

La suite de bout en bout se lance avec `bash .github/workflows/smoke.sh <url> <clé>`.

## Sécurité

Le HTML publié s'exécute dans le navigateur ; le modèle est conçu pour le contenir :

- **Deux hôtes.** Les artefacts sont servis depuis un hôte qui ne voit jamais le cookie de session
  du tableau de bord. Le tableau de bord refuse d'afficher un artefact servi depuis sa propre
  origine.
- **Un même site.** Les deux hôtes doivent être des sous-domaines d'un même domaine, pour que les
  cookies qui ouvrent les artefacts privés et activent les pastilles fonctionnent dans le cadre du
  tableau de bord.
- **Clés à portée limitée.** Chaque écriture demande une clé d'API avec la bonne portée ; le tableau
  de bord a sa propre session HttpOnly avec un jeton CSRF.
- **Stockage de données.** Seules les personnes qui peuvent ouvrir un artefact accèdent à ses
  données. Les écritures doivent être en JSON et venir de la même origine.
- **Origine partagée.** Tous les artefacts partagent une origine : un script dans un artefact
  pourrait lire un autre artefact que vous avez ouvert. Sans conséquence tant que vous êtes seul à
  publier.

Modèle de menace complet (en anglais) dans [SECURITY.md](SECURITY.md).

## Crédits et licence

AIrtefact est un fork de [anvilnine/artifacts](https://github.com/anvilnine/artifacts) d'Anvil
Nine, publié sous [licence MIT](LICENSE) (© 2026 Zonily Jame). Les modifications de ce fork sont
publiées sous la même licence.

Dépendances d'exécution, toutes sous licence MIT : [express](https://github.com/expressjs/express),
[marked](https://github.com/markedjs/marked), [bpmn-moddle](https://github.com/bpmn-io/bpmn-moddle),
[nanoid](https://github.com/ai/nanoid), [adm-zip](https://github.com/cthackers/adm-zip),
[zod](https://github.com/colinhacks/zod) et
[@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk). Icônes
[Tabler Icons](https://tabler.io/icons). Les parties SQLite utilisent `node:sqlite`, intégré à Node.

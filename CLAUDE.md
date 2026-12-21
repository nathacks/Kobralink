# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Kobralink = bridge Moonraker pour Anycubic Kobra X (TypeScript).
La Kobra X n'expose que ce que son MQTT propose : pas de M220/M221 réels,
`print_speed_mode` 1–4 seulement. Position réelle via `axis/query` → `axis/report` `data.{x,y,z}` (mm) : le bridge
l'interroge chaque seconde pendant l'impression (`POSITION_POLL_MS`) → `LiveState.position` (null hors impression, Z estimé
depuis les couches à défaut) ; l'aperçu 3D en suivi anime la buse le long du gcode entre deux mesures et ne dessine la pièce que jusqu'au point sous la buse
(`track` dans `lib/nozzle-path.ts` : abscisse curviligne le long du parcours, candidat le plus probable selon XY + position attendue
(vitesse médiane), Z corrigé d'un décalage appris, z-hop ignoré, première accroche / saut de couche / retour arrière / saut improbable confirmés par une
2e mesure, resynchro sur `currLayer` après 5 ratés).
Modèles : Kobra X et Kobra 4 testés ; Kobra 3/3 V2/3 Max/S1/S1 Max acceptés mais non testés (même protocole). Pas de `if modeId`
dispersés : caractéristiques dans `printer-specs.ts`, volume = `buildVolumeFor(modeId, profile.buildVolumeMm)` (profil > fiche).
`apps/api/dev/probe-printer.ts` = capture en lecture seule pour un nouveau modèle (aussi dans l'image Docker) ;
`FAKE_PRINTER_MODE_ID` fait passer le fake printer pour un autre modèle.

## Layout (Turborepo + Bun workspaces)

- `apps/api` — NestJS 11 (CJS, `module: NodeNext`), Prisma 7 + `@prisma/adapter-libsql` (fonctionne
  sous Bun ET Node — Electron lance `dist/main.js` sous Node, dev/Docker tournent `bun src/main.ts`),
  Better Auth via `@thallesp/nestjs-better-auth`. Ne pas utiliser d'API `Bun.*` dans l'API. Client Prisma généré dans `src/generated/prisma`
  (gitignoré, `prisma generate` avant tsc). Migrations appliquées au boot par `src/prisma/migrator.ts`.
  `bun run --filter @kobralink/api bundle` produit `apps/api/bundle` (esbuild → `dist/server/main.js`, `@libsql/client`/`express`/`qs` externes installés dans `bundle/node_modules`, certs + migrations copiés) pour Electron.
- `apps/web` — Vite + React 19, TanStack Router **file-based** (`src/routes`, `routeTree.gen.ts`
  gitignoré), TanStack Query, TanStack Store (`src/stores`), Tailwind v4, shadcn (`src/components/ui`, exclu de biome). Thème
  dark par défaut, sélecteur système/clair/sombre (`src/stores/theme.ts`).
  Primary = emerald shadcn, radius 1.5rem, police Outfit.
  Design : sidebar à gauche repliable en rail d'icônes (barre en bas sur mobile), cartes très arrondies, carte d'impression en accent quand ça imprime.
  `bun run --filter @kobralink/web generate` = `tsr generate` + compilation Paraglide (`src/paraglide`, gitignoré) ; lancé par `check-types`.
- `apps/desktop` — electron-vite. En dev lance `apps/api/dist/main.js` ; packagé (`dist:mac`) embarque
  `apps/api/bundle` → `Resources/api` et `apps/web/dist` → `Resources/web` via `extraResources`. Mode local uniquement (pas de bridge distant).
  Version `electron` pinnée (électron-builder l'exige). `KOBRALINK_SHOT=/x.png [KOBRALINK_SHOT_LOGIN="mail|mdp|/path"] [KOBRALINK_URL=http://…]`
  capture la fenêtre puis quitte (smoke test) ; `KOBRALINK_URL` force l'URL du bridge sans spawn.
- `packages/shared` — schémas Zod + types partagés API ↔ web (`control.ts`, `state.ts`, `macros.ts`, `sse.ts`…). Tout body
  d'endpoint `/api/v1` a son schéma ici, validé côté API par `ZodPipe`, typé côté web dans `src/lib/api.ts`.
- `packages/kobra-protocol` — client MQTT Kobra X (`mqtt-client.ts`), types des payloads, parsing GCode, upload.
- `packages/i18n` — projet inlang/Paraglide, `messages/{fr,en,de,es,it,zh-cn,pt-br}.json` (base `fr`). Liste des locales dupliquée dans
  `APP_LOCALES` (`packages/shared/src/settings.ts`) ; ajouter une langue = skill `/add-locale`. Le package compile ses
  propres runtime + messages pour l'API ; le web recompile les mêmes messages dans `apps/web/src/paraglide`.
- Les trois packages : tsdown, sortie ESM + CJS. `build` des packages requis avant `dev`/`check-types`/`test` des apps (turbo `^build`).
- `infra/` — `Dockerfile` (+ `Dockerfile.dockerignore`), `docker-compose.yml`, `docker-compose.prod.yml`, `.env.example`. Pas de Dockerfile à la racine.
- `website/` — doc publique Fumadocs (Next.js export statique, 7 langues), hors workspace Bun (son propre `bun.lock`), publiée sur
  GitHub Pages par `.github/workflows/docs.yml` sur tag `docs-v*` (ou lancement manuel). Pages dans `website/content/docs` : `page.mdx` (anglais) + `page.<lang>.mdx` pour les 6 autres
  langues de l'app (URL `/<lang>/docs/…`, liens écrits `/<lang>/docs/…`, ancres ciblées fixées par `## Titre [#id]`). À mettre à jour dans les 7 langues avec
  toute fonctionnalité visible.
- `.github/workflows/release.yml` — sur tag `v*` : image Docker Hub multi-arch (`DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN`)
  + release GitHub avec les builds Electron mac/win/linux (`bun run --filter @kobralink/desktop dist -- --mac|--win|--linux`).
  macOS = arm64 + x64 dans un seul job (`KOBRALINK_BUNDLE_ARCHS=arm64,x64` fait installer les natifs libsql/ffmpeg des deux archs dans `apps/api/bundle`).

## Points d'architecture

- Un `PrinterBridge` (`apps/api/src/bridge/printer-bridge.ts`) par imprimante : session MQTT,
  état live (`LiveState` de `@kobralink/shared`), poll loop, commandes. `BridgeRegistry` les instancie depuis la table `printer`.
- `printer.protocol` = `kobra` (MQTT Anycubic) | `moonraker` (Klipper/DIY). Couche d'adaptation : `bridge/moonraker-client.ts`
  (`MoonrakerClient`) a la même surface que `KobraMqttClient` et renvoie des payloads au format Kobra, donc `PrinterBridge`
  ne change pas ; `createClient()` choisit le pilote. Pour Moonraker : `mqttPort` = port Moonraker, `password` = clé API,
  `modeId` = `moonraker`, volume lu dans `toolhead.axis_*`. L'ajout tente Anycubic puis Moonraker (`PrintersService.detect`).
  Matériel DIY via macros Klipper aux noms fixes (relues à chaque reconnexion, 503 Klippy = hors ligne) : `KOBRALINK_LIGHT`
  (`ON`/`BRIGHTNESS`, variables `on`/`brightness`) et `KOBRALINK_PRINT_OPTIONS` (variables `auto_leveling`…, posées avant
  `print/start`) → `features.light_support` / `*_support` (`hasLight`, `supportsPrintOption`). Bobine externe seule
  (`multi_color_box: []`), consommation = `print_stats.filament_used` → `supplies_usage`.
- Chaque imprimante a **sa propre application Nest** Moonraker sur `httpPort`
  (`moonraker.host.ts` → `MoonrakerAppModule.forPrinter`). Pas d'auth dessus, volontairement.
  `moonraker.service.ts` traduit `LiveState` en objets Klipper (`gcode_move.speed_factor` = mapping 1→0.5/2→1.0/3→1.3/4→1.5,
  `motion_report.live_velocity` toujours 0). `execGcodeScript` n'interprète qu'un petit sous-ensemble
  (PAUSE/RESUME/CANCEL, M104/M140, SET_HEATER_TEMPERATURE, nom de macro Kobralink) ; tout le reste renvoie `ok` sans effet.
- L'API principale (:7100) : `/api/auth/*` (Better Auth), `/api/v1/*` (protégé), sert `apps/web/dist`.
  Un module Nest par domaine (`printers`, `core` = contrôle, `filament`/`spools`/`spoolman`, `queue`, `macros`, `timelapse`,
  `detection`, `notifications`, `ha` = discovery MQTT Home Assistant, `home-assistant` = API HA (énergie, prise), `maintenance`,
  `automations`, `schedule`, `stats`, `metrics` (Prometheus, clé API usage `metrics` en Bearer), `system`, `users`, `settings`).
- Live state UI : SSE `/api/v1/printers/:id/events` → `usePrinterEvents` écrit dans le cache Query ;
  `patchLiveState` fait l'optimistic update local avant confirmation MQTT.
- Quantité (plusieurs exemplaires) : post-traitement du GCode, pas de slicer. `kobra-protocol/src/gcode-copies.ts` :
  `analyzeCopies` (stocké dans `gcode_file.copyInfo` : blocage, emprise des objets, obstacles = tour/jupe, part du temps)
  et `duplicateGcode` (copie chaque bloc `EXCLUDE_OBJECT_START/END` + brim décalé en XY, couche par couche, aller-retour levé,
  noms `<objet>_<n>`, en-tête temps/filament réécrit). Placement `copyOffsets` (grille autour de l'original) et estimations
  `withCopies` dans `shared/src/files.ts`. `printStoredFile` génère `… (xN).gcode` si `quantity > 1` (dialogue, file, programmation, MCP).
- Macros = liste d'actions JSON (`macroActionSchema` dans `packages/shared/src/macros.ts`), pas du GCode ;
  exécutées par `macro.service.ts` via les méthodes du `PrinterBridge`.
- Caméra : `bridge/camera.ts` (`CameraCache`) = un seul ffmpeg par imprimante (FLV → MJPEG résolution et fréquence natives),
  fanout vers `/api/v1/printers/:id/camera/{stream,snapshot}` (dashboard) et `/api/camera/{stream,snapshot}`
  (Moonraker, annoncé par `server/webcams/list`). Binaire via `KOBRALINK_FFMPEG`, sinon `@ffmpeg-installer/ffmpeg`
  (externe dans le bundle Electron), sinon `ffmpeg` du PATH. Arrêt auto après 60 s sans consommateur, sauf
  `settings.cameraAlwaysOn` (activé par défaut, par imprimante).
- Détection d'échec IA : `apps/api/src/detection/` (modèle ONNX Obico YOLOv2 ~200 Mo téléchargé à la demande dans
  `dataDir/models/failure-detection.onnx`, inférence `onnxruntime-node` CPU, décodage `jpeg-js`, algorithme EWM d'Obico
  dans `prediction.ts`). Opt-in global (`settings.failureDetection`) + switch par imprimante ; une image toutes les
  `intervalSec` pendant l'impression, événement `alert_print_failure`, action `notify|pause|cancel`.
  `onnxruntime-node` est externe dans le bundle Electron (binaires des autres plateformes supprimés).
- Serveur MCP : `apps/api/src/mcp/` sur `POST /api/mcp` (SDK `@modelcontextprotocol/server` v2), réglage
  `mcpEnabled` (off par défaut, admin). Deux auth : clé API avec l'usage `mcp_read`/`mcp_control` (toujours toutes
  les imprimantes) et OAuth 2.1 (`@better-auth/mcp` + `jwt`, seulement si `BETTER_AUTH_URL` est en HTTPS ou localhost ;
  DCR ouvert, consentement sur `/oauth/consent`, tables `oauth_*`). `mcp-read.tools.ts` (20) et `mcp-control.tools.ts` (36) ;
  les verrous « imprimante occupée » et `bedIsClear` sont imposés ici car l'API REST ne les a pas. Les réponses passent par
  `toToolJson` (retire caméra, IP, identifiants, miniatures). Autorisations par outil : `settings.mcpTools`
  (`allow|ask|deny`, défaut `ask` si `destructive`), appliquées dans `McpService.call` ; `ask` = question oui/non dans le chat par
  elicitation (`inputRequired`, `requestState` signé lié à l'appel, texte dans `mcp-question.service.ts`), refus si le client ne sait
  pas demander ; rien à valider dans le dashboard. Protocole 2026 sans session, clients 2025 = une session en mémoire par
  `initialize` (max 50, liée à la clé). Tout nouvel outil = l'ajouter à
  `MCP_TOOL_NAMES` (shared), une clé `mcp_tool_<nom>` dans les 7 langues et les compteurs de `mcp-http.test.ts`.
- Prise connectée : `settings.plugType` (`home_assistant|shelly|tasmota|tapo|url`), `PowerService` choisit le pilote
  (`home-assistant/plugs.ts` = Shelly Gen2 RPC + Tasmota, `home-assistant/tapo.ts` = protocole local KLAP v2) pour
  on/off/état et `readKwh` (lu par `EnergyService` en début/fin d'impression). `plugPassword` masqué (`SECRET_MASK`) dans le DTO,
  conservé si le masque revient au PATCH ; `POST /printers/:id/power/test` teste les valeurs non enregistrées.
- Découpage serveur : `apps/api/src/slicer/`, OrcaSlicer CLI trouvé par `resolveOrca()` (`KOBRALINK_ORCASLICER` > install standard > `PATH`),
  jamais embarqué. Les profils système `.opc` d'Orca 2.5 ne se chargent pas en CLI : un profil = `Metadata/project_settings.config`
  d'un 3MF exporté (table `slice_profile`). STL/OBJ/STEP → `--export-3mf` (datadir vide) → config injectée → `--slice 0`.
  Orca recharge le preset système d'origine et n'applique que les clés de `different_settings_to_system[0]` : toute surcharge y
  est ajoutée (`applyOverrides`). `post_process` toujours vidé. File en mémoire, un job à la fois, web en polling.
  Installation à la demande (admin, Linux x64/arm64 seulement) : `orca-install.ts` télécharge la dernière AppImage Linux des
  releases GitHub d'OrcaSlicer, vérifie le `digest` SHA-256 de l'asset, `--appimage-extract` → `dataDir/orcaslicer/app/AppRun`
  (cherché juste après `KOBRALINK_ORCASLICER`) ; désinstaller = supprimer le dossier. L'image Docker embarque les libs système
  (GTK3, WebKitGTK 4.1, GL, ffmpeg…) nécessaires à l'AppImage, pas Orca lui-même.
  Page **Découpe** (`/slicer`, `components/slicer/`) : plateau three.js dans le navigateur (STL/OBJ/3MF via les loaders three,
  état dans `stores/slicer-plate.ts`), chaque objet envoyé en STL binaire déjà tourné/mis à l'échelle et centré + sa position XY ;
  `POST /slicer/plate` → `createPlateJob` : `--export-3mf` de tous les `part_N.stl`, puis `placeItems` écrit la position de chaque
  `<item>` **par nom de pièce** (Orca réordonne les objets) et renomme les objets ; tranchage sans `--arrange`. Réglages exposés =
  `SLICE_SETTINGS` (shared, valeurs Orca validées), appliqués par `applyOverrides(config, {}, settings)`.
- Web push : `notifications/push.service.ts` (lib `web-push`, clés VAPID générées dans `dataDir/.vapid.json`, table
  `push_subscription` par utilisateur), envoyé comme les autres canaux par `NotificationService`. Front : `public/sw.js` +
  `manifest.webmanifest`, `src/lib/push.ts` ; HTTPS ou localhost obligatoire, désactivé dans Electron.
- Clés API : une seule config Better Auth (préfixe `kl_`), page Réglages → Clés API. `metadata` = `{ printerId | null, uses }`
  (`apiKeyMetadataSchema`, `packages/shared/src/api-keys.ts`), validée dans le hook `before` de `auth.ts`. Toute vérification
  passe par `ApiKeyService.verify(key, usagesAcceptés)` (`apps/api/src/auth/api-key.service.ts`) : Moonraker = `moonraker`,
  `/api/v1/metrics` = `metrics`, MCP = `mcp_*`. Nouvelle fonctionnalité à clé = un usage de plus dans `API_KEY_USES` + un interrupteur
  dans `api-keys-card.tsx`.
- i18n : UI en fr, en, de, es, it, zh-cn, pt-br. Toute chaîne visible passe par `m.xxx()` (Paraglide) — web : `import { m } from '@/lib/i18n'`
  (locale persistée en localStorage, dayjs synchronisé) ; API : `import { m } from '../i18n/locale'` (locale par requête via
  `AsyncLocalStorage`, lue dans `Accept-Language`, fallback `en`). Ajouter une clé = l'ajouter dans **tous** les `messages/*.json`.
- Aucun commentaire dans le code (demande explicite).

## Commandes

`bun run dev` · `bun run dev:web` (api + web seulement) · `bun run dev:desktop` · `bun run build` · `bun run check-types`
· `bun run test` · `bun run lint` (biome check) · `bun run format` · `bun run db:migrate` (prisma migrate dev)
· `bun run db:generate` · `bun run db:studio` · `bun run version:set <x.y.z|major|minor|patch>` (bump tous les package.json).

Tests = `bun test`, fichiers dans `apps/api/test/*.test.ts` et `packages/*/test/*.test.ts` ; web = Vitest + Testing Library (`apps/web/src/**/*.test.{ts,tsx}`).
Un seul fichier : `cd apps/api && bun test test/detection.test.ts` (ou `bun test -t "nom du test"`).
Hook husky pre-commit : `biome check --write` sur les fichiers stagés (biome : 4 espaces, largeur 120).

Pas de pnpm/npm : lockfile = `bun.lock`, scripts de workspace via `bun run --filter <pkg> <script>`. Tous les scripts package.json invoquent `bun`/`bunx` explicitement (Vite tourne sous `bunx --bun vite`).

## Règles

- Ne jamais committer sans demande explicite.
- Toute nouvelle fonctionnalité ou tout changement de comportement visible (UI, réglage, endpoint, variable d'env, Moonraker, MCP…)
  = mettre à jour la doc `website/content/docs` dans le même changement, dans les 7 langues (`page.mdx` + `page.<lang>.mdx`).
- Les certificats `apps/api/certs/*` (cert client Anycubic Slicer) sont du matériel tiers :
  ne pas les modifier. Ils sont embarqués tels quels dans le repo, l'image Docker et le bundle Electron pour que
  l'utilisateur n'ait rien à fournir ; pas de génération possible (le broker MQTT de l'imprimante vérifie ce cert précis).

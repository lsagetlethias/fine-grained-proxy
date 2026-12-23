# Le builder ne produit que du JavaScript independant de l'architecture (bundle et assets) :
# il tourne sur la plateforme du runner, et seul le stage final est construit par cible.
# Sans quoi tailwind et esbuild tourneraient sous emulation QEMU pour arm64.
FROM --platform=$BUILDPLATFORM node:26-alpine AS builder

WORKDIR /app

# node:26-alpine ne livre plus corepack, retire des distributions Node. L'installer par
# npm plutot que d'epingler pnpm ici garde le champ packageManager de package.json comme
# seule source de la version.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install -g corepack@latest && corepack enable

# Le contexte est copie entree par entree, jamais en bloc : ce qui n'est pas nomme ici
# n'entre pas dans l'image. Une entree ajoutee a la racine se declare aussi au filtre
# paths de .github/workflows/docker-build.yml, sinon le build de PR ne se declenche pas
# quand elle change et la casse n'apparait qu'a la publication de la version suivante.

# pnpm-workspace.yaml porte les verdicts d'execution des scripts d'installation. Sans lui
# ici, pnpm (depuis la 11) n'a aucun verdict pour le postinstall d'esbuild et echoue sur
# ERR_PNPM_IGNORED_BUILDS, donc l'image ne se construit plus.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json ./
COPY scripts/ scripts/
COPY docs/ docs/
COPY src/ src/

# scripts/version.ts retombe sur "dev" sans .git ni reseau. Passer --build-arg
# FGP_COMMIT_SHA=$(git rev-parse --short HEAD) pour un hash exact et reproductible.
ARG FGP_COMMIT_SHA=""
RUN node --run build \
  && if [ -n "$FGP_COMMIT_SHA" ]; then printf '%s' "$FGP_COMMIT_SHA" > static/version.txt; fi

FROM node:26-alpine

WORKDIR /app

COPY --from=builder /app/dist/ dist/
COPY --from=builder /app/static/ static/

USER node

EXPOSE 8000

CMD ["node", "--permission", "--allow-net", "--allow-fs-read=./static", "dist/main.js"]

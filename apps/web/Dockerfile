# syntax=docker/dockerfile:1
# Build context: the repository root (npm workspaces share one lockfile).

# ---------- build: compile the static bundle ----------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/grading/package.json packages/grading/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace packages/grading --workspace apps/web --include-workspace-root=false --ignore-scripts

COPY packages/grading ./packages/grading
RUN npm run build --workspace packages/grading
COPY apps/web ./apps/web
RUN npm run build --workspace apps/web

# ---------- runtime: unprivileged nginx serving the bundle and proxying /api ----------
FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1

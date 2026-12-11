# syntax=docker/dockerfile:1
# Build context: the repository root (npm workspaces share one lockfile).

# ---------- build: install, build the grading package, generate Prisma, compile TypeScript ----------
FROM node:24-alpine AS build
ENV SCARF_ANALYTICS=false
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/grading/package.json packages/grading/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace packages/grading --workspace apps/api --include-workspace-root=false

COPY packages/grading ./packages/grading
RUN npm run build --workspace packages/grading

COPY apps/api ./apps/api
WORKDIR /app/apps/api
RUN npx prisma generate && npm run build

# ---------- runtime: production dependencies + compiled output, non-root ----------
FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    SCARF_ANALYTICS=false
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/grading/package.json packages/grading/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace packages/grading --workspace apps/api --include-workspace-root=false --omit=dev --ignore-scripts \
    && npm cache clean --force

COPY --from=build /app/packages/grading/dist ./packages/grading/dist
COPY --from=build /app/apps/api/dist ./apps/api/dist
WORKDIR /app/apps/api

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=15s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]

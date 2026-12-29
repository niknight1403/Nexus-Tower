# NexusTower OS · Produktions-Image (Einzelnutzer- oder Mandantenbetrieb)
FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run check && npm run build

FROM node:24-alpine AS runtime
RUN apk add --no-cache git python3
WORKDIR /app
ENV NODE_ENV=production \
    NEXUS_HOST=0.0.0.0 \
    PORT=4330 \
    DATA_DIR=/app/tower-data

COPY --from=builder --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/apps ./apps
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/db ./db
RUN mkdir -p /app/tower-data && chown node:node /app/tower-data

USER node
EXPOSE 4330
VOLUME ["/app/tower-data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4330)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/src/server.ts"]

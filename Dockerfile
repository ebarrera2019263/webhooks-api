# ─────────────────────────────────────────────────────────────
# Stage 1: build
# ─────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder

WORKDIR /app

# Prisma needs OpenSSL on Alpine to generate/run its query & schema engines.
RUN apk add --no-cache openssl libc6-compat

# Install dependencies (cached layer)
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci

# Build the app
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npx prisma generate && npm run build

# ─────────────────────────────────────────────────────────────
# Stage 2: production runtime
# ─────────────────────────────────────────────────────────────
FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production

# OpenSSL is required at runtime too (prisma migrate deploy in the entrypoint).
RUN apk add --no-cache openssl libc6-compat

# Only production deps
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npx prisma generate && npm cache clean --force

# Compiled output
COPY --from=builder /app/dist ./dist

# Entrypoint applies migrations then boots the API
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]

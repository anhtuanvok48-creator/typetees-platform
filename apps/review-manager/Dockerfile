FROM node:22-alpine
RUN apk add --no-cache openssl
EXPOSE 3000
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN npx prisma generate && npx react-router build && npx esbuild app/worker.main.ts --bundle --platform=node --format=esm --packages=external --outfile=build/worker/index.js
# Web: default command. Worker: same image with `npm run worker` (WORKER_ENABLED=false on web then).
CMD ["npm", "run", "docker-start"]

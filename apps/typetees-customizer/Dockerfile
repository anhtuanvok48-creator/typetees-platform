FROM node:22-alpine
RUN apk add --no-cache openssl

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json* ./

RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# The storefront bundle (extensions/customizer-block/assets/customizer.js) is
# committed and shipped with `shopify app deploy`, so the image only needs the
# server and the background worker.
RUN npx prisma generate && npx react-router build && npm run build:worker

# Web: the default command. Worker: run the same image with `npm run worker`
# and set WORKER_ENABLED=false on the web service.
CMD ["npm", "run", "docker-start"]

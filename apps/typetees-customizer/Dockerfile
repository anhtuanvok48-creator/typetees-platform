FROM node:22-alpine
RUN apk add --no-cache openssl

EXPOSE 3000

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json* ./

RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# The storefront bundle (extensions/customizer-block/assets/customizer.js) is
# committed and shipped with `shopify app deploy`, so the server image only
# needs the React Router build.
RUN npx react-router build

CMD ["npm", "run", "docker-start"]

# glibc base: @livekit/rtc-node ships native gnu bindings.
FROM node:24-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force

COPY dice.mjs llm.mjs ./

USER node
CMD ["node", "dice.mjs"]

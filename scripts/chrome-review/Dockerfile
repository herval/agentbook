# The demo agentbook the Chrome Web Store's reviewers connect to (scripts/chrome-review-hub.ts), for Fly.io.
# Built from the repo's root: docs/chrome-web-store.md, section 2.
FROM node:26-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
# Stops the build when the demo doesn't work here, and leaves the page built for its first start.
RUN node scripts/chrome-review-hub.ts --self-test
CMD ["node", "scripts/chrome-review-hub.ts"]

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git gosu ca-certificates ripgrep bubblewrap \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g @openai/codex@latest && codex --version
WORKDIR /app
COPY package.json *.mjs ui.js ui.css index.html ./
COPY vendor ./vendor
COPY diagram.html diagram.js mac-builds.html mac-builds.js ./
COPY checks ./checks
RUN node --test checks/*.test.mjs
COPY start.sh /app/start.sh
ENV CODEX_HOME=/data/codex HOME=/home/node PORT=8080
EXPOSE 8080
ENTRYPOINT ["sh", "/app/start.sh"]

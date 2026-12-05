FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PATH="/opt/venv/bin:${PATH}" \
    PORT=10000

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 \
      python3-pip \
      python3-venv \
      ffmpeg \
      git \
      ca-certificates \
      curl \
      libcairo2 \
      libpango-1.0-0 \
      libpangocairo-1.0-0 \
      libjpeg62-turbo \
      libgif7 \
      librsvg2-2 \
      libpixman-1-0 \
    && rm -rf /var/lib/apt/lists/*

# Install latest yt-dlp[default] and bgutil-ytdlp-pot-provider plugin in isolated venv
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -U pip "yt-dlp[default]" bgutil-ytdlp-pot-provider

# Build Brainicism/bgutil-ytdlp-pot-provider HTTP server (Node.js)
RUN git clone --depth 1 --branch 2.0.2 https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git /opt/bgutil \
    && cd /opt/bgutil/server \
    && npm ci --include=dev --no-audit --no-fund \
    && ./node_modules/.bin/tsc \
    && npm prune --omit=dev

ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY index.js start.sh ./
RUN chmod +x /app/start.sh

EXPOSE 10000
CMD ["/app/start.sh"]

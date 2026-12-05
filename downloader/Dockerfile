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

# Install userspace Cloudflare WARP tools (wgcf + wireproxy, zero root/NET_ADMIN needed)
RUN curl -fsSL -o /usr/local/bin/wgcf "https://github.com/ViRb3/wgcf/releases/download/v2.3.1/wgcf_2.3.1_linux_amd64" \
    && chmod +x /usr/local/bin/wgcf \
    && curl -fsSL "https://github.com/windtf/wireproxy/releases/download/v1.1.3/wireproxy_linux_amd64.tar.gz" \
       | tar -xz -C /usr/local/bin wireproxy \
    && chmod +x /usr/local/bin/wireproxy \
    && wgcf --help >/dev/null && wireproxy --version

ENV NODE_ENV=production \
    YT_DLP_POT_PROVIDER_URL="http://127.0.0.1:4416"
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY index.js start.sh ./
RUN chmod +x /app/start.sh

EXPOSE 10000
CMD ["/app/start.sh"]

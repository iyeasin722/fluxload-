FROM node:22-slim

# Install system dependencies including ffmpeg, python3, and curl
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    python3 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./

RUN npm install

COPY . .

RUN npm run build

# Pre-bundle yt-dlp so published Cloud Run instances can download immediately on cold start
RUN mkdir -p /app/tmp/fluxload \
    && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /app/tmp/yt-dlp \
    && chmod +x /app/tmp/yt-dlp

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "run", "start"]

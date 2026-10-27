# =========================================================================
# Stage 1: Build Frontend Assets
# =========================================================================
FROM node:22-bookworm-slim AS builder

WORKDIR /build

COPY package.json ./
RUN npm install

COPY . .
RUN npm run build

# =========================================================================
# Stage 2: Production Runtime (Node.js + Python 3.11 + FFmpeg with libass)
# =========================================================================
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=7860 \
    PYTHONUNBUFFERED=1 \
    DEBIAN_FRONTEND=noninteractive \
    PATH="/opt/venv/bin:$PATH"

# Install system dependencies: FFmpeg with libass, fonts, Python
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libass-dev \
    fontconfig \
    fonts-liberation \
    fonts-dejavu-core \
    fonts-noto-cjk \
    python3 \
    python3-pip \
    python3-venv \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Set up virtualenv and install python backend requirements
WORKDIR /app
COPY backend_python/requirements.txt ./backend_python/
RUN python3 -m venv /opt/venv && \
    /opt/venv/bin/pip install --no-cache-dir --upgrade pip && \
    /opt/venv/bin/pip install --no-cache-dir -r backend_python/requirements.txt

# Install Node dependencies
COPY package.json ./
RUN npm install && npm install -g tsx

# Copy built frontend from builder stage
COPY --from=builder /build/dist ./dist

# Copy application source files
COPY server.ts ./
COPY vite.config.ts ./
COPY backend_python ./backend_python
COPY src ./src

# Create persistent storage directories & ensure full write permissions (compatible with Hugging Face Spaces & non-root containers)
RUN mkdir -p storage/uploads storage/clips storage/temp && chmod -R 777 /app storage

EXPOSE 7860 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:${PORT:-7860}/api/backend-health || exit 1

CMD ["tsx", "server.ts"]

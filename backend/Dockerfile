# Imagem do backend no Render (opcional para desenvolvimento local).
# A versão da imagem deve acompanhar a do pacote playwright em package-lock.json.
FROM mcr.microsoft.com/playwright:v1.65.1-noble

# tini: recolhe os processos que o Chromium deixa ao fechar (o Node, sozinho, não faz isso).
# Leitura dos books: pdftotext/pdftoppm (Poppler) e OCR em português
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini poppler-utils tesseract-ocr tesseract-ocr-por \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
# Menos memória reservada e não usada pelo alocador do Linux
ENV MALLOC_ARENA_MAX=2

# O postinstall gera o Prisma Client: precisa do schema e da configuração.
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
COPY src/db/connection.ts ./src/db/connection.ts
RUN npm ci --omit=dev

COPY . .
RUN npm run build

EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
# JavaScript já compilado (sem tsx/esbuild na memória). node direto, sem npm, para receber o SIGTERM e
# encerrar as automações com segurança (o exec troca o sh pelo node). O resto da memória é do Chromium: no plano de
# 512 MB, defina NODE_HEAP_MB=256.
CMD ["sh", "-c", "exec node --max-old-space-size=${NODE_HEAP_MB:-768} --max-semi-space-size=4 dist/server.js"]

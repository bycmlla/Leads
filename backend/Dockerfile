# Imagem do backend no Render (opcional para desenvolvimento local).
# A versão da imagem deve acompanhar a do pacote playwright em package-lock.json.
FROM mcr.microsoft.com/playwright:v1.65.1-noble

# Leitura dos books: pdftotext/pdftoppm (Poppler) e OCR em português
RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-por \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

# O postinstall gera o Prisma Client: precisa do schema e da configuração.
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
COPY src/db/connection.ts ./src/db/connection.ts
RUN npm ci --omit=dev

COPY . .
RUN npm run build

EXPOSE 3000
# node direto (sem npm) para receber o SIGTERM e encerrar as automações com segurança
CMD ["node", "--import", "tsx", "src/server.ts"]

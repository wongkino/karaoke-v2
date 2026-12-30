FROM node:26-alpine AS deps
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:26-alpine
LABEL org.opencontainers.image.source="https://github.com/wongkino/karaoke-v2"
WORKDIR /app
RUN apk add --no-cache ffmpeg yt-dlp
COPY --from=deps /app/node_modules ./node_modules
COPY . .
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "server.js"]

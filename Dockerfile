FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache python3 make g++ ffmpeg yt-dlp
COPY package*.json ./
RUN npm install --production
COPY . .
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "server.js"]

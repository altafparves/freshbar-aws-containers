FROM node:20-alpine
WORKDIR /app
COPY server.mjs ./server.mjs
ENV PORT=3001
ENV DATA_FILE=/data/stock.json
EXPOSE 3001
CMD ["node", "server.mjs"]


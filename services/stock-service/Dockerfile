FROM node:20-alpine
WORKDIR /app
RUN mkdir -p /data && chown -R node:node /data
COPY --chown=node:node server.mjs ./server.mjs
ENV PORT=3001
ENV DATA_FILE=/data/stock.json
EXPOSE 3001
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "server.mjs"]

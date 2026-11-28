FROM node:22-slim
LABEL io.modelcontextprotocol.server.name="io.github.anvilnine/artifacts"
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3000
# node:22-slim has no curl/wget, so the probe uses Node itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \n  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
VOLUME /data
CMD ["node", "server.js"]

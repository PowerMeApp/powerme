FROM node:24.18.1-alpine3.24
WORKDIR /app
COPY --chown=node:node simulator/price-simulator/server.mjs simulator/price-simulator/index.html simulator/price-simulator/app.js simulator/price-simulator/model.mjs simulator/price-simulator/styles.css simulator/price-simulator/ev-illustration.webp ./
ENV PRICE_SIMULATOR_HOST=0.0.0.0 PRICE_SIMULATOR_PORT=8110
USER node
EXPOSE 8110
HEALTHCHECK --interval=15s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:8110/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]

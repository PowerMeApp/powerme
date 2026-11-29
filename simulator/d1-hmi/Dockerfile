# Image trụ giả lập D1 + HMI (powerme-simulator) cho staging — T04/T84. Build từ GỐC repo:
#   docker build -f simulator/d1-hmi/Dockerfile -t powerme-simulator .
# Chỉ dùng cho demo (compose profile `sim`). HMI chưa có xác thực: xem docker-compose.yml.
#
# Mã simulator là Node thuần và chỉ import `ocpp-rpc`. Gói đó không nằm ở workspace riêng mà là
# dependency của @powerme/csms (simulator/ không có package.json), nên cài đúng phiên bản trong
# package-lock bằng `npm ci -w @powerme/csms --omit=dev` (kéo thêm vài MB dependency của csms).
ARG NODE_IMAGE=node:24.18.1-alpine3.24

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/csms/package.json apps/csms/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --ignore-scripts -w @powerme/csms && npm cache clean --force

# QA-14: hình 3D (React + react-three-fiber) và tem QR cần devDependencies ở gốc repo (vite, three,
# qrcode-generator). Build bundle ở stage riêng, runtime chỉ chép đúng các file server.mjs phục vụ:
# tru3d/dist/tru3d.js, three (package.json + 3 file build mà require.resolve/VENDOR cần) và
# qrcode-generator. Trước QA-14 image không có các file này → /tru3d, /vendor/* 404, trang chỉ có hình
# 2D và không có tem QR trên staging.
FROM ${NODE_IMAGE} AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/csms/package.json apps/csms/
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY simulator/d1-hmi ./simulator/d1-hmi
RUN npm run sim:tru3d:build && test -s simulator/d1-hmi/tru3d/dist/tru3d.js

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node simulator/d1-hmi ./simulator/d1-hmi
COPY --from=web --chown=node:node /app/simulator/d1-hmi/tru3d/dist ./simulator/d1-hmi/tru3d/dist
COPY --from=web --chown=node:node /app/node_modules/three/package.json ./node_modules/three/
COPY --from=web --chown=node:node /app/node_modules/three/build/three.cjs /app/node_modules/three/build/three.module.js /app/node_modules/three/build/three.core.js ./node_modules/three/build/
COPY --from=web --chown=node:node /app/node_modules/qrcode-generator ./node_modules/qrcode-generator
# QA-12: /data giữ trụ thêm từ trang tổng (SIM_STATIONS_FILE) — volume có tên nhận quyền node từ đây.
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
USER node
# Biến: CSMS_URL, CP_ID, CP_PASSWORD (Basic Auth), HMI_PORT, HMI_HOST — xem simulator/d1-hmi/README.md.
# HMI_HOST=0.0.0.0 để cổng publish của Docker tới được tiến trình; compose chỉ publish ra
# 127.0.0.1 của máy chủ (truy cập bằng SSH tunnel), KHÔNG ra internet.
ENV HMI_PORT=8100
EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.HMI_PORT||8100)+'/api/state').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "simulator/d1-hmi/server.mjs"]

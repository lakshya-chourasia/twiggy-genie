FROM python:3.12-slim AS catalogue
WORKDIR /seed
COPY seed.py .
RUN python seed.py

FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev --ignore-scripts && npm audit --audit-level=high && mkdir /state && chown node:node /state
COPY --from=catalogue /seed/data ./data
COPY *.js index.html ./
USER node
RUN npm test && npm run eval
ENV NODE_ENV=production DB_PATH=/state/twiggy.db PORT=3000
EXPOSE 3000
CMD ["node","server.js"]

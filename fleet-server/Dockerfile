FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts
COPY . .
USER node
EXPOSE 8100
CMD ["node","server.mjs"]

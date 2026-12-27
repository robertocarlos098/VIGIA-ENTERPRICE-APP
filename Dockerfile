FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 default-jre-headless g++ ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY 01-Backend/package.json ./01-Backend/package.json
RUN cd 01-Backend && npm install --omit=dev
COPY . .
RUN g++ -O2 -std=c++17 -o 01-Backend/02-Cpp/motor-vigia 01-Backend/02-Cpp/motor.cpp
ENV NODE_ENV=production
CMD ["node", "01-Backend/server.js"]

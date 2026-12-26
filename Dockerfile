FROM node:20-bookworm-slim
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends default-jre-headless python3 g++ \
  && rm -rf /var/lib/apt/lists/*
COPY . .
RUN npm --prefix 01-Backend install --omit=dev \
  && g++ -O2 -std=c++17 -o 01-Backend/02-Cpp/motor-vigia 01-Backend/02-Cpp/motor.cpp
EXPOSE 3000
CMD ["node", "01-Backend/server.js"]

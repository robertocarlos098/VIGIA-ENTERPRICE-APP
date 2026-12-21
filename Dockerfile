FROM node:20-alpine
WORKDIR /app
# Motores utiles: Java (presupuesto), Python (ensayos) y C++
# (cubicacion, se compila aqui y queda el binario listo).
RUN apk add --no-cache python3 openjdk17-jre-headless g++ libstdc++
COPY package.json ./
RUN npm install --omit=dev
COPY . .
RUN g++ -O2 -std=c++17 -o 01-Backend/02-Cpp/motor-vigia 01-Backend/02-Cpp/motor.cpp \
 && apk del g++
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "start"]

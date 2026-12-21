// Motor de cubicacion de hormigon de VIGIA (C++17, sin dependencias).
// El servidor Node ejecuta el binario compilado y le pasa JSON:
//   {"largo":5,"ancho":0.4,"alto":0.6,"desperdicio":0.05,
//    "cementoKgM3":350}
// Devuelve volumen y materiales estimados en JSON.
// Compilar: g++ -O2 -std=c++17 -o motor-vigia motor.cpp
#include <cmath>
#include <iostream>
#include <sstream>
#include <string>

static bool numero(const std::string& json, const std::string& clave,
                   double& valor) {
    std::string buscar = "\"" + clave + "\"";
    std::size_t pos = json.find(buscar);
    if (pos == std::string::npos) return false;
    pos = json.find(':', pos + buscar.size());
    if (pos == std::string::npos) return false;
    try {
        valor = std::stod(json.substr(pos + 1));
    } catch (...) {
        return false;
    }
    return true;
}

static double redondear(double v) {
    return std::round(v * 100.0) / 100.0;
}

int main() {
    std::stringstream entrada;
    entrada << std::cin.rdbuf();
    std::string json = entrada.str();

    double largo = 0, ancho = 0, alto = 0;
    double desperdicio = 0.05, cementoKgM3 = 350;
    numero(json, "desperdicio", desperdicio);
    numero(json, "cementoKgM3", cementoKgM3);
    if (!numero(json, "largo", largo) || !numero(json, "ancho", ancho)
            || !numero(json, "alto", alto)
            || largo <= 0 || ancho <= 0 || alto <= 0
            || desperdicio < 0 || desperdicio > 1 || cementoKgM3 <= 0) {
        std::cout << "{\"ok\":false,\"error\":"
                  << "\"Faltan largo, ancho y alto en metros.\"}";
        return 0;
    }

    double volumen = largo * ancho * alto;
    double volumenPedido = volumen * (1.0 + desperdicio);
    // Dosificaciones corrientes por m3 de hormigon.
    double cementoSacos = volumenPedido * cementoKgM3 / 42.5;
    double arenaM3 = volumenPedido * 0.52;
    double gravaM3 = volumenPedido * 0.78;
    double aguaLitros = volumenPedido * 180.0;

    std::cout << "{"
              << "\"ok\":true,\"motor\":\"cpp\","
              << "\"volumenM3\":" << redondear(volumen) << ","
              << "\"volumenPedidoM3\":" << redondear(volumenPedido) << ","
              << "\"cementoSacos\":" << redondear(cementoSacos) << ","
              << "\"arenaM3\":" << redondear(arenaM3) << ","
              << "\"gravaM3\":" << redondear(gravaM3) << ","
              << "\"aguaLitros\":" << redondear(aguaLitros)
              << "}";
    return 0;
}

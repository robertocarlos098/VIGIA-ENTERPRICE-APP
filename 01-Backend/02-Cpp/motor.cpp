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

    /* Modo ribbon: el frente manda el ancho de pantalla y el avance;
       C++ calcula columnas, corte de esquinas y ritmo de animacion.
       No toca la cubicacion de hormigon. */
    if (json.find("\"ribbon\"") != std::string::npos) {
        double anchoPantalla = 0, avance = 0;
        numero(json, "ancho", anchoPantalla);
        numero(json, "avance", avance);
        if (anchoPantalla < 240) anchoPantalla = 240;
        if (anchoPantalla > 5120) anchoPantalla = 5120;
        if (avance < 0) avance = 0;
        if (avance > 100) avance = 100;
        int columnas = anchoPantalla >= 901 ? 4 : 2;
        double corte = anchoPantalla >= 901 ? 16 : (anchoPantalla >= 521 ? 14 : 12);
        double tarjeta = (anchoPantalla - (columnas + 1) * 12) / columnas;
        int brilloMs = avance >= 75 ? 5200 : (avance >= 40 ? 6800 : 8200);
        double flota = anchoPantalla >= 901 ? 3 : 2;
        std::cout << "{\"ok\":true,\"modo\":\"ribbon\",\"columnas\":" << columnas
                  << ",\"corte\":" << corte
                  << ",\"tarjetaAncho\":" << redondear(tarjeta)
                  << ",\"brilloMs\":" << brilloMs
                  << ",\"flotaPx\":" << flota
                  << ",\"avance\":" << redondear(avance) << "}\n";
        return 0;
    }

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

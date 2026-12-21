#!/usr/bin/env python3
"""Motor de ensayos de rotura de VIGIA (Python 3, solo libreria estandar).

El servidor Node lo ejecuta y le pasa JSON por la entrada estandar:
  {"resistenciaDiseno": 210,
   "roturas": [{"edadDias": 7, "resistencia": 150},
               {"edadDias": 28, "resistencia": 225}]}
Devuelve promedio por edad, porcentaje alcanzado y estado en JSON.
"""
import json
import sys
from collections import defaultdict


def main():
    try:
        datos = json.load(sys.stdin)
    except Exception:
        print(json.dumps({"ok": False, "error": "JSON no valido."}))
        return
    diseno = datos.get("resistenciaDiseno")
    roturas = datos.get("roturas")
    if not isinstance(diseno, (int, float)) or diseno <= 0 \
            or not isinstance(roturas, list) or not roturas:
        print(json.dumps({
            "ok": False,
            "error": "Faltan resistenciaDiseno y roturas.",
        }))
        return

    por_edad = defaultdict(list)
    for rotura in roturas:
        if not isinstance(rotura, dict):
            continue
        edad = rotura.get("edadDias")
        resistencia = rotura.get("resistencia")
        if isinstance(edad, (int, float)) and edad > 0 \
                and isinstance(resistencia, (int, float)) \
                and resistencia >= 0:
            por_edad[float(edad)].append(float(resistencia))
    if not por_edad:
        print(json.dumps({
            "ok": False,
            "error": "Ninguna rotura trae edadDias y resistencia.",
        }))
        return

    edades = []
    for edad in sorted(por_edad):
        valores = por_edad[edad]
        promedio = sum(valores) / len(valores)
        edades.append({
            "edadDias": int(edad) if edad == int(edad) else edad,
            "muestras": len(valores),
            "promedio": round(promedio, 2),
            "minimo": round(min(valores), 2),
            "porcentajeDiseno": round(promedio / diseno * 100, 1),
        })

    ultima = edades[-1]
    if ultima["edadDias"] >= 28:
        estado = "cumple" if ultima["promedio"] >= diseno else "no cumple"
        estimado_28 = None
    else:
        # Relacion corriente de ganancia: 7 dias ronda 65% de 28 dias.
        factor = 0.65 if ultima["edadDias"] <= 7 else 0.85
        estimado_28 = round(ultima["promedio"] / factor, 2)
        estado = "en proceso"
    print(json.dumps({
        "ok": True,
        "motor": "python",
        "resistenciaDiseno": diseno,
        "edades": edades,
        "estado": estado,
        "estimado28Dias": estimado_28,
    }))


if __name__ == "__main__":
    main()

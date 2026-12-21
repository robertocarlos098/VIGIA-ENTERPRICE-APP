'use strict';
/* Prueba de los motores Java, C++ y Python: se ejecutan de verdad
   con datos conocidos y se comprueba el resultado. El C++ se prueba
   si el binario esta compilado; si no, se comprueba su fuente. */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
function correr(comando, argumentos, datos) {
  const salida = execFileSync(comando, argumentos, {
    input: JSON.stringify(datos), encoding: 'utf8', timeout: 20000
  });
  return JSON.parse(salida.trim());
}
function afirmar(condicion, mensaje) {
  if (!condicion) throw new Error(mensaje);
}

const presupuesto = correr(process.env.JAVA_BIN || 'java',
  [path.join(raiz, '01-Backend/01-Java/MotorPresupuesto.java')],
  { partidas: [{ cantidad: 10, precioUnitario: 250 },
               { cantidad: 2, precioUnitario: 1000 }],
    imprevistos: 0.05, itbis: 0.18 });
afirmar(presupuesto.ok && presupuesto.subtotal === 4500
  && presupuesto.total === 5575.5,
  'Java presupuesto: ' + JSON.stringify(presupuesto));

const ensayos = correr(process.env.PYTHON_BIN || 'python3',
  [path.join(raiz, '01-Backend/03-Python/motor_ensayos.py')],
  { resistenciaDiseno: 210,
    roturas: [{ edadDias: 7, resistencia: 150 },
              { edadDias: 28, resistencia: 220 },
              { edadDias: 28, resistencia: 230 }] });
afirmar(ensayos.ok && ensayos.estado === 'cumple'
  && ensayos.edades[1].promedio === 225,
  'Python ensayos: ' + JSON.stringify(ensayos));

const binarioCpp = path.join(raiz, '01-Backend/02-Cpp/motor-vigia');
if (fs.existsSync(binarioCpp)) {
  const cubicacion = correr(binarioCpp, [],
    { largo: 5, ancho: 0.4, alto: 0.6, desperdicio: 0.05 });
  afirmar(cubicacion.ok && cubicacion.volumenM3 === 1.2,
    'C++ cubicacion: ' + JSON.stringify(cubicacion));
  console.log('Motores OK: Java, Python y C++ compilado.');
} else {
  const fuente = fs.readFileSync(
    path.join(raiz, '01-Backend/02-Cpp/motor.cpp'), 'utf8');
  afirmar(fuente.includes('volumenPedido'),
    'Falta la fuente del motor C++.');
  console.log('Motores OK: Java y Python; C++ listo para compilar.');
}

'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function cargarParser() {
  const contexto = { window: {} };
  vm.createContext(contexto);
  const codigo = fs.readFileSync(path.join(__dirname, '..', '1-frontend', 'js', 'bim-parser.js'), 'utf8');
  vm.runInContext(codigo, contexto);
  return contexto.window.VIGIA_BIM_PARSER;
}

describe('lector de modelos IFC', () => {
  const parser = cargarParser();
  const ifc = fs.readFileSync(path.join(__dirname, 'fixtures', 'modelo-prueba.ifc'), 'utf8');

  test('reconoce los elementos y sus plantas', () => {
    const r = parser.leer(ifc);
    assert.equal(r.elementos.length, 22);
    assert.equal(r.plantas.join('|'), 'Planta 1|Planta 2');
    assert.equal(r.elementos.filter((e) => e.planta === 'Planta 1').length, 11);
  });

  test('cada elemento tiene identificador, clase y nombre', () => {
    const r = parser.leer(ifc);
    const columna = r.elementos.find((e) => e.nombre === 'Columna C-1' && e.planta === 'Planta 1');
    assert.ok(columna);
    assert.equal(columna.clase, 'IFCCOLUMN');
    assert.ok(columna.guid.length > 0);
  });

  test('rechaza un archivo que no es IFC', () => {
    assert.match(parser.leer('hola').error, /no es un modelo IFC/);
  });

  test('rechaza un modelo sin elementos de construcción', () => {
    const vacio = 'ISO-10303-21;\nDATA;\n#1=IFCPROJECT(\'x\',$,\'Vacio\',$);\nENDSEC;\n';
    assert.match(parser.leer(vacio).error, /No se encontraron elementos/);
  });

  test('separa argumentos respetando cadenas con comas y parentesis', () => {
    const args = parser.separarArgumentos("'a, (b)',$,'c'");
    assert.equal(args.join('|'), "'a, (b)'|$|'c'");
  });
});

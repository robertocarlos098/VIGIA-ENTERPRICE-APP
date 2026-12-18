import area from '@turf/area';
import length from '@turf/length';
import { polygon, lineString } from '@turf/helpers';

window.VIGIA_TURF = {
  superficieM2: function (puntos) {
    if (!puntos || puntos.length < 3) return 0;
    const anillo = puntos.map(function (p) { return [p[1], p[0]]; });
    anillo.push(anillo[0]);
    return area(polygon([anillo]));
  },
  perimetroM: function (puntos) {
    if (!puntos || puntos.length < 2) return 0;
    const linea = puntos.map(function (p) { return [p[1], p[0]]; });
    linea.push(linea[0]);
    return length(lineString(linea), { units: 'meters' });
  }
};

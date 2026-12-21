// Motor de presupuesto de VIGIA (Java 17, solo JDK, sin dependencias).
// El servidor Node lo ejecuta y le pasa JSON por la entrada estandar:
//   {"partidas":[{"cantidad":10,"precioUnitario":250},...],
//    "imprevistos":0.05,"itbis":0.18}
// Devuelve JSON con subtotal, imprevistos, ITBIS y total.
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MotorPresupuesto {

    private static double numero(String json, String clave, double defecto) {
        Matcher m = Pattern.compile(
            "\"" + clave + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)")
            .matcher(json);
        return m.find() ? Double.parseDouble(m.group(1)) : defecto;
    }

    private static List<Double> numeros(String json, String clave) {
        List<Double> valores = new ArrayList<>();
        Matcher m = Pattern.compile(
            "\"" + clave + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)")
            .matcher(json);
        while (m.find()) {
            valores.add(Double.parseDouble(m.group(1)));
        }
        return valores;
    }

    private static double redondear(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    public static void main(String[] args) throws Exception {
        StringBuilder entrada = new StringBuilder();
        try (BufferedReader lector = new BufferedReader(
                new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            String linea;
            while ((linea = lector.readLine()) != null) {
                entrada.append(linea);
            }
        }
        String json = entrada.toString();
        List<Double> cantidades = numeros(json, "cantidad");
        List<Double> precios = numeros(json, "precioUnitario");
        if (cantidades.isEmpty() || cantidades.size() != precios.size()) {
            System.out.println("{\"ok\":false,\"error\":"
                + "\"Faltan partidas con cantidad y precioUnitario.\"}");
            return;
        }
        double subtotal = 0;
        for (int i = 0; i < cantidades.size(); i++) {
            double cantidad = cantidades.get(i);
            double precio = precios.get(i);
            if (cantidad < 0 || precio < 0) {
                System.out.println("{\"ok\":false,\"error\":"
                    + "\"Cantidad y precio no pueden ser negativos.\"}");
                return;
            }
            subtotal += cantidad * precio;
        }
        double tasaImprevistos = numero(json, "imprevistos", 0.05);
        double tasaItbis = numero(json, "itbis", 0.18);
        if (tasaImprevistos < 0 || tasaImprevistos > 1
                || tasaItbis < 0 || tasaItbis > 1) {
            System.out.println("{\"ok\":false,\"error\":"
                + "\"Imprevistos e ITBIS van como fraccion, ej. 0.18.\"}");
            return;
        }
        double imprevistos = subtotal * tasaImprevistos;
        double base = subtotal + imprevistos;
        double itbis = base * tasaItbis;
        double total = base + itbis;
        System.out.println("{"
            + "\"ok\":true,\"motor\":\"java\","
            + "\"partidas\":" + cantidades.size() + ","
            + "\"subtotal\":" + redondear(subtotal) + ","
            + "\"imprevistos\":" + redondear(imprevistos) + ","
            + "\"itbis\":" + redondear(itbis) + ","
            + "\"total\":" + redondear(total)
            + "}");
    }
}

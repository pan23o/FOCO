# FOCO · Estudia y aprueba

Web de estudio con lectura cómoda de los temas subidos, tutor de dudas y generación de preguntas con IA. El contenido del tema es la única fuente de las respuestas y las preguntas.

## Publicar en Vercel

1. Importa el repositorio `pan23o/FOCO` en Vercel, con la raíz del proyecto en esta carpeta y sin comando de compilación.
2. Entra en [Google AI Studio](https://aistudio.google.com/apikey) y crea una API key gratuita.
3. En Vercel, abre el proyecto `foco` → **Settings → Environment Variables**.
4. Añade `GEMINI_API_KEY` con la clave de AI Studio y selecciona **Production**. Para mantener el uso gratuito, no vincules una cuenta de facturación ni actives un plan de pago.
5. Crea un nuevo despliegue de Production para que la función reciba la variable.

FOCO usa `gemini-3.8-flash` como proveedor principal mediante streaming, con razonamiento de nivel bajo para reducir latencia y consumo. Si todavía no hay una clave Gemini configurada, conserva Groq como respaldo mediante `GROQ_API_KEY`. Cuando existe `GEMINI_API_KEY`, Gemini tiene prioridad.

Los límites del nivel gratuito dependen del proyecto y del modelo. Se pueden consultar en la página **Rate limits** de Google AI Studio. Un error HTTP 429 puede deberse al límite de solicitudes por minuto, tokens o cuota del proyecto; FOCO muestra el detalle que devuelva el proveedor en lugar de asumir que se agotó la cuota diaria.

## Trabajos y consumo de IA

Desde **Leer tema** puedes crear resúmenes, esquemas y guías de repaso, personalizar su estilo y consultar o descargar los trabajos. Los apuntes originales, el tema organizado, los trabajos y las preguntas tienen vistas separadas. Se conservan hasta 12 trabajos por tema en el navegador; las copias de seguridad existentes incluyen esos trabajos.

La barra de tokens utiliza únicamente el consumo comunicado por el proveedor. Incluye la salida y el razonamiento cuando el modelo informa de ambos. No es una cuenta atrás ni una predicción de cuánto tardará la tarea. Groq puede comunicar tokens disponibles por minuto; FOCO muestra ese dato como una instantánea temporal, no como saldo diario. Si no hay un dato confirmado, indica que no está disponible. [Documentación de límites de Groq](https://console.groq.com/docs/rate-limits), [consumo de Gemini](https://aistudio.google.com/api-reference/generate-content).

La comprobación de configuración no consume una generación ni garantiza que una clave sea válida: la conexión se confirma al completar una respuesta. El modelo y proveedor visibles corresponden a la configuración real del servidor. Puedes configurar `GEMINI_MODEL` o `GROQ_MODEL` si necesitas actualizar el modelo del proveedor; las claves permanecen en las variables privadas de Vercel.

Las generaciones tienen un tiempo límite y una cancelación compartida. FOCO rechaza respuestas truncadas y no aplica resultados a apuntes editados durante la generación. Las instrucciones pedagógicas oficiales viven en el servidor; el cliente no puede sustituirlas enviando otro prompt.

El control de solicitudes y concurrencia funciona en cada instancia del servidor. No sustituye un límite global de gasto ni un cortafuegos de Vercel. FOCO sigue sin cuentas de usuario: una web pública necesita medidas adicionales del proveedor o de la plataforma si debe restringirse a personas concretas.

## Comprobaciones de desarrollo

```sh
node tests/ai.test.cjs
node tests/client.test.cjs
node build.mjs
node tests/app.test.cjs
node tests/grounding.test.cjs
```

La compilación publica solo la aplicación e incorpora una política de scripts con hashes. Los manejadores HTML existentes siguen permitidos mediante `script-src-attr`; los resultados nuevos de la IA se representan con nodos de texto y nunca como HTML ejecutable.

Las estructuras y preguntas pasan además una comprobación de fragmentos contra los apuntes originales. Se apartan definiciones o clasificaciones sin apoyo literal y preguntas sin evidencia verificable. Los resúmenes, esquemas y guías deben incluir citas reales de los apuntes. Esta revisión comprueba referencias y evita ampliaciones detectables; no sustituye la revisión humana del significado de cada afirmación o pregunta.

## Datos y privacidad

Los temas, el progreso y las preguntas se guardan en el almacenamiento local del navegador. No se incluyen en este repositorio ni se envían a Vercel al desplegar. Al pulsar el botón de IA, el tema se envía a la función `/api/foco` y desde ahí al proveedor configurado para procesarlo; la función no guarda el contenido en una base de datos.

Importante: en el nivel gratuito de Gemini, Google indica que el contenido enviado puede utilizarse para mejorar sus productos. No envíes información sensible si usas ese nivel. Consulta las condiciones de Google antes de usar FOCO con materiales privados.

La copia local `file://` y la web publicada tienen almacenamientos separados. Para llevar los temas existentes a la web, descarga una copia de seguridad desde la copia local y restáurala desde la sección Datos de la web.

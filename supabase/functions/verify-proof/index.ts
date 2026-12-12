// Verifica con Claude que una prueba corresponde al paso de la rutina.
// Despliegue: supabase functions deploy verify-proof
//             supabase secrets set ANTHROPIC_API_KEY=...   (la clave nunca va en la app)
import Anthropic from "npm:@anthropic-ai/sdk";

const client = new Anthropic(); // lee ANTHROPIC_API_KEY de los secretos del proyecto
const MAX_IMAGE_B64 = 5_500_000; // ~4 MB
const MAX_TEXT = 12_000;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    reason: { type: "string" },
  },
  required: ["ok", "reason"],
  additionalProperties: false,
};

const SYSTEM = `Eres quien revisa las pruebas de una app de hábitos. Una persona dice que completó un paso de su rutina y manda una prueba.
Decide si la prueba muestra de forma razonable ese paso.
- Foto: acepta si se ve algo claramente relacionado con la tarea (el objeto, el lugar o la actividad). Rechaza fotos negras, borrosas al punto de no distinguir nada, capturas de pantalla de otra cosa, o escenas sin relación con la tarea.
- Texto: acepta un resumen o reflexión real, escrito con sentido y sobre el tema de la tarea. Rechaza texto de relleno, palabras repetidas, letras al azar o texto sin relación.
Sé justa y no exigente de más: si hay una relación razonable, acepta.
En "reason" escribe en español, en una sola frase corta y amable dirigida a la persona (tú), qué viste o qué le falta.`;

async function userFrom(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "" },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return typeof user?.id === "string" ? user.id : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { error: "method" });
  if (!(await userFrom(req))) return reply(401, { error: "Inicia sesión para verificar con IA." });

  let body: { kind?: string; task?: string; image?: string; text?: string };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "json" });
  }
  const task = String(body.task ?? "").slice(0, 200).trim();
  if (!task) return reply(400, { error: "Falta la tarea." });

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (body.kind === "photo") {
    const image = String(body.image ?? "");
    if (!image || image.length > MAX_IMAGE_B64 || !/^[A-Za-z0-9+/=]+$/.test(image)) return reply(400, { error: "Foto inválida." });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } });
    content.push({ type: "text", text: `Tarea: "${task}". ¿Esta foto muestra que la hizo?` });
  } else if (body.kind === "text") {
    const text = String(body.text ?? "").slice(0, MAX_TEXT);
    if (!text.trim()) return reply(400, { error: "Texto vacío." });
    content.push({ type: "text", text: `Tarea: "${task}".\n\nTexto que escribió la persona:\n<texto>\n${text}\n</texto>\n¿Es un texto real sobre esta tarea?` });
  } else {
    return reply(400, { error: "Tipo de prueba no soportado." });
  }

  try {
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") return reply(200, { ok: false, reason: "No pude revisar esta prueba. Intenta con otra." });
    const textBlock = response.content.find((b) => b.type === "text");
    const parsed = JSON.parse(textBlock && textBlock.type === "text" ? textBlock.text : "{}");
    if (typeof parsed.ok !== "boolean") return reply(502, { error: "Respuesta inesperada." });
    return reply(200, { ok: parsed.ok, reason: String(parsed.reason ?? "").slice(0, 240) });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return reply(429, { error: "Muchas revisiones seguidas. Espera un momento." });
    if (error instanceof Anthropic.AuthenticationError) return reply(500, { error: "Falta configurar la clave de IA del servidor." });
    if (error instanceof Anthropic.APIError) return reply(502, { error: `La IA no respondió (${error.status}).` });
    return reply(500, { error: "Error al verificar." });
  }
});

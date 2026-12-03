import { env } from "./env";

/**
 * LLM narration — the flourish layer, never the control layer.
 * Every settlement path is deterministic; if ANTHROPIC_API_KEY is missing or the
 * call fails, we fall back to the provided deterministic line and keep going.
 */
export async function narrate(prompt: string, fallback: string): Promise<string> {
  const key = env.ANTHROPIC_API_KEY;
  if (!key) return fallback;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 220,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { content?: Array<{ text?: string }> };
    const text = data.content?.[0]?.text?.trim();
    return text ? text : fallback;
  } catch {
    return fallback;
  }
}

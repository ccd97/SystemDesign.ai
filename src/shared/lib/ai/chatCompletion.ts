import type { AIProvider } from "../../types";
import { fetchWithTimeout } from "../../utils/utils";

const BASE_URL = "https://openrouter.ai/api/v1";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;

type OpenRouterHeaders = {
  Authorization: string;
  "Content-Type": string;
  "HTTP-Referer": string;
  "X-Title": string;
};

function makeHeaders(apiKey: string): OpenRouterHeaders {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://system-design-ai.local",
    "X-Title": "SystemDesign.ai",
  };
}

function isRetryable(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;
  if (error instanceof TypeError) return true;
  return false;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

function buildRequest(
  provider: AIProvider,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  options?: { temperature?: number; maxTokens?: number },
): { url: string; headers: Record<string, string>; body: string } {
  if (provider === "gemini") {
    const systemText = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n");
    const contents = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));
    const generationConfig: Record<string, unknown> = {};
    if (options?.temperature != null) generationConfig.temperature = options.temperature;
    if (options?.maxTokens != null) generationConfig.maxOutputTokens = options.maxTokens;

    const normalizedModel = model.trim().replace(/^(models\/|google\/)/, "");

    return {
      url: `${GEMINI_BASE_URL}/models/${encodeURIComponent(normalizedModel)}:generateContent`,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        ...(systemText && { systemInstruction: { parts: [{ text: systemText }] } }),
        contents,
        ...(Object.keys(generationConfig).length > 0 && { generationConfig }),
      }),
    };
  }

  return {
    url: `${BASE_URL}/chat/completions`,
    headers: makeHeaders(apiKey),
    body: JSON.stringify({
      model,
      messages,
      ...(options?.temperature != null && { temperature: options.temperature }),
      ...(options?.maxTokens != null && { max_tokens: options.maxTokens }),
    }),
  };
}

function extractText(provider: AIProvider, data: Record<string, unknown>): string {
  if (provider === "gemini") {
    const promptFeedback = data.promptFeedback as { blockReason?: string } | undefined;
    if (promptFeedback?.blockReason) {
      throw new Error(`Gemini blocked the prompt (${promptFeedback.blockReason})`);
    }
    const candidates = data.candidates as
      | Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>
      | undefined;
    const candidate = candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const text = parts
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("");
    if (text.length > 0) {
      return text;
    }
    const reason = candidate?.finishReason ? ` (finishReason: ${candidate.finishReason})` : "";
    throw new Error(`No text returned from Gemini${reason}`);
  }
  const error = data.error as { message?: string } | undefined;
  if (error?.message) {
    throw new Error(`OpenRouter error: ${error.message}`);
  }
  const choices = data.choices as
    | Array<{
        finish_reason?: string;
        message?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null };
      }>
    | undefined;
  const choice = choices?.[0];
  const content = choice?.message?.content;
  if (typeof content === "string" && content.length > 0) {
    return content;
  }
  if (
    choice?.finish_reason === "length" &&
    (choice.message?.reasoning || choice.message?.reasoning_content)
  ) {
    throw new Error("Model ran out of tokens while reasoning (increase max tokens)");
  }
  throw new Error(
    `No content returned from OpenRouter${choice?.finish_reason ? ` (finish_reason: ${choice.finish_reason})` : ""}`,
  );
}

export async function chatCompletion(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  options?: { temperature?: number; maxTokens?: number; provider?: AIProvider },
): Promise<string> {
  const provider: AIProvider = options?.provider ?? "openrouter";
  const req = buildRequest(provider, apiKey, model, messages, options);
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let response: Response;
    try {
      response = await fetchWithTimeout(
        req.url,
        {
          method: "POST",
          headers: req.headers,
          body: req.body,
        },
        120_000,
        "Chat completion timed out after 2 minutes",
      );
    } catch (err) {
      if (err instanceof Error && err.message.includes("timed out")) {
        throw err;
      }
      lastError = err;
      if (attempt < MAX_RETRIES && isRetryable(err)) {
        await delay(INITIAL_RETRY_DELAY_MS * 2 ** attempt);
        continue;
      }
      throw err;
    }

    if (response.ok) {
      const data = (await response.json()) as Record<string, unknown>;
      return extractText(provider, data);
    }

    const errorBody = await response.text();
    lastError = new Error(`Chat completion failed: ${response.status} ${errorBody}`);

    if (attempt < MAX_RETRIES && isRetryableStatus(response.status)) {
      await delay(INITIAL_RETRY_DELAY_MS * 2 ** attempt);
      continue;
    }

    throw lastError;
  }

  throw lastError;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

import type { AIProvider, TranscriptionSegment } from "../../types";
import { transcribeWithOpenRouter } from "../ai/openRouterAudio";
import { transcribeWithGemini } from "../ai/geminiAudio";

export async function transcribeAudio(
  apiKey: string,
  model: string,
  audioBlob: Blob,
  provider: AIProvider = "gemini",
): Promise<TranscriptionSegment[]> {
  if (audioBlob.size < 1024) {
    return [];
  }

  if (provider === "openrouter") {
    return transcribeWithOpenRouter(apiKey, model, audioBlob);
  }

  return transcribeWithGemini(apiKey, model, audioBlob);
}

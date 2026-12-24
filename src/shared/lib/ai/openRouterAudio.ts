import type { TranscriptionSegment } from "../../types";
import { fetchWithTimeout } from "../../utils/utils";
import {
  blobToBase64,
  decodeToPcm16,
  LIVE_SAMPLE_RATE,
  PCM_SAMPLES_PER_CHUNK,
  pcmToBase64,
} from "../audio/pcmUtils";
import { OpenRouterRealtimeClient } from "./OpenRouterRealtimeClient";

function getAudioFormat(blob: Blob): string {
  const mimeType = blob.type || "audio/webm";
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("wav")) return "wav";
  if (mimeType.includes("mp3") || mimeType.includes("mpeg")) return "mp3";
  return "webm";
}

export async function transcribeViaOpenRouterAudioEndpoint(
  apiKey: string,
  model: string,
  audioBlob: Blob,
): Promise<TranscriptionSegment[]> {
  const ext = getAudioFormat(audioBlob);

  const formData = new FormData();
  formData.append("file", audioBlob, `audio.${ext}`);
  formData.append("model", model);

  const response = await fetchWithTimeout(
    "https://openrouter.ai/api/v1/audio/transcriptions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://system-design-ai.local",
        "X-Title": "SystemDesign.ai",
      },
      body: formData,
    },
    120_000,
    "Transcription timed out after 2 minutes",
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Transcription failed (${response.status}): ${errorBody}`);
  }

  const data = (await response.json()) as {
    text?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };

  if (Array.isArray(data.segments) && data.segments.length > 0) {
    return data.segments
      .map((s) => ({
        startMs: Math.max(0, Math.round((s.start ?? 0) * 1000)),
        endMs: Math.max(0, Math.round((s.end ?? 0) * 1000)),
        text: String(s.text ?? "").trim(),
      }))
      .filter((s) => s.text.length > 0);
  }

  const text = data.text?.trim();
  return text ? [{ startMs: 0, endMs: 0, text }] : [];
}

async function transcribeViaOpenRouterRealtime(
  apiKey: string,
  model: string,
  audioBlob: Blob,
): Promise<TranscriptionSegment[]> {
  const pcm = await decodeToPcm16(audioBlob);
  if (pcm.length === 0) return [];

  const durationSec = Math.max(1, pcm.length / LIVE_SAMPLE_RATE);

  return new Promise<TranscriptionSegment[]>((resolve, reject) => {
    let settled = false;
    let accumulatedDelta = "";
    let completedText = "";
    let finishTimeout: ReturnType<typeof setTimeout> | null = null;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      client.disconnect();
      reject(new Error("OpenRouter realtime transcription timed out"));
    }, 120_000);

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (finishTimeout) clearTimeout(finishTimeout);
      client.disconnect();

      const text = [completedText, accumulatedDelta].filter(Boolean).join(" ").trim();
      if (!text) {
        resolve([]);
        return;
      }
      resolve([{ startMs: 0, endMs: Math.round(durationSec * 1000), text }]);
    };

    const client = new OpenRouterRealtimeClient(apiKey, model, {
      onSetupComplete: () => {
        for (let i = 0; i < pcm.length; i += PCM_SAMPLES_PER_CHUNK) {
          const chunk = pcm.subarray(i, Math.min(i + PCM_SAMPLES_PER_CHUNK, pcm.length));
          client.sendAudio(pcmToBase64(chunk));
        }
        client.commitAudio();
        finishTimeout = setTimeout(finish, 4000);
      },
      onInputTranscript: (text, isFinal) => {
        if (isFinal) {
          completedText += (completedText ? " " : "") + text;
          accumulatedDelta = "";
        } else {
          accumulatedDelta += text;
        }
        if (finishTimeout) clearTimeout(finishTimeout);
        finishTimeout = setTimeout(finish, 2500);
      },
      onTurnComplete: () => {
        if (finishTimeout) clearTimeout(finishTimeout);
        finishTimeout = setTimeout(finish, 1000);
      },
      onClose: () => {
        finish();
      },
      onError: (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (finishTimeout) clearTimeout(finishTimeout);
        client.disconnect();
        reject(new Error(err));
      },
    });

    client.connect();
  });
}

async function transcribeViaOpenRouterChat(
  apiKey: string,
  model: string,
  audioBlob: Blob,
): Promise<TranscriptionSegment[]> {
  const base64 = await blobToBase64(audioBlob);
  const format = getAudioFormat(audioBlob);

  const response = await fetchWithTimeout(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://system-design-ai.local",
        "X-Title": "SystemDesign.ai",
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Transcribe this audio recording verbatim. Output ONLY a JSON object in this format: {"segments":[{"startTimeSeconds":0.0,"endTimeSeconds":3.0,"text":"..."}]}.`,
              },
              {
                type: "input_audio",
                input_audio: { data: base64, format },
              },
            ],
          },
        ],
      }),
    },
    120_000,
    "Transcription timed out after 2 minutes",
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Transcription failed (${response.status}): ${errorBody}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) return [];

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        segments?: Array<{ startTimeSeconds?: number; endTimeSeconds?: number; text?: string }>;
      };
      if (Array.isArray(parsed.segments) && parsed.segments.length > 0) {
        return parsed.segments
          .map((s) => ({
            startMs: Math.max(0, Math.round((s.startTimeSeconds ?? 0) * 1000)),
            endMs: Math.max(0, Math.round((s.endTimeSeconds ?? 0) * 1000)),
            text: String(s.text ?? "").trim(),
          }))
          .filter((s) => s.text.length > 0)
          .sort((a, b) => a.startMs - b.startMs);
      }
    } catch {
      // Fall through to plain text segment
    }
  }

  return [{ startMs: 0, endMs: 0, text }];
}

export async function transcribeWithOpenRouter(
  apiKey: string,
  model: string,
  audioBlob: Blob,
): Promise<TranscriptionSegment[]> {
  if (/realtime/i.test(model)) {
    return transcribeViaOpenRouterRealtime(apiKey, model, audioBlob);
  }
  if (/transcribe|whisper/i.test(model)) {
    return transcribeViaOpenRouterAudioEndpoint(apiKey, model, audioBlob);
  }
  return transcribeViaOpenRouterChat(apiKey, model, audioBlob);
}

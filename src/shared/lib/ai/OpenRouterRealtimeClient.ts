import { arrayBufferToBase64 } from "../../utils/utils";

const WS_BASE = "wss://openrouter.ai/api/alpha/realtime";

type OpenRouterRealtimeClientEvents = {
  onSetupComplete?: () => void;
  onInputTranscript?: (text: string, isFinal: boolean) => void;
  onTurnComplete?: () => void;
  onError?: (error: string) => void;
  onClose?: () => void;
};

type ParsedRealtimeEvent =
  | { kind: "ready" }
  | { kind: "transcript"; text: string; isFinal: boolean; turnComplete?: boolean }
  | { kind: "turn_complete" }
  | { kind: "error"; message: string }
  | { kind: "ignore" };

type RealtimeProtocolConfig = {
  id: string;
  match: (model: string) => boolean;
  /** True when the server does not emit a session-ready event and accepts config on open. */
  readyOnOpen?: boolean;
  /** Optional PCM chunk size in bytes for providers requiring fixed-duration frames. */
  chunkBytes?: number;
  /** True when testing the connection requires sending a short audio chunk to validate config. */
  requiresAudioProbe?: boolean;
  buildSetupMessage?: () => Record<string, unknown>;
  buildAudioMessage: (base64PCM: string) => Record<string, unknown>;
  buildCommitMessage: () => Record<string, unknown>;
  buildCloseMessage?: () => Record<string, unknown>;
  parseMessage: (data: Record<string, unknown>) => ParsedRealtimeEvent;
};

const INWORLD_STT_PROTOCOL: RealtimeProtocolConfig = {
  id: "inworld-stt",
  match: (model) => /^inworld\//i.test(model),
  readyOnOpen: true,
  chunkBytes: 3200, // 100ms of 16kHz mono LINEAR16 (1600 samples * 2 bytes)
  requiresAudioProbe: true,
  buildSetupMessage: () => ({
    audioProtocol: "JSON",
    transcribeConfig: {
      audioEncoding: "LINEAR16",
      sampleRateHertz: 16000,
      numberOfChannels: 1,
    },
  }),
  buildAudioMessage: (base64PCM) => ({ audioChunk: { content: base64PCM } }),
  buildCommitMessage: () => ({ endTurn: {} }),
  buildCloseMessage: () => ({ closeStream: {} }),
  parseMessage: (data) => {
    const result = data.result as
      | { transcription?: { transcript?: string; isFinal?: boolean } }
      | undefined;
    const transcription =
      result?.transcription ??
      (data.transcription as { transcript?: string; isFinal?: boolean } | undefined);
    if (transcription?.transcript) {
      const isFinal = Boolean(transcription.isFinal);
      return {
        kind: "transcript",
        text: transcription.transcript,
        isFinal,
        turnComplete: isFinal,
      };
    }
    const errObj = data.error as { message?: string } | undefined;
    if (errObj?.message) {
      return { kind: "error", message: errObj.message };
    }
    return { kind: "ignore" };
  },
};

const DEFAULT_REALTIME_PROTOCOL: RealtimeProtocolConfig = {
  id: "openai-realtime",
  match: () => true,
  buildAudioMessage: (base64PCM) => ({
    type: "input_audio_buffer.append",
    audio: base64PCM,
  }),
  buildCommitMessage: () => ({ type: "input_audio_buffer.commit" }),
  parseMessage: (data) => {
    const type = String(data.type ?? "");
    if (type === "session.created" || type === "session.updated") {
      return { kind: "ready" };
    }
    if (type === "conversation.item.input_audio_transcription.delta") {
      const delta = typeof data.delta === "string" ? data.delta : "";
      return delta ? { kind: "transcript", text: delta, isFinal: false } : { kind: "ignore" };
    }
    if (type === "conversation.item.input_audio_transcription.completed") {
      const transcript = typeof data.transcript === "string" ? data.transcript : "";
      return transcript
        ? { kind: "transcript", text: transcript, isFinal: true, turnComplete: true }
        : { kind: "turn_complete" };
    }
    if (type === "response.audio_transcript.delta" || type === "response.text.delta") {
      const delta = typeof data.delta === "string" ? data.delta : "";
      return delta ? { kind: "transcript", text: delta, isFinal: false } : { kind: "ignore" };
    }
    if (type === "response.done") {
      return { kind: "turn_complete" };
    }
    if (type === "error") {
      const errObj = data.error as { message?: string } | undefined;
      return { kind: "error", message: errObj?.message || "OpenRouter Realtime error" };
    }
    return { kind: "ignore" };
  },
};

/** Add provider-specific OpenRouter Realtime STT wire protocols here. */
const REALTIME_PROTOCOLS: RealtimeProtocolConfig[] = [INWORLD_STT_PROTOCOL];

export function getRealtimeProtocol(model: string): RealtimeProtocolConfig {
  return REALTIME_PROTOCOLS.find((p) => p.match(model)) ?? DEFAULT_REALTIME_PROTOCOL;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  const buf = bytes.buffer as ArrayBuffer;
  return arrayBufferToBase64(buf.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

export class OpenRouterRealtimeClient {
  private ws: WebSocket | null = null;
  private apiKey: string;
  private model: string;
  private events: OpenRouterRealtimeClientEvents;
  private setupComplete = false;
  private streamClosed = false;
  private readonly protocol: RealtimeProtocolConfig;
  private pendingBytes: Uint8Array = new Uint8Array(0);

  constructor(apiKey: string, model: string, events: OpenRouterRealtimeClientEvents) {
    this.apiKey = apiKey;
    this.model = model;
    this.events = events;
    this.protocol = getRealtimeProtocol(model);
  }

  connect(): void {
    this.streamClosed = false;
    const url = `${WS_BASE}?model=${encodeURIComponent(this.model)}`;
    this.ws = new WebSocket(url, [
      "realtime",
      `openai-insecure-api-key.${this.apiKey}`,
    ]);

    this.ws.onopen = () => {
      const setupMessage = this.protocol.buildSetupMessage?.();
      if (setupMessage) {
        this.ws?.send(JSON.stringify(setupMessage));
      }
      if (this.protocol.readyOnOpen) {
        this.setupComplete = true;
        this.events.onSetupComplete?.();
      }
    };

    this.ws.onmessage = (event) => {
      this.handleMessage(event);
    };

    this.ws.onerror = () => {
      this.events.onError?.("OpenRouter Realtime WebSocket connection error");
    };

    this.ws.onclose = (event) => {
      const wasSetup = this.setupComplete;
      this.setupComplete = false;
      if (!wasSetup && event.code !== 1000) {
        this.events.onError?.(
          event.reason || `WebSocket closed before ready (code ${event.code})`,
        );
      }
      this.events.onClose?.();
    };
  }

  disconnect(): void {
    if (!this.ws) return;
    const closeMessage = this.protocol.buildCloseMessage?.();
    if (closeMessage && !this.streamClosed && this.ws.readyState === WebSocket.OPEN) {
      this.streamClosed = true;
      this.ws.send(JSON.stringify(closeMessage));
    }
    this.ws.close(1000);
    this.ws = null;
    this.setupComplete = false;
  }

  sendAudio(base64PCM: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupComplete) return;
    const chunkBytes = this.protocol.chunkBytes;
    if (!chunkBytes) {
      this.ws.send(JSON.stringify(this.protocol.buildAudioMessage(base64PCM)));
      return;
    }

    const incoming = base64ToBytes(base64PCM);
    const merged = new Uint8Array(this.pendingBytes.length + incoming.length);
    merged.set(this.pendingBytes, 0);
    merged.set(incoming, this.pendingBytes.length);

    let offset = 0;
    while (offset + chunkBytes <= merged.length) {
      const chunk = merged.subarray(offset, offset + chunkBytes);
      this.ws.send(JSON.stringify(this.protocol.buildAudioMessage(bytesToBase64(chunk))));
      offset += chunkBytes;
    }
    this.pendingBytes = merged.slice(offset);
  }

  commitAudio(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupComplete) return;
    if (this.protocol.chunkBytes && this.pendingBytes.length > 0) {
      const evenLen = this.pendingBytes.length - (this.pendingBytes.length % 2);
      if (evenLen > 0) {
        const tail = bytesToBase64(this.pendingBytes.subarray(0, evenLen));
        this.ws.send(JSON.stringify(this.protocol.buildAudioMessage(tail)));
      }
      this.pendingBytes = new Uint8Array(0);
    }
    this.ws.send(JSON.stringify(this.protocol.buildCommitMessage()));
  }

  private handleMessage(event: MessageEvent): void {
    if (typeof event.data !== "string") return;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(event.data) as Record<string, unknown>;
    } catch {
      return;
    }

    const parsed = this.protocol.parseMessage(data);
    switch (parsed.kind) {
      case "ready":
        if (!this.setupComplete) {
          this.setupComplete = true;
          this.events.onSetupComplete?.();
        }
        return;
      case "transcript":
        this.events.onInputTranscript?.(parsed.text, parsed.isFinal);
        if (parsed.turnComplete) {
          this.events.onTurnComplete?.();
        }
        return;
      case "turn_complete":
        this.events.onTurnComplete?.();
        return;
      case "error":
        this.events.onError?.(parsed.message);
        return;
      case "ignore":
        return;
    }
  }
}

const WS_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

type GeminiLiveClientEvents = {
  onSetupComplete?: () => void;
  onTranscript?: (text: string, isFinal: boolean) => void;
  onInputTranscript?: (text: string, isFinal: boolean) => void;
  onModelTranscript?: (text: string, isFinal: boolean) => void;
  onTurnComplete?: () => void;
  onError?: (error: string) => void;
  onClose?: () => void;
};

type GeminiLiveClientOptions = {
  responseModalities?: ("TEXT" | "AUDIO")[];
  systemInstruction?: string;
};

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private apiKey: string;
  private model: string;
  private events: GeminiLiveClientEvents;
  private options: GeminiLiveClientOptions;
  private setupComplete = false;

  constructor(
    apiKey: string,
    model: string,
    events: GeminiLiveClientEvents,
    options: GeminiLiveClientOptions = {},
  ) {
    this.apiKey = apiKey;
    this.model = model;
    this.events = events;
    this.options = options;
  }

  connect(): void {
    this.ws = new WebSocket(`${WS_BASE}?key=${this.apiKey}`);

    this.ws.onopen = () => {
      this.sendSetup();
    };

    this.ws.onmessage = (event) => {
      void this.handleMessage(event);
    };

    this.ws.onerror = () => {
      this.events.onError?.("WebSocket connection error");
    };

    this.ws.onclose = () => {
      this.setupComplete = false;
      this.events.onClose?.();
    };
  }

  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
      this.setupComplete = false;
    }
  }

  sendAudio(base64PCM: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupComplete) return;
    this.ws.send(JSON.stringify({
      realtimeInput: {
        audio: {
          mimeType: "audio/pcm;rate=16000",
          data: base64PCM,
        },
      },
    }));
  }

  sendTurn(text: string, base64PCM: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupComplete) return;
    this.ws.send(JSON.stringify({
      clientContent: {
        turns: [
          {
            role: "user",
            parts: [
              { text },
              {
                inlineData: {
                  mimeType: "audio/pcm;rate=16000",
                  data: base64PCM,
                }
              }
            ],
          },
        ],
        turnComplete: true,
      },
    }));
  }

  sendTurnComplete(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupComplete) return;
    this.ws.send(JSON.stringify({
      clientContent: {
        turns: [],
        turnComplete: true,
      },
    }));
  }

  sendAudioStreamEnd(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupComplete) return;
    this.ws.send(JSON.stringify({
      realtimeInput: {
        audioStreamEnd: true,
      },
    }));
  }

  private sendSetup(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const isTranscribe = this.model.includes("transcribe");
    const responseModalities = this.options.responseModalities ?? (isTranscribe ? ["TEXT"] : ["AUDIO"]);

    // For dedicated transcribe models, system instruction is unnecessary and can interfere.
    // Only send it if explicitly provided or for non-transcribe models.
    const hasExplicitInstruction = this.options.systemInstruction !== undefined;
    const systemText = this.options.systemInstruction ?? "Transcribe the user's speech exactly as they say it. Output only the transcription with no additional text.";

    const setupPayload: Record<string, unknown> = {
      model: `models/${this.model}`,
      generationConfig: {
        responseModalities,
      },
      inputAudioTranscription: {},
    };

    if (!isTranscribe || hasExplicitInstruction) {
      setupPayload.systemInstruction = {
        parts: [{ text: systemText }],
      };
    }

    // Enable output transcription for non-transcribe models so modelTurn text is available
    if (!isTranscribe) {
      (setupPayload as Record<string, unknown>).outputAudioTranscription = {};
    }

    this.ws.send(JSON.stringify({ setup: setupPayload }));
  }

  private async handleMessage(event: MessageEvent): Promise<void> {
    let json: string;
    if (event.data instanceof Blob) {
      json = await event.data.text();
    } else if (event.data instanceof ArrayBuffer) {
      json = new TextDecoder().decode(event.data);
    } else {
      json = event.data;
    }

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(json) as Record<string, unknown>;
    } catch {
      return;
    }

    if (data.setupComplete) {
      this.setupComplete = true;
      this.events.onSetupComplete?.();
      return;
    }

    if (data.error) {
      const err = data.error as { message?: string };
      this.events.onError?.(err.message ?? "Unknown Live API error");
      return;
    }

    const serverContent = data.serverContent as Record<string, unknown> | undefined;
    if (!serverContent) return;

    const inputTranscription = serverContent.inputTranscription as { text?: string; finished?: boolean } | undefined;
    if (inputTranscription?.text) {
      this.events.onInputTranscript?.(inputTranscription.text, inputTranscription.finished ?? false);
      this.events.onTranscript?.(inputTranscription.text, inputTranscription.finished ?? false);
    }

    const outputTranscription = serverContent.outputTranscription as { text?: string } | undefined;
    if (outputTranscription?.text) {
      this.events.onModelTranscript?.(outputTranscription.text, false);
    }

    const modelTurn = serverContent.modelTurn as { parts?: Array<{ text?: string }> } | undefined;
    if (modelTurn?.parts) {
      for (const part of modelTurn.parts) {
        if (part.text) {
          this.events.onModelTranscript?.(part.text, false);
        }
      }
    }

    if (serverContent.turnComplete || serverContent.waitingForInput) {
      this.events.onTurnComplete?.();
    }
  }
}

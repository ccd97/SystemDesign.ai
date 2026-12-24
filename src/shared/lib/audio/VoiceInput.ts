import type { AIProvider } from "../../types";
import { AudioRecorder } from "./AudioRecorder";
import { transcribeAudio } from "./transcribeAudio";
import { GeminiLiveClient } from "../ai/GeminiLiveClient";
import { OpenRouterRealtimeClient } from "../ai/OpenRouterRealtimeClient";
import { PcmCapture } from "./PcmCapture";

export class VoiceInput {
  private audioRecorder: AudioRecorder;
  private apiKey: string;
  private model: string;
  private provider: AIProvider;
  private deviceId?: string;
  private apiMode: "rest" | "live";
  private liveClient: GeminiLiveClient | OpenRouterRealtimeClient | null = null;
  private pcmCapture: PcmCapture | null = null;
  private liveTranscript = "";
  private liveFinalTranscript = "";
  private liveInterimTranscript = "";
  private onPartialTranscript: ((text: string) => void) | null = null;
  private finishLive: (() => void) | null = null;
  private liveDebounce: ReturnType<typeof setTimeout> | null = null;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private activeMode: "rest" | "live" = "rest";
  private audioBuffer: string[] = [];
  private static readonly MAX_BUFFER_CHUNKS = 625; // ~5 seconds at 16kHz mono (128 samples/chunk)

  private usesLiveMode(): boolean {
    return (
      this.provider === "gemini" ||
      (this.provider === "openrouter" && /realtime/i.test(this.model))
    );
  }

  constructor(apiKey: string, audioModel: string, deviceId?: string, provider: AIProvider = "gemini") {
    this.audioRecorder = new AudioRecorder();
    this.apiKey = apiKey;
    this.model = audioModel;
    this.provider = provider;
    this.deviceId = deviceId;
    this.apiMode = this.usesLiveMode() ? "live" : "rest";
  }

  setOnPartialTranscript(callback: (text: string) => void): void {
    this.onPartialTranscript = callback;
  }

  updateConfig(apiKey: string, audioModel: string, provider: AIProvider, deviceId?: string): void {
    this.apiKey = apiKey;
    this.model = audioModel;
    this.provider = provider;
    this.deviceId = deviceId;
    this.apiMode = this.usesLiveMode() ? "live" : "rest";
  }

  async startListening(): Promise<void> {
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
      this.liveClient?.disconnect();
      this.liveClient = null;
    }
    if (this.stopFallbackTimer) {
      clearTimeout(this.stopFallbackTimer);
      this.stopFallbackTimer = null;
    }
    if (this.apiMode === "live") {
      try {
        await this.startLive();
        this.activeMode = "live";
        return;
      } catch {
        // Fall back to REST for this session only; keep apiMode intact for retry next time.
      }
    }
    this.activeMode = "rest";
    return this.audioRecorder.start(this.deviceId);
  }

  async stopAndTranscribe(): Promise<string> {
    if (this.activeMode === "live") {
      return this.stopLive();
    }
    const { blob } = await this.audioRecorder.stop();
    if (blob.size === 0) {
      return "";
    }
    const segments = await transcribeAudio(this.apiKey, this.model, blob, this.provider);
    return segments.map((s) => s.text).join(" ");
  }

  private startLive(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.liveTranscript = "";
      this.liveFinalTranscript = "";
      this.liveInterimTranscript = "";
      this.audioBuffer = [];
      let settled = false;
      let isReady = false;

      const setupTimeout = setTimeout(() => {
        failSetup(new Error("Live transcription connection timed out"));
      }, 8000);

      const completeSetup = () => {
        if (settled) return;
        clearTimeout(setupTimeout);
        for (const chunk of this.audioBuffer) {
          this.liveClient?.sendAudio(chunk);
        }
        this.audioBuffer = [];
        isReady = true;
        settled = true;
        resolve();
      };

      const failSetup = (err: Error) => {
        if (settled) return;
        clearTimeout(setupTimeout);
        settled = true;
        this.pcmCapture?.stop();
        this.pcmCapture = null;
        this.liveClient?.disconnect();
        this.liveClient = null;
        reject(err);
      };

      const scheduleDebounce = () => {
        if (this.liveDebounce) {
          clearTimeout(this.liveDebounce);
          this.liveDebounce = setTimeout(() => this.finishLive?.(), 1500);
        }
      };

      const handleTurnComplete = () => {
        if (!this.liveDebounce) {
          this.liveDebounce = setTimeout(() => this.finishLive?.(), 1500);
        }
      };

      // Start capturing audio immediately — buffer chunks until WebSocket setup completes
      this.pcmCapture = new PcmCapture();
      this.pcmCapture.start((base64) => {
        if (this.liveClient && isReady) {
          this.liveClient.sendAudio(base64);
        } else {
          if (this.audioBuffer.length < VoiceInput.MAX_BUFFER_CHUNKS) {
            this.audioBuffer.push(base64);
          }
        }
      }, this.deviceId).catch((err) => {
        failSetup(err instanceof Error ? err : new Error(String(err)));
      });

      const isTranscribe = this.model.includes("transcribe");
      if (this.provider === "openrouter") {
        this.liveClient = new OpenRouterRealtimeClient(this.apiKey, this.model, {
          onSetupComplete: completeSetup,
          onInputTranscript: (text, isFinal) => {
            if (isFinal) {
              this.liveFinalTranscript = this.liveFinalTranscript
                ? `${this.liveFinalTranscript} ${text}`
                : text;
              this.liveInterimTranscript = "";
            } else {
              this.liveInterimTranscript += text;
            }
            this.liveTranscript = [this.liveFinalTranscript, this.liveInterimTranscript]
              .filter(Boolean)
              .join(" ");
            scheduleDebounce();
            this.onPartialTranscript?.(this.liveTranscript);
          },
          onTurnComplete: handleTurnComplete,
          onError: (error) => failSetup(new Error(error)),
          onClose: () => {
            this.liveClient = null;
          },
        });
      } else {
        this.liveClient = new GeminiLiveClient(
          this.apiKey,
          this.model,
          {
            onSetupComplete: completeSetup,
            onInputTranscript: (text) => {
              this.liveTranscript += text;
              scheduleDebounce();
              this.onPartialTranscript?.(this.liveTranscript);
            },
            onTurnComplete: handleTurnComplete,
            onError: (error) => failSetup(new Error(error)),
            onClose: () => {
              this.liveClient = null;
            },
          },
          isTranscribe ? { responseModalities: ["TEXT"] } : undefined,
        );
      }

      this.liveClient.connect();
    });
  }

  private stopLive(): Promise<string> {
    return new Promise((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        const transcript = this.liveTranscript.trim();
        this.finishLive = null;
        if (this.liveDebounce) {
          clearTimeout(this.liveDebounce);
          this.liveDebounce = null;
        }
        this.pcmCapture?.stop();
        this.pcmCapture = null;
        if (this.stopFallbackTimer) {
          clearTimeout(this.stopFallbackTimer);
          this.stopFallbackTimer = null;
        }
        if (this.disconnectTimer) {
          clearTimeout(this.disconnectTimer);
        }
        const clientToClose = this.liveClient;
        this.liveClient = null;
        this.disconnectTimer = setTimeout(() => {
          this.disconnectTimer = null;
          clientToClose?.disconnect();
        }, 500);
        resolve(transcript);
      };

      this.finishLive = finish;
      if (this.liveClient instanceof OpenRouterRealtimeClient) {
        this.liveClient.commitAudio();
      } else {
        const isTranscribe = this.model.includes("transcribe");
        if (isTranscribe) {
          this.liveClient?.sendAudioStreamEnd();
        }
        this.liveClient?.sendTurnComplete();
      }

      this.stopFallbackTimer = setTimeout(finish, 5000);
    });
  }
}

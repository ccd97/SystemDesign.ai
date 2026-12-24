import { GeminiLiveClient } from "../../../shared/lib/ai/GeminiLiveClient";
import {
  getRealtimeProtocol,
  OpenRouterRealtimeClient,
} from "../../../shared/lib/ai/OpenRouterRealtimeClient";
import { arrayBufferToBase64 } from "../../../shared/utils/utils";

export function testGeminiLiveModel(apiKey: string, model: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      client.disconnect();
      reject(new Error("Connection timed out"));
    }, 10_000);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      client.disconnect();
      if (err) reject(err);
      else resolve();
    };

    const client = new GeminiLiveClient(
      apiKey,
      model,
      {
        onSetupComplete: () => finish(),
        onError: (message) => finish(new Error(message)),
      },
      { responseModalities: ["TEXT"] },
    );
    client.connect();
  });
}

export function testOpenRouterRealtimeModel(apiKey: string, model: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let setupSeen = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const timeout = setTimeout(() => {
      finish(new Error("Connection timed out"));
    }, 10_000);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (settleTimer) clearTimeout(settleTimer);
      client.disconnect();
      if (err) reject(err);
      else resolve();
    };

    const client = new OpenRouterRealtimeClient(apiKey, model, {
      onSetupComplete: () => {
        setupSeen = true;
        const protocol = getRealtimeProtocol(model);
        if (protocol.requiresAudioProbe) {
          const probeBytes = protocol.chunkBytes ?? 3200;
          const silentPcm = arrayBufferToBase64(new ArrayBuffer(probeBytes));
          client.sendAudio(silentPcm);
          client.commitAudio();
        }
        settleTimer = setTimeout(() => finish(), 1500);
      },
      onTurnComplete: () => finish(),
      onClose: () =>
        finish(setupSeen ? undefined : new Error("Connection closed before session was ready")),
      onError: (message) => finish(new Error(message)),
    });
    client.connect();
  });
}

export function createSilentWavBlob(): Blob {
  const sampleRate = 16000;
  const numSamples = 1600; // 0.1s
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, numSamples * 2, true);
  return new Blob([buffer], { type: "audio/wav" });
}

import { arrayBufferToBase64 } from "../../utils/utils";

export const LIVE_SAMPLE_RATE = 16000;
export const PCM_SAMPLES_PER_CHUNK = (LIVE_SAMPLE_RATE * 3000) / 1000;

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return arrayBufferToBase64(buffer);
}

export function floatTo16BitPCM(float32: Float32Array): Int16Array {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return int16;
}

export async function decodeToPcm16(blob: Blob): Promise<Int16Array> {
  const ctx = new OfflineAudioContext(1, 1, LIVE_SAMPLE_RATE);
  const arrayBuffer = await blob.arrayBuffer();
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
  return floatTo16BitPCM(audioBuffer.getChannelData(0));
}

export function pcmToBase64(pcm: Int16Array): string {
  const buf = pcm.buffer as ArrayBuffer;
  return arrayBufferToBase64(buf.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
}

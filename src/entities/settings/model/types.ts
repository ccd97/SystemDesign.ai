import type { AIProvider } from "../../../shared/types";

export type { AIProvider };

export type Settings = {
  openRouterApiKey: string;
  geminiApiKey: string;
  audioModel: string;
  smartModel: string;
  fastModel: string;
  audioProvider: AIProvider;
  smartProvider: AIProvider;
  fastProvider: AIProvider;
  enableAudioRecording: boolean;
  enableAudioTranscription: boolean;
  enableJudge: boolean;
  enableQuestionGen: boolean;
  enableChatbot: boolean;
  audioDeviceId: string;
  dismissedUpdateVersion: string;
};

export const defaultSettings: Settings = {
  openRouterApiKey: "",
  geminiApiKey: "",
  audioModel: "gemini-3.5-transcribe-live",
  smartModel: "nvidia/nemotron-3.5-super-vl:free",
  fastModel: "google/gemini-3.1-flash-lite",
  audioProvider: "gemini",
  smartProvider: "openrouter",
  fastProvider: "openrouter",
  enableAudioRecording: true,
  enableAudioTranscription: true,
  enableJudge: true,
  enableQuestionGen: true,
  enableChatbot: true,
  audioDeviceId: "",
  dismissedUpdateVersion: "",
};
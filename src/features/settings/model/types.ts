import type { Settings } from "../../../entities/settings/model/types";

export type { AIProvider, Settings } from "../../../entities/settings/model/types";
export { defaultSettings } from "../../../entities/settings/model/types";

export type SettingsValidationError = {
  field: keyof Settings;
  message: string;
};

export function validateSettings(settings: Settings): SettingsValidationError[] {
  const errors: SettingsValidationError[] = [];
  const providers = [settings.smartProvider, settings.fastProvider, settings.audioProvider];
  const openRouterKey = settings.openRouterApiKey.trim();
  const geminiKey = settings.geminiApiKey.trim();

  if (providers.includes("openrouter") && !openRouterKey) {
    errors.push({
      field: "openRouterApiKey",
      message: "OpenRouter API key is required for the selected model(s)",
    });
  } else if (openRouterKey) {
    if (/\s/.test(openRouterKey)) {
      errors.push({
        field: "openRouterApiKey",
        message: "OpenRouter API key cannot contain spaces",
      });
    } else if (!/^sk-or-[a-zA-Z0-9_-]{16,}$/.test(openRouterKey)) {
      errors.push({
        field: "openRouterApiKey",
        message: "OpenRouter API key should start with \"sk-or-\"",
      });
    }
  }

  if (providers.includes("gemini") && !geminiKey) {
    errors.push({
      field: "geminiApiKey",
      message: "Gemini API key is required for the selected model(s)",
    });
  } else if (geminiKey) {
    if (/\s/.test(geminiKey)) {
      errors.push({
        field: "geminiApiKey",
        message: "Gemini API key cannot contain spaces",
      });
    } else if (geminiKey.length < 16) {
      errors.push({
        field: "geminiApiKey",
        message: "Gemini API key looks too short",
      });
    }
  }

  return errors;
}


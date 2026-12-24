import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  CloudDownload,
  Copy,
  Cpu,
  ExternalLink,
  Info,
  Loader2,
  MessageSquare,
  Mic,
  Play,
  RefreshCw,
  ToggleLeft,
  XCircle,
} from "lucide-react";
import appIcon from "../../../../media/icon.png";
import { ErrorBanner } from "../../../shared/components/ErrorBanner";
import { Button } from "../../../shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../shared/components/ui/dialog";
import { Input } from "../../../shared/components/ui/input";
import { Select } from "../../../shared/components/ui/select";
import { chatCompletion } from "../../../shared/lib/ai/chatCompletion";
import { transcribeViaOpenRouterAudioEndpoint } from "../../../shared/lib/ai/openRouterAudio";
import {
  GITHUB_REPO_URL,
  type UpdateCheckResult,
} from "../../../shared/lib/checkForUpdates";
import {
  createSilentWavBlob,
  testGeminiLiveModel,
  testOpenRouterRealtimeModel,
} from "../lib/testModel";
import type { AIProvider, Settings, SettingsValidationError } from "../model/types";
import { validateSettings } from "../model/types";
import { FeedbackTab } from "./FeedbackTab";

type SettingsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Settings;
  onUpdateSettings: (settings: Settings) => void;
  appVersion: string;
  updateInfo: UpdateCheckResult;
  onCheckForUpdates: () => void;
};

type SettingsTab = "features" | "models" | "audio" | "feedback" | "about";

const NAV_ITEMS: Array<{
  id: SettingsTab;
  label: string;
  description: string;
  icon: typeof ToggleLeft;
}> = [
  {
    id: "features",
    label: "Features",
    description: "Configure app capabilities.",
    icon: ToggleLeft,
  },
  {
    id: "models",
    label: "AI Models",
    description: "API keys and model configuration.",
    icon: Cpu,
  },
  {
    id: "audio",
    label: "Audio",
    description: "Configure audio input devices.",
    icon: Mic,
  },
  {
    id: "feedback",
    label: "Feedback",
    description: "Report a bug, request a feature, or share thoughts.",
    icon: MessageSquare,
  },
  {
    id: "about",
    label: "About",
    description: "Application information.",
    icon: Info,
  },
];

const FEATURE_TOGGLES: Array<{
  key: keyof Pick<
    Settings,
    | "enableAudioRecording"
    | "enableAudioTranscription"
    | "enableJudge"
    | "enableQuestionGen"
    | "enableChatbot"
  >;
  label: string;
  hint: string;
}> = [
  {
    key: "enableAudioRecording",
    label: "Audio Recording",
    hint: "Capture microphone audio during recorded sessions",
  },
  {
    key: "enableAudioTranscription",
    label: "Audio Transcription",
    hint: "Transcribe recorded audio",
  },
  {
    key: "enableJudge",
    label: "Judge",
    hint: "Evaluate recorded sessions with AI feedback",
  },
  {
    key: "enableQuestionGen",
    label: "Question Gen",
    hint: "Generate system design interview questions",
  },
  {
    key: "enableChatbot",
    label: "Chatbot",
    hint: "Ask follow-up questions to the AI interviewer",
  },
];

const MODEL_SLOTS: Array<{
  label: string;
  hint: string;
  modelKey: "audioModel" | "smartModel" | "fastModel";
  providerKey: "audioProvider" | "smartProvider" | "fastProvider";
  placeholders: Record<AIProvider, string>;
}> = [
  {
    label: "Audio transcription model",
    hint: "Used for audio → text transcription",
    modelKey: "audioModel",
    providerKey: "audioProvider",
    placeholders: {
      openrouter: "google/gemini-2.5-flash",
      gemini: "gemini-3.5-transcribe-live",
    },
  },
  {
    label: "Smart model (reasoning)",
    hint: "Used for judge evaluation",
    modelKey: "smartModel",
    providerKey: "smartProvider",
    placeholders: {
      openrouter: "nvidia/nemotron-3.5-super-vl:free",
      gemini: "gemini-2.5-pro",
    },
  },
  {
    label: "Fast model (quick tasks)",
    hint: "Used for question gen and chatbot",
    modelKey: "fastModel",
    providerKey: "fastProvider",
    placeholders: {
      openrouter: "google/gemini-3.1-flash-lite",
      gemini: "gemini-2.5-flash",
    },
  },
];

const METER_SEGMENTS = 24;
const RMS_NOISE_FLOOR = 0.02;
const RMS_CEILING = 0.35;

type ModelKey = "audioModel" | "smartModel" | "fastModel";

type ModelTestState =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok" }
  | { state: "error"; message: string; fullMessage: string };

const INITIAL_MODEL_TESTS: Record<ModelKey, ModelTestState> = {
  audioModel: { state: "idle" },
  smartModel: { state: "idle" },
  fastModel: { state: "idle" },
};

export function SettingsDialog({
  open,
  onOpenChange,
  settings,
  onUpdateSettings,
  appVersion,
  updateInfo,
  onCheckForUpdates,
}: SettingsDialogProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("features");
  const [form, setForm] = useState<Settings>(settings);
  const [errors, setErrors] = useState<SettingsValidationError[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [isRefreshingDevices, setIsRefreshingDevices] = useState(false);
  const [isTestingMic, setIsTestingMic] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState("");
  const [modelTests, setModelTests] = useState<Record<ModelKey, ModelTestState>>(INITIAL_MODEL_TESTS);
  const [copiedErrorKey, setCopiedErrorKey] = useState<ModelKey | null>(null);

  const loadAudioDevices = useCallback(async (requestPermission = false) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    if (requestPermission) {
      setIsRefreshingDevices(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        // Proceed with enumerating even if permission is denied
      } finally {
        setIsRefreshingDevices(false);
      }
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(devices.filter((device) => device.kind === "audioinput"));
    } catch {
      setAudioDevices([]);
    }
  }, []);

  const wasOpenRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestFormRef = useRef<Settings>(settings);
  const testRunIdRef = useRef<Record<ModelKey, number>>({
    audioModel: 0,
    smartModel: 0,
    fastModel: 0,
  });

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      onUpdateSettings(latestFormRef.current);
    }
  }, [onUpdateSettings]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setForm(settings);
      latestFormRef.current = settings;
      setErrors(validateSettings(settings));
      setModelTests(INITIAL_MODEL_TESTS);
      void loadAudioDevices();
    } else if (!open && wasOpenRef.current) {
      flushPendingSave();
      setIsTestingMic(false);
      setMicLevel(0);
      setMicError("");
    }
    wasOpenRef.current = open;
  }, [open, settings, loadAudioDevices, flushPendingSave]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        onUpdateSettings(latestFormRef.current);
      }
    };
  }, [onUpdateSettings]);

  useEffect(() => {
    if (!open || !isTestingMic) {
      setMicLevel(0);
      return;
    }

    let cancelled = false;
    let rafId: number | undefined;
    let stream: MediaStream | undefined;
    let audioCtx: AudioContext | undefined;
    let smoothedLevel = 0;

    setMicError("");

    async function startMeter() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicError("Microphone access is not available.");
        setIsTestingMic(false);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: form.audioDeviceId ? { deviceId: { ideal: form.audioDeviceId } } : true,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        void loadAudioDevices();

        audioCtx = new AudioContext();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);

        const buffer = new Uint8Array(analyser.fftSize);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(buffer);
          let sumSquares = 0;
          for (let i = 0; i < buffer.length; i++) {
            const sample = (buffer[i] - 128) / 128;
            sumSquares += sample * sample;
          }
          const rms = Math.sqrt(sumSquares / buffer.length);
          const normalized =
            rms <= RMS_NOISE_FLOOR
              ? 0
              : Math.min(1, (rms - RMS_NOISE_FLOOR) / (RMS_CEILING - RMS_NOISE_FLOOR));
          const target = Math.round(Math.pow(normalized, 0.7) * 100);
          smoothedLevel = target >= smoothedLevel ? target : Math.floor(smoothedLevel * 0.82);
          setMicLevel(smoothedLevel);
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        if (!cancelled) {
          setMicError(err instanceof Error ? err.message : "Could not access microphone.");
          setIsTestingMic(false);
        }
      }
    }

    void startMeter();

    return () => {
      cancelled = true;
      if (rafId !== undefined) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((track) => track.stop());
      if (audioCtx && audioCtx.state !== "closed") {
        void audioCtx.close();
      }
    };
  }, [open, isTestingMic, form.audioDeviceId, loadAudioDevices]);

  useEffect(() => {
    if (!open || !navigator.mediaDevices?.addEventListener) return;
    const handleDeviceChange = () => {
      void loadAudioDevices();
    };
    navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener("devicechange", handleDeviceChange);
    };
  }, [open, loadAudioDevices]);

  function getFieldError(field: keyof Settings): string | undefined {
    return errors.find((e) => e.field === field)?.message;
  }

  function patch<K extends keyof Settings>(key: K, value: Settings[K], immediate = false) {
    const next: Settings =
      key === "enableAudioRecording" && value === false
        ? { ...latestFormRef.current, enableAudioRecording: false, enableAudioTranscription: false }
        : { ...latestFormRef.current, [key]: value };
    latestFormRef.current = next;
    setForm(next);
    setErrors(validateSettings(next));
    if (immediate) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      onUpdateSettings(next);
    } else {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        onUpdateSettings(latestFormRef.current);
      }, 250);
    }
    if (key === "audioModel" || key === "audioProvider") {
      testRunIdRef.current.audioModel += 1;
      setModelTests((prev) => ({ ...prev, audioModel: { state: "idle" } }));
    } else if (key === "smartModel" || key === "smartProvider") {
      testRunIdRef.current.smartModel += 1;
      setModelTests((prev) => ({ ...prev, smartModel: { state: "idle" } }));
    } else if (key === "fastModel" || key === "fastProvider") {
      testRunIdRef.current.fastModel += 1;
      setModelTests((prev) => ({ ...prev, fastModel: { state: "idle" } }));
    }
  }

  async function handleTestModel(slot: (typeof MODEL_SLOTS)[number]) {
    const provider = form[slot.providerKey];
    const model = form[slot.modelKey].trim();
    const apiKey = (provider === "gemini" ? form.geminiApiKey : form.openRouterApiKey).trim();
    const providerLabel = provider === "gemini" ? "Gemini" : "OpenRouter";

    if (!apiKey) {
      const message = `Enter your ${providerLabel} API key first`;
      setModelTests((prev) => ({
        ...prev,
        [slot.modelKey]: { state: "error", message, fullMessage: message },
      }));
      return;
    }
    if (!model) {
      const message = "Enter a model ID first";
      setModelTests((prev) => ({
        ...prev,
        [slot.modelKey]: { state: "error", message, fullMessage: message },
      }));
      return;
    }

    const runId = ++testRunIdRef.current[slot.modelKey];
    setModelTests((prev) => ({ ...prev, [slot.modelKey]: { state: "testing" } }));
    try {
      if (slot.modelKey === "audioModel" && provider === "gemini" && model.includes("transcribe")) {
        await testGeminiLiveModel(apiKey, model);
      } else if (
        slot.modelKey === "audioModel" &&
        provider === "openrouter" &&
        /realtime/i.test(model)
      ) {
        await testOpenRouterRealtimeModel(apiKey, model);
      } else if (
        slot.modelKey === "audioModel" &&
        provider === "openrouter" &&
        /transcribe|whisper/i.test(model)
      ) {
        await transcribeViaOpenRouterAudioEndpoint(apiKey, model, createSilentWavBlob());
      } else {
        await chatCompletion(
          apiKey,
          model,
          [{ role: "user", content: "Reply with OK." }],
          { provider, maxTokens: 256, temperature: 0 },
        );
      }
      if (testRunIdRef.current[slot.modelKey] !== runId) return;
      setModelTests((prev) => ({ ...prev, [slot.modelKey]: { state: "ok" } }));
    } catch (err) {
      if (testRunIdRef.current[slot.modelKey] !== runId) return;
      const fullMessage = err instanceof Error ? err.message : String(err);
      const message = fullMessage.length > 90 ? `${fullMessage.slice(0, 90)}…` : fullMessage;
      setModelTests((prev) => ({
        ...prev,
        [slot.modelKey]: { state: "error", message, fullMessage },
      }));
    }
  }

  function handleCopyError(modelKey: ModelKey, text: string) {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedErrorKey(modelKey);
      setTimeout(() => {
        setCopiedErrorKey((prev) => (prev === modelKey ? null : prev));
      }, 1500);
    });
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const hasModelErrors = errors.some(
    (e) => e.field === "openRouterApiKey" || e.field === "geminiApiKey",
  );
  const litSegments = Math.round((micLevel / 100) * METER_SEGMENTS);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="settings-dialog" showClose>
        <div className="settings-layout">
          <nav className="settings-sidebar" aria-label="Settings sections">
            <div className="settings-sidebar-title">Settings</div>
            <div className="settings-nav-list">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === activeTab;
                const showErrorDot = item.id === "models" && hasModelErrors;
                return (
                  <div key={item.id}>
                    {item.id === "feedback" && <div className="settings-nav-divider" role="separator" />}
                    <button
                      type="button"
                      className={`settings-nav-item ${isActive ? "settings-nav-item--active" : ""}`}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => setActiveTab(item.id)}
                    >
                      <Icon size={15} />
                      <span>{item.label}</span>
                      {showErrorDot && <span className="settings-nav-error-dot" aria-label="Has error" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </nav>

          <div className="settings-main">
            <header className="settings-header">
              <DialogTitle>{activeNav.label}</DialogTitle>
              <DialogDescription>{activeNav.description}</DialogDescription>
            </header>

            <div className="settings-content">
              {activeTab === "models" && (
                <div className="settings-pane">
                  {errors.length > 0 && (
                    <ErrorBanner
                      message={
                        errors.length === 1
                          ? errors[0].message
                          : "Please resolve the highlighted field errors below."
                      }
                    />
                  )}

                  <div className="settings-group">
                    <div className="settings-group-header">
                      <span className="settings-group-label">API Keys</span>
                      <button
                        type="button"
                        className="settings-inline-link"
                        onClick={() =>
                          void window.appAPI.openExternal(
                            "https://github.com/ccd97/SystemDesign.ai/blob/main/docs/API_SETUP.md",
                          )
                        }
                      >
                        Setup guide
                        <ExternalLink size={11} />
                      </button>
                    </div>
                    <div className="settings-field">
                      <label htmlFor="settings-openrouter-key">OpenRouter API Key</label>
                      <Input
                        id="settings-openrouter-key"
                        type="password"
                        placeholder="sk-or-..."
                        value={form.openRouterApiKey}
                        onChange={(e) => patch("openRouterApiKey", e.target.value)}
                        className={getFieldError("openRouterApiKey") ? "input--error" : ""}
                      />
                      {getFieldError("openRouterApiKey") && (
                        <span className="settings-field-error">
                          {getFieldError("openRouterApiKey")}
                        </span>
                      )}
                      <span className="settings-field-hint">
                        Used for models set to OpenRouter
                      </span>
                    </div>
                    <div className="settings-field">
                      <label htmlFor="settings-gemini-key">Gemini API Key</label>
                      <Input
                        id="settings-gemini-key"
                        type="password"
                        placeholder="Paste your Gemini API key"
                        value={form.geminiApiKey}
                        onChange={(e) => patch("geminiApiKey", e.target.value)}
                        className={getFieldError("geminiApiKey") ? "input--error" : ""}
                      />
                      {getFieldError("geminiApiKey") && (
                        <span className="settings-field-error">
                          {getFieldError("geminiApiKey")}
                        </span>
                      )}
                      <span className="settings-field-hint">
                        Used for models set to Gemini
                      </span>
                    </div>
                  </div>

                  <div className="settings-group">
                    <div className="settings-group-label">Models</div>
                    {MODEL_SLOTS.map((slot) => {
                      const provider = form[slot.providerKey];
                      const test = modelTests[slot.modelKey];
                      return (
                        <div key={slot.modelKey} className="settings-field">
                          <div className="settings-field-label-row">
                            <label htmlFor={`settings-${slot.modelKey}`}>{slot.label}</label>
                            <button
                              type="button"
                              className={`settings-test-link ${
                                test.state === "ok"
                                  ? "settings-test-link--ok"
                                  : test.state === "error"
                                    ? "settings-test-link--error"
                                    : ""
                              }`}
                              disabled={test.state === "testing"}
                              onClick={() => void handleTestModel(slot)}
                              title={test.state === "error" ? test.message : `Test ${slot.label}`}
                            >
                              {test.state === "testing" && (
                                <>
                                  <Loader2 size={11} className="settings-spin" />
                                  <span>Testing…</span>
                                </>
                              )}
                              {test.state === "ok" && (
                                <>
                                  <CheckCircle2 size={11} />
                                  <span>OK</span>
                                </>
                              )}
                              {test.state === "error" && (
                                <>
                                  <XCircle size={11} />
                                  <span>Retry</span>
                                </>
                              )}
                              {test.state === "idle" && (
                                <>
                                  <Play size={10} />
                                  <span>Test</span>
                                </>
                              )}
                            </button>
                          </div>
                          {test.state === "error" && (
                            <div className="settings-error-row">
                              <button
                                type="button"
                                className="settings-copy-error-btn"
                                title={copiedErrorKey === slot.modelKey ? "Copied" : "Copy full error"}
                                aria-label={copiedErrorKey === slot.modelKey ? "Copied" : "Copy full error"}
                                onClick={() => handleCopyError(slot.modelKey, test.fullMessage)}
                              >
                                {copiedErrorKey === slot.modelKey ? (
                                  <Check size={12} />
                                ) : (
                                  <Copy size={12} />
                                )}
                              </button>
                              <span className="settings-field-error">{test.message}</span>
                            </div>
                          )}
                          <div className="settings-joined-input">
                            <Select
                              className="settings-joined-select-wrap"
                              triggerClassName="settings-joined-select-trigger"
                              ariaLabel={`${slot.label} provider`}
                              value={provider}
                              options={[
                                { value: "openrouter", label: "OpenRouter" },
                                { value: "gemini", label: "Gemini" },
                              ]}
                              onChange={(val) =>
                                patch(slot.providerKey, val as AIProvider, true)
                              }
                            />
                            <input
                              id={`settings-${slot.modelKey}`}
                              type="text"
                              className="settings-joined-field"
                              value={form[slot.modelKey]}
                              placeholder={slot.placeholders[provider]}
                              onChange={(e) => patch(slot.modelKey, e.target.value)}
                            />
                          </div>
                          <span className="settings-field-hint">{slot.hint}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeTab === "audio" && (
                <div className="settings-pane">
                  <div className="settings-audio-card">
                    <div className="settings-audio-section">
                      <label htmlFor="settings-audio-device" className="settings-audio-label">
                        Microphone
                      </label>
                      <div className="settings-select-row">
                        <Select
                          id="settings-audio-device"
                          className="settings-device-select"
                          ariaLabel="Microphone"
                          value={form.audioDeviceId}
                          options={[
                            { value: "", label: "System default" },
                            ...audioDevices.map((device, index) => ({
                              value: device.deviceId,
                              label: device.label || `Microphone ${index + 1}`,
                            })),
                            ...(form.audioDeviceId &&
                            !audioDevices.some((device) => device.deviceId === form.audioDeviceId)
                              ? [
                                  {
                                    value: form.audioDeviceId,
                                    label: "Saved microphone (disconnected)",
                                  },
                                ]
                              : []),
                          ]}
                          onChange={(val) => patch("audioDeviceId", val, true)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="settings-refresh-btn"
                          title="Refresh microphones"
                          aria-label="Refresh microphones"
                          disabled={isRefreshingDevices}
                          onClick={() => void loadAudioDevices(true)}
                        >
                          <RefreshCw size={14} className={isRefreshingDevices ? "settings-spin" : ""} />
                        </Button>
                      </div>
                    </div>

                    <div className="settings-audio-meter-row">
                      <button
                        type="button"
                        className={`settings-mic-toggle ${isTestingMic ? "settings-mic-toggle--active" : ""}`}
                        aria-pressed={isTestingMic}
                        onClick={() => setIsTestingMic((prev) => !prev)}
                      >
                        <Mic size={13} />
                        <span>{isTestingMic ? "Stop" : "Test"}</span>
                      </button>
                      <div
                        className="settings-mic-meter"
                        role="meter"
                        aria-label="Microphone input level"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={micLevel}
                      >
                        {Array.from({ length: METER_SEGMENTS }, (_, index) => {
                          const isLit = isTestingMic && index < litSegments;
                          return (
                            <span
                              key={index}
                              className={`settings-mic-segment ${isLit ? "settings-mic-segment--lit" : ""}`}
                              data-peak={index >= METER_SEGMENTS - 4 ? "true" : undefined}
                            />
                          );
                        })}
                      </div>
                      <span className="settings-mic-readout">
                        {isTestingMic ? `${micLevel}%` : "Off"}
                      </span>
                    </div>
                    {micError && (
                      <div className="settings-audio-error">
                        <span className="settings-field-error">{micError}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === "features" && (
                <div className="settings-pane">
                  <div className="settings-switch-list">
                    {FEATURE_TOGGLES.map((feature) => {
                      const isTranscription = feature.key === "enableAudioTranscription";
                      const disabled = isTranscription && !form.enableAudioRecording;
                      const enabled = disabled ? false : form[feature.key];
                      return (
                        <button
                          key={feature.key}
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          disabled={disabled}
                          className={`settings-switch-row ${enabled ? "settings-switch-row--on" : ""} ${disabled ? "settings-switch-row--disabled" : ""}`}
                          onClick={() => patch(feature.key, !enabled, true)}
                        >
                          <div className="settings-switch-text">
                            <span className="settings-switch-label">{feature.label}</span>
                            <span className="settings-switch-hint">{feature.hint}</span>
                          </div>
                          <span className="settings-switch-track" aria-hidden="true">
                            <span className="settings-switch-thumb" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeTab === "feedback" && (
                <FeedbackTab appVersion={appVersion} form={form} />
              )}

              {activeTab === "about" && (
                <div className="settings-pane">
                  <div className="settings-about-hero">
                    <img src={appIcon} alt="SystemDesign.ai icon" className="settings-about-icon" />
                    <div className="settings-about-name-row">
                      <span className="settings-about-name">SystemDesign.ai</span>
                      <span className="settings-about-version">
                        v{appVersion || "1.1.0"}
                      </span>
                    </div>
                    <p className="settings-about-tagline">
                      Practice system design interviews with AI.
                    </p>
                  </div>

                  <div className="settings-about-list">
                    <div className="settings-about-row">
                      <span className="settings-about-key">Author</span>
                      <span className="settings-about-value">Cyprien Dcunha</span>
                    </div>
                    <div className="settings-about-row">
                      <span className="settings-about-key">License</span>
                      <button
                        type="button"
                        className="settings-about-link"
                        onClick={() =>
                          void window.appAPI.openExternal(
                            "https://github.com/ccd97/SystemDesign.ai/blob/main/LICENSE",
                          )
                        }
                      >
                        <span>MITNCAI-1.1</span>
                        <ExternalLink size={12} />
                      </button>
                    </div>
                    <div className="settings-about-row">
                      <span className="settings-about-key">Repository</span>
                      <button
                        type="button"
                        className="settings-about-link"
                        onClick={() => void window.appAPI.openExternal(GITHUB_REPO_URL)}
                      >
                        <span>ccd97/SystemDesign.ai</span>
                        <ExternalLink size={12} />
                      </button>
                    </div>
                  </div>

                  <div className="settings-update-card">
                    <div className="settings-update-info">
                      <span className="settings-update-title">Updates</span>
                      <span className="settings-update-status">
                        {updateInfo.status === "checking" && "Checking GitHub for updates..."}
                        {updateInfo.status === "idle" && "Check GitHub for the latest release."}
                        {updateInfo.status === "up-to-date" &&
                          `You're up to date (v${updateInfo.currentVersion}).`}
                        {updateInfo.status === "update-available" &&
                          `New version available: v${updateInfo.latestVersion}.`}
                        {updateInfo.status === "error" && `Update check failed: ${updateInfo.error}`}
                      </span>
                    </div>
                    <div className="settings-update-actions">
                      {updateInfo.status === "update-available" ? (
                        <Button
                          type="button"
                          onClick={() => void window.appAPI.openExternal(updateInfo.releaseUrl)}
                        >
                          <CloudDownload size={14} />
                          Download v{updateInfo.latestVersion}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={updateInfo.status === "checking"}
                          onClick={onCheckForUpdates}
                        >
                          <RefreshCw
                            size={14}
                            className={updateInfo.status === "checking" ? "settings-spin" : ""}
                          />
                          {updateInfo.status === "checking" ? "Checking..." : "Check for Updates"}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

import type { AIProvider } from "../../../shared/types";
import { fetchWithTimeout } from "../../../shared/utils/utils";

const FEEDBACK_ENDPOINT = "https://cyprien.in/api/message";

export type FeedbackTopic = "Bug report" | "Feature request" | "General feedback";

type FeedbackModelInfo = {
  smartProvider: AIProvider;
  smartModel: string;
  fastProvider: AIProvider;
  fastModel: string;
  audioProvider: AIProvider;
  audioModel: string;
};

type FeedbackPayload = {
  name: string;
  email: string;
  topic: FeedbackTopic;
  message: string;
  appVersion?: string;
  includeSystemDetails?: boolean;
  models?: FeedbackModelInfo;
};

function formatTimestampWithTimezone(): string {
  const now = new Date();
  const offsetMin = -now.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  const pad = (n: number) => String(n).padStart(2, "0");
  const local = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}${sign}${hh}:${mm}`;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return tz ? `${local} (${tz})` : local;
}

async function getSystemDetails(
  appVersion?: string,
  models?: FeedbackModelInfo,
): Promise<string> {
  const lines = [`App: SystemDesign.ai${appVersion ? ` v${appVersion}` : ""}`];

  try {
    const info = await window.appAPI.getSystemInfo();
    lines.push(`OS: ${info.platform} ${info.release} (${info.arch})`);
  } catch {
    if (typeof navigator !== "undefined" && navigator.platform) {
      lines.push(`OS: ${navigator.platform}`);
    }
  }

  if (typeof navigator !== "undefined") {
    const electronMatch = navigator.userAgent.match(/Electron\/([\d.]+)/);
    if (electronMatch) lines.push(`Electron: ${electronMatch[1]}`);
    const chromeMatch = navigator.userAgent.match(/Chrome\/([\d.]+)/);
    if (chromeMatch) lines.push(`Chromium: ${chromeMatch[1]}`);
  }

  if (typeof window !== "undefined") {
    lines.push(`Window: ${window.innerWidth}×${window.innerHeight}`);
  }

  lines.push(`Time: ${formatTimestampWithTimezone()}`);

  if (models) {
    lines.push(`Smart: ${models.smartProvider} / ${models.smartModel}`);
    lines.push(`Fast: ${models.fastProvider} / ${models.fastModel}`);
    lines.push(`Audio: ${models.audioProvider} / ${models.audioModel}`);
  }

  return `\n\n---\n${lines.join("\n")}`;
}

export async function sendFeedback(
  payload: FeedbackPayload,
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const name = payload.name.trim();
  const email = payload.email.trim();
  const message = payload.message.trim();

  if (!name) return { ok: false, message: "Please enter your name." };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: "Please enter a valid email address." };
  }
  if (!message) return { ok: false, message: "Please enter your feedback message." };

  const suffix = payload.includeSystemDetails
    ? await getSystemDetails(payload.appVersion, payload.models)
    : payload.appVersion
      ? `\n\n---\nApp: SystemDesign.ai v${payload.appVersion}`
      : "";
  const maxBodyLen = Math.max(0, 4000 - suffix.length);
  const fullMessage = `${message.slice(0, maxBodyLen)}${suffix}`;

  try {
    const response = await fetchWithTimeout(
      FEEDBACK_ENDPOINT,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          senderType: "SystemDesign.ai",
          name: name.slice(0, 100),
          email: email.slice(0, 254),
          topic: payload.topic,
          _subject: `[SystemDesign.ai] ${payload.topic} from ${name}`.slice(0, 160),
          message: fullMessage,
        }),
      },
      20_000,
      "Feedback request timed out. Please try again.",
    );

    const data = (await response.json().catch(() => null)) as {
      success?: boolean;
      message?: string;
    } | null;

    if (response.status === 429) {
      return {
        ok: false,
        message:
          data?.message || "Rate limit exceeded. Please wait a minute before sending again.",
      };
    }

    if (!response.ok || !data?.success) {
      return {
        ok: false,
        message: data?.message || `Could not send feedback (HTTP ${response.status}).`,
      };
    }

    return { ok: true, message: "Feedback sent — thank you!" };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Could not reach feedback server.",
    };
  }
}

import { fetchWithTimeout } from "../utils/utils";

export const GITHUB_REPO_URL = "https://github.com/ccd97/SystemDesign.ai";
const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
const GITHUB_LATEST_API_URL =
  "https://api.github.com/repos/ccd97/SystemDesign.ai/releases/latest";

export type UpdateCheckResult =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up-to-date"; currentVersion: string; latestVersion: string }
  | {
      status: "update-available";
      currentVersion: string;
      latestVersion: string;
      releaseUrl: string;
    }
  | { status: "error"; currentVersion: string; error: string };

function normalizeVersion(version: string): number[] {
  return version
    .trim()
    .replace(/^v/i, "")
    .split("-")[0]
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);
}

function isNewerVersion(latest: string, current: string): boolean {
  const a = normalizeVersion(latest);
  const b = normalizeVersion(current);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

function isSafeRepoUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "github.com" &&
      (parsed.pathname === "/ccd97/SystemDesign.ai" ||
        parsed.pathname.startsWith("/ccd97/SystemDesign.ai/"))
    );
  } catch {
    return false;
  }
}

export async function checkForUpdates(currentVersion: string): Promise<UpdateCheckResult> {
  try {
    const response = await fetchWithTimeout(
      GITHUB_LATEST_API_URL,
      {
        headers: {
          Accept: "application/vnd.github+json",
        },
      },
      15_000,
      "Update check timed out",
    );
    if (response.status === 404) {
      return { status: "up-to-date", currentVersion, latestVersion: currentVersion };
    }
    if (!response.ok) {
      return {
        status: "error",
        currentVersion,
        error: `GitHub returned HTTP ${response.status}`,
      };
    }

    const data = (await response.json()) as { tag_name?: string; html_url?: string };
    const rawTag = data.tag_name?.trim();
    if (!rawTag) {
      return { status: "up-to-date", currentVersion, latestVersion: currentVersion };
    }

    const latestVersion = rawTag.replace(/^v/i, "");
    const releaseUrl = isSafeRepoUrl(data.html_url)
      ? data.html_url
      : `${GITHUB_RELEASES_URL}/latest`;

    if (isNewerVersion(latestVersion, currentVersion)) {
      return { status: "update-available", currentVersion, latestVersion, releaseUrl };
    }
    return { status: "up-to-date", currentVersion, latestVersion };
  } catch (err) {
    return {
      status: "error",
      currentVersion,
      error: err instanceof Error ? err.message : "Could not reach GitHub",
    };
  }
}

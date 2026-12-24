import { useState } from "react";
import { Bug, CheckCircle2, Loader2, MessageSquare, Send, Sparkles } from "lucide-react";
import { Button } from "../../../shared/components/ui/button";
import { Input } from "../../../shared/components/ui/input";
import type { Settings } from "../model/types";
import { sendFeedback, type FeedbackTopic } from "../api/sendFeedback";

const FEEDBACK_TOPICS: Array<{
  value: FeedbackTopic;
  label: string;
  placeholder: string;
  icon: typeof Bug;
}> = [
  {
    value: "Bug report",
    label: "Bug report",
    placeholder: "What happened? Steps to reproduce help a lot...",
    icon: Bug,
  },
  {
    value: "Feature request",
    label: "Feature request",
    placeholder: "What would you love to see? How would it help?",
    icon: Sparkles,
  },
  {
    value: "General feedback",
    label: "General",
    placeholder: "Share what you like, dislike, or ideas for improvement...",
    icon: MessageSquare,
  },
];

type FeedbackTabProps = {
  appVersion: string;
  form: Settings;
};

export function FeedbackTab({ appVersion, form }: FeedbackTabProps) {
  const [feedbackName, setFeedbackName] = useState("");
  const [feedbackEmail, setFeedbackEmail] = useState("");
  const [feedbackTopic, setFeedbackTopic] = useState<FeedbackTopic>("Bug report");
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [includeSystemDetails, setIncludeSystemDetails] = useState(true);
  const [feedbackStatus, setFeedbackStatus] = useState<
    | { state: "idle" }
    | { state: "sending" }
    | { state: "sent"; message: string }
    | { state: "error"; message: string }
  >({ state: "idle" });

  async function handleSendFeedback() {
    setFeedbackStatus({ state: "sending" });
    const result = await sendFeedback({
      name: feedbackName,
      email: feedbackEmail,
      topic: feedbackTopic,
      message: feedbackMessage,
      appVersion,
      includeSystemDetails,
      models: {
        smartProvider: form.smartProvider,
        smartModel: form.smartModel,
        fastProvider: form.fastProvider,
        fastModel: form.fastModel,
        audioProvider: form.audioProvider,
        audioModel: form.audioModel,
      },
    });
    if (result.ok) {
      setFeedbackStatus({ state: "sent", message: result.message });
      setFeedbackMessage("");
    } else {
      setFeedbackStatus({ state: "error", message: result.message });
    }
  }

  return (
    <div className="settings-pane">
      {feedbackStatus.state === "sent" ? (
        <div className="settings-feedback-sent">
          <div className="settings-feedback-sent-icon">
            <CheckCircle2 size={26} />
          </div>
          <div className="settings-feedback-sent-title">Thanks for your feedback!</div>
          <p className="settings-feedback-sent-desc">
            Your message has been sent. We really appreciate you helping improve SystemDesign.ai.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setFeedbackStatus({ state: "idle" })}
          >
            Send another
          </Button>
        </div>
      ) : (
        <div className="settings-group">
          <div className="settings-field">
            <span>What&apos;s this about?</span>
            <div className="settings-topic-grid" role="group" aria-label="Feedback type">
              {FEEDBACK_TOPICS.map((topic) => {
                const Icon = topic.icon;
                const isActive = feedbackTopic === topic.value;
                return (
                  <button
                    key={topic.value}
                    type="button"
                    aria-pressed={isActive}
                    className={`settings-topic-chip ${isActive ? "settings-topic-chip--active" : ""}`}
                    onClick={() => setFeedbackTopic(topic.value)}
                  >
                    <Icon size={14} />
                    <span>{topic.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="settings-feedback-row">
            <div className="settings-field">
              <label htmlFor="settings-feedback-name">Name</label>
              <Input
                id="settings-feedback-name"
                placeholder="Your name"
                maxLength={100}
                value={feedbackName}
                onChange={(e) => {
                  setFeedbackName(e.target.value);
                  if (feedbackStatus.state === "error") {
                    setFeedbackStatus({ state: "idle" });
                  }
                }}
              />
            </div>
            <div className="settings-field">
              <label htmlFor="settings-feedback-email">Email</label>
              <Input
                id="settings-feedback-email"
                type="email"
                placeholder="you@example.com"
                maxLength={254}
                value={feedbackEmail}
                onChange={(e) => {
                  setFeedbackEmail(e.target.value);
                  if (feedbackStatus.state === "error") {
                    setFeedbackStatus({ state: "idle" });
                  }
                }}
              />
            </div>
          </div>

          <div className="settings-field">
            <div className="settings-field-label-row">
              <label htmlFor="settings-feedback-message">Message</label>
              <span
                className={`settings-feedback-counter ${
                  feedbackMessage.length > 3600 ? "settings-feedback-counter--warn" : ""
                }`}
              >
                {feedbackMessage.length}/4000
              </span>
            </div>
            <textarea
              id="settings-feedback-message"
              className="settings-feedback-textarea"
              placeholder={FEEDBACK_TOPICS.find((t) => t.value === feedbackTopic)?.placeholder}
              maxLength={4000}
              rows={5}
              value={feedbackMessage}
              onChange={(e) => {
                setFeedbackMessage(e.target.value);
                if (feedbackStatus.state === "error") {
                  setFeedbackStatus({ state: "idle" });
                }
              }}
            />
          </div>

          <div className="settings-feedback-actions">
            <div className="settings-feedback-meta">
              <label className="settings-feedback-checkbox">
                <input
                  type="checkbox"
                  checked={includeSystemDetails}
                  onChange={(e) => setIncludeSystemDetails(e.target.checked)}
                />
                <span>Include system details</span>
              </label>
              {feedbackStatus.state === "error" && (
                <span className="settings-field-error">{feedbackStatus.message}</span>
              )}
            </div>
            <Button
              type="button"
              className="settings-feedback-send-btn"
              disabled={feedbackStatus.state === "sending"}
              onClick={() => void handleSendFeedback()}
            >
              {feedbackStatus.state === "sending" ? (
                <>
                  <Loader2 size={14} className="settings-spin" />
                  Sending…
                </>
              ) : (
                <>
                  <Send size={14} />
                  Send Feedback
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

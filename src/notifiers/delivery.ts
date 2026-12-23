/**
 * G-17: what a notifier actually did with a message. `skipped` means the channel
 * is not configured and nothing left the process; `sent` means the transport
 * accepted it. A transport error is not an outcome: notifiers still throw, and
 * the orchestrator records it as `failed`.
 */
export type DeliveryOutcome = 'sent' | 'skipped';

export interface ChannelResult {
  outcome: DeliveryOutcome | 'failed';
  /** Present when outcome is `failed`. */
  error?: string;
}

export type DeliveryReport = Record<string, ChannelResult>;

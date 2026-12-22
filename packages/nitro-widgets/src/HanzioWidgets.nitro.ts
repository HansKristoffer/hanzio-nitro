import { Android, iOS, type HybridObject } from 'nitro-core';

export * from '#nitro/HanzioWidgets';

export interface StartLiveActivityInput {
  kind: string;
  title: string;
  subtitle: string;
  status: string;
  /** Unix timestamp in ms, or 0 if unset. */
  startsAtEpochMs: number;
  /** Unix timestamp in ms, or 0 if unset. */
  endsAtEpochMs: number;
  /** Progress between 0 and 1, or -1 if indeterminate. */
  progress: number;
  /** Arbitrary app-defined JSON string readable by the SwiftUI Widget Extension. */
  payloadJson: string;
  /** Request an APNs push token for remote Live Activity updates. */
  enablePushToken: boolean;
}

/** A field that is left out keeps its current value. */
export interface LiveActivityStateInput {
  subtitle?: string;
  status?: string;
  /** Unix timestamp in ms, or 0 to clear it. */
  startsAtEpochMs?: number;
  /** Unix timestamp in ms, or 0 to clear it. */
  endsAtEpochMs?: number;
  /** Progress between 0 and 1, or -1 to make it indeterminate. */
  progress?: number;
  payloadJson?: string;
  /** Unix timestamp in ms when iOS should mark the activity stale, or 0 for never. */
  staleAtEpochMs?: number;
}

export interface LiveActivityHandle {
  id: string;
  pushToken: string;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioWidgets' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioWidgets' } })
export declare class HanzioWidgets extends HybridObject {
  public constructor();

  // Shared App Group storage for Home Screen / Lock Screen widgets
  setWidgetItem(suiteName: string, key: string, value: string): void;
  getWidgetItem(suiteName: string, key: string): string | undefined;
  removeWidgetItem(suiteName: string, key: string): void;
  reloadAllTimelines(): void;
  reloadTimelines(ofKind: string): void;
  /** Publishes JSON off the main thread, deduplicating identical payloads to protect WidgetKit's daily budget. */
  publishWidgetSnapshot(suiteName: string, key: string, kind: string, json: string): void;
  /** Whether the user has at least one widget of `kind` installed on their Home/Lock Screen. */
  hasInstalledWidget(kind: string): Promise<boolean>;

  // Generic ActivityKit Live Activities & Dynamic Island
  isLiveActivitySupported(): boolean;
  startLiveActivity(input: StartLiveActivityInput): Promise<LiveActivityHandle>;
  updateLiveActivity(activityId: string, state: LiveActivityStateInput): Promise<boolean>;
  endLiveActivity(activityId: string, dismissalPolicy: string): Promise<boolean>;
  endAllLiveActivities(): Promise<void>;
  dismissEndedLiveActivities(): void;
  listActiveLiveActivityIds(): string[];
  setPushTokenListener(callback?: (activityId: string, token: string) => void): void;
  setPushToStartTokenListener(callback?: (token: string) => void): void;
}

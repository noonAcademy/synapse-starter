import { type LoadState, useJson } from './useJson';

// A column of this view with a verified metric in Citadel's Metrics Hub (server/metricsHub.ts).
export interface VerifiedColumn {
  column: string;
  metric: string;
  url: string; // the metric's card in the Metrics Hub
}

// Mirrors server/reads.ts ReadResult (served by the public /api/views/:name).
export interface ViewData {
  name: string;
  title: string;
  description: string;
  columns: string[];
  rows: Record<string, unknown>[];
  truncated: boolean;
  dataAsOf: string | null;
  configured: boolean;
  error: string | null;
  // Optional so a page keeps working against a server from before kit 2026.12.16.
  verified?: VerifiedColumn[];
  // Columns that don't match their verified metric, and columns not verified yet. Optional for the
  // same reason (kit 2026.12.24).
  notAligned?: VerifiedColumn[];
  notVerified?: string[];
}

// The data-IN primitive. Loads a baked view's rows so you can render them ANY way you like — a
// table, a chart, a leaderboard, a game board. `ViewBlock` is the ready-made table built on top of
// this; reach for the hook directly whenever you want your own UI. Returns the same loading / error
// / ready shape as the rest of the app (see useJson).
export function useView(name: string): LoadState<ViewData> {
  return useJson<ViewData>(`/api/views/${name}`);
}

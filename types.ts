/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export enum FitLevel {
  TOP = 'Top',
  HIGH = 'High',
  MEDIUM = 'Medium',
  LOW = 'Low',
}

export enum Tier {
  A = 'A',
  B = 'B',
  NONE = '-',
}

export interface Job {
  id: string;
  title: string;
  company: string;
  city: string;
  country: string;
  summary: string;
  url: string;
  fit: FitLevel;
  tier: Tier;
  workType: 'Remote' | 'Hybrid' | 'On-site';
  dateReceived: string;
  hasDocs?: boolean;
}

export interface ScanSummary {
  timestamp: string;
  newRoles: number;
  breakdown: {
    [key in FitLevel]: number;
  };
}

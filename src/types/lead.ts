export type DepthMode = 'quick' | 'deep' | 'exhaustive';

export type RequiredField = 'website' | 'phone' | 'email' | 'address';

export type VerificationStatus = 'Verified' | 'Partial' | 'Needs Review';

export type JobStatus =
  | 'idle'
  | 'planning'
  | 'discovering'
  | 'enriching'
  | 'packaging'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'error';

export type PipelineStage = 1 | 2 | 3 | 4;

export interface SourceCitation {
  url: string;
  title?: string;
  sourceType?: 'google_search' | 'google_maps' | 'openstreetmap' | 'website';
}

export interface LeadRecord {
  id: string;
  name: string;
  category: string;
  area: string;
  website: string;
  phone: string;
  email: string;
  address: string;
  verificationStatus: VerificationStatus;
  sourceUrl: string;
  citations?: SourceCitation[];
  enriched?: boolean;
  isReEnriching?: boolean;
  lat?: number;
  lng?: number;
  placeId?: string;
}

export interface SubQueryItem {
  id: string;
  query: string;
  focusLabel: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  resultsCount: number;
  duplicatesSkipped: number;
  error?: string;
}

export interface QueryPlan {
  entityType: string;
  targetGeography: string;
  coordinates?: {
    latitude: number;
    longitude: number;
  };
  reasoningSummary: string;
  subQueries: Array<{
    query: string;
    focusLabel: string;
  }>;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  stage: PipelineStage;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
  detail?: string;
}

export interface JobStats {
  totalUnique: number;
  phonesCollected: number;
  emailsCollected: number;
  websitesCollected: number;
  subQueriesCompleted: number;
  subQueriesTotal: number;
  duplicatesSkipped: number;
}

export interface ResearchJob {
  id: string;
  query: string;
  depth: DepthMode;
  requiredFields: RequiredField[];
  status: JobStatus;
  currentStage: PipelineStage;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  entityType?: string;
  targetGeography?: string;
  coordinates?: {
    latitude: number;
    longitude: number;
  };
  reasoningSummary?: string;
  subQueries: SubQueryItem[];
  leads: LeadRecord[];
  logs: ActivityLogEntry[];
  stats: JobStats;
  errorMessage?: string;
}

export type TableFilterMode =
  | 'all'
  | 'has_email'
  | 'has_phone'
  | 'verified_only'
  | 'missing_email';

export type NormalizedContest = {
  id?: string;
  externalId: string;
  source: string;
  organ: string;
  title: string;
  summary?: string;
  url: string;
  fingerprint: string;
  publishedAt: Date;
  discoveredAt: Date;
};

export type PersistedContest = NormalizedContest & {
  id: string;
};

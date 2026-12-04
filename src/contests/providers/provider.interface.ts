import type { NormalizedContest } from "../contest.types.js";

export interface ContestProvider {
  name: string;
  fetchContests(): Promise<NormalizedContest[]>;
}

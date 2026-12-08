import type { PrizeTier, SixNumbers } from "./rules";

export interface DrawPrize {
  tier: PrizeTier;
  unitPrizeHkd: number | null;
  winningUnits: number | null;
}

interface DrawIdentity {
  id: string;
  drawNo: string;
  drawDate: string;
  isSnowball: boolean;
  snowballCode: string | null;
  snowballName: string | null;
}

export interface Draw extends DrawIdentity {
  numbers: SixNumbers;
  specialNumber: number;
  turnoverHkd: number | null;
  prizes: DrawPrize[];
}

export interface ScheduledDraw extends DrawIdentity {
  drawAt: string;
  drawTimeSource: "published" | "usual-time";
  salesCloseAt: string | null;
  estimatedFirstPrizeHkd: number | null;
  jackpotHkd: number | null;
}

export interface MarkSixSnapshot {
  meta: {
    lastScrapeAt: string;
    source: string;
  };
  draws: Draw[];
  schedule: ScheduledDraw[];
}

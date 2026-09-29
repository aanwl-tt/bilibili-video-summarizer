export interface SubtitleSegment {
  from: number;
  to: number;
  content: string;
}

export interface VideoMetadata {
  bvid: string;
  cid: number;
  page: number;
  aid: number;
  title: string;
  author: string;
  duration: number;
  coverUrl: string;
  hasSubtitles: boolean;
}

export interface SourceSegment extends SubtitleSegment {
  id: string;
}
export interface PlannedChunk {
  body: SourceSegment[];
  context: SourceSegment[];
  from: number;
  to: number;
}

export interface SourceSegment extends SubtitleSegment {
  id: string;
}
export interface PlannedChunk {
  body: SourceSegment[];
  context: SourceSegment[];
  from: number;
  to: number;
}

import { filterRelevantVideos, isRelevantVideo } from "./video-relevance";
import { getTranscript } from "./transcripts";
import hiddenVideos from "../config/hidden-videos.json";
import videoOverrides from "../config/video-overrides.json";

/** Title and description edited in the dev control panel, laid over the published data. */
const OVERRIDES = videoOverrides as Record<string, { title?: string; description?: string }>;
const withOverrides = (v: Video): Video => (OVERRIDES[v.id] ? { ...v, ...OVERRIDES[v.id] } : v);

/** Videos hidden from the dev control panel (workers/admin/content_actions.py). */
const HIDDEN_VIDEOS = new Set<string>(hiddenVideos as string[]);

/**
 * Only videos spoken in English with an English transcript are published: the
 * page's value is the transcript, chapters and summary, and the site is English.
 * A video found by the crawl waits until it is transcribed; one with no English
 * captions never appears (its old URL, if it had one, redirects to /video/).
 */
export function hasEnglishTranscript(videoId: string): boolean {
  const t = getTranscript(videoId);
  return !!t && /^en(-|$)/i.test(t.language || "en") && !!(t.transcription || t.summary);
}

export interface Video {
  id: string;
  title: string;
  description: string;
  channel: string;
  channelUrl: string;
  url: string;
  thumbnail: string;
  /** YouTube `snippet.publishedAt` — upload time, not catalog scrape time. */
  publishedAt: string;
  /** When the video entered the catalog (DB discovered_at); absent on old datasets. */
  discoveredAt?: string;
  duration: string;
  durationSeconds: number;
  views: number;
  likes: number;
  qualityScore: number;
  definition: string;
}

export interface VideoCatalog {
  slug: string;
  techName: string;
  /** When this catalog JSON was last written from Postgres — not a video date. */
  scrapedAt: string;
  source: string;
  videoCount: number;
  videos: Video[];
}

/** Epoch ms for YouTube upload time; invalid/missing → 0. */
export function youtubePublishedAtMs(value: string | null | undefined): number {
  if (!value) return 0;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : 0;
}

/** Newest YouTube upload first. Never uses catalog `scrapedAt`. */
export function byYoutubePublishedAtDesc(
  a: { publishedAt?: string | null },
  b: { publishedAt?: string | null },
): number {
  return youtubePublishedAtMs(b.publishedAt) - youtubePublishedAtMs(a.publishedAt);
}

/**
 * Most recently added to the site first (discoveredAt, the day the crawl found
 * it), most viewed first within a day, then newest upload. A nightly crawl often
 * adds tutorials uploaded years ago; ordering by upload date would bury them.
 */
export function byAddedDesc(
  a: { discoveredAt?: string | null; publishedAt?: string | null; views?: number | null },
  b: { discoveredAt?: string | null; publishedAt?: string | null; views?: number | null },
): number {
  const day = (v: { discoveredAt?: string | null; publishedAt?: string | null }) =>
    (v.discoveredAt || v.publishedAt || "").slice(0, 10);
  return day(b).localeCompare(day(a)) || (b.views ?? 0) - (a.views ?? 0) || byYoutubePublishedAtDesc(a, b);
}

const files = import.meta.glob<VideoCatalog>("../data/videos/*.json", {
  eager: true,
  import: "default",
});

const BY_SLUG: Record<string, VideoCatalog> = {};
for (const path in files) {
  const data = files[path];
  const videos = filterRelevantVideos(data.slug, data.techName, data.videos.map(withOverrides))
    .filter((v) => hasEnglishTranscript(v.id) && !HIDDEN_VIDEOS.has(v.id))
    .sort(byAddedDesc);
  BY_SLUG[data.slug] = {
    ...data,
    videos,
    videoCount: videos.length,
  };
}

export function getVideoCatalog(slug: string): VideoCatalog {
  const data = BY_SLUG[slug];
  if (!data) throw new Error(`No video data for "${slug}".`);
  return data;
}

export interface VideoEntry {
  domainSlug: string;
  techName: string;
  video: Video;
}

export function allVideoEntries(): VideoEntry[] {
  const entries: VideoEntry[] = [];
  for (const catalog of Object.values(BY_SLUG)) {
    for (const video of catalog.videos) {
      if (!isRelevantVideo(catalog.slug, catalog.techName, video)) continue;
      entries.push({ domainSlug: catalog.slug, techName: catalog.techName, video });
    }
  }
  // Catalogs load already sorted; re-sort across domains, last added first.
  return entries.sort((a, b) => byAddedDesc(a.video, b.video));
}

export function videoCount(): number {
  return allVideoEntries().length;
}

export function latestVideoScrapedAt(): string {
  let latest = "";
  for (const catalog of Object.values(BY_SLUG)) {
    if (!latest || catalog.scrapedAt > latest) latest = catalog.scrapedAt;
  }
  return latest;
}

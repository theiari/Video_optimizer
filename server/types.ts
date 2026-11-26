export type EncoderType = 'libx265' | 'hevc_nvenc' | 'hevc_qsv' | 'hevc_vaapi';
export type RateControlMode = 'crf' | 'bitrate';
export type AudioMode = 'copy' | 'aac' | 'opus' | 'ac3' | 'smart_aac';
export type AudioChannels = 'original' | 'stereo' | '5.1';
export type SubtitleMode = 'copy' | 'text_only' | 'drop';
export type OriginalAction = 'replace' | 'keep_alongside' | 'move_to_backup';
export type OutputContainer = 'mkv' | 'mp4' | 'keep';
export type TuneMode = 'none' | 'grain' | 'animation' | 'fastdecode' | 'psnr' | 'ssim';
export type BitDepthMode = 'auto' | '8bit' | '10bit';
export type HevcProfile = 'auto' | 'main' | 'main10';
export type ProcessPriority = 'normal' | 'below_normal' | 'low' | 'idle';
export type MaxResolution = 'original' | '2160p' | '1080p' | '720p';
export type DeinterlaceMode = 'none' | 'yadif' | 'bwdif';
export type TempDirMode = 'alongside' | 'custom';

export interface ConversionSettings {
  // Video & Bit-Depth
  encoder: EncoderType;
  rateControl: RateControlMode;
  crf: number;
  bitrateKbps: number;
  maxBitrateKbps: number;
  bufsizeKbps: number;
  preset: string;
  bitDepthMode: BitDepthMode;
  hevcProfile: HevcProfile;
  hevcLevel: string;
  tune: TuneMode;
  aqMode: number; // -1 = auto, 0..4
  preserveHdrMetadata: boolean;
  x265Params: string;
  extraArgs: string;

  // Video Filters (HandBrake / FileFlows inspired)
  maxResolution: MaxResolution;
  deinterlace: DeinterlaceMode;
  customVideoFilter: string;

  // Audio & Subtitles (Unmanic / Tdarr inspired)
  audioMode: AudioMode;
  audioBitrateKbps: number;
  audioChannels: AudioChannels;
  keepAudioLanguages: string; // comma-separated ISO 639-2 codes e.g. "eng,ita" or "" for all
  subtitleMode: SubtitleMode;
  keepSubtitles: boolean; // kept for backward compatibility
  keepMetadata: boolean;

  // Runners & System Resources
  concurrency: number;
  threadsPerWorker: number; // 0 = auto
  processPriority: ProcessPriority;
  tempDirMode: TempDirMode;
  customTempDir: string;
  scheduleEnabled: boolean;
  scheduleStartHour: number; // 0-23
  scheduleEndHour: number; // 0-23

  // Output & Safety Rules
  outputContainer: OutputContainer;
  originalAction: OriginalAction;
  backupDir: string;
  skipAlreadyHevc: boolean;
  skipAv1: boolean;
  minBitrateKbps: number; // skip files already below this bitrate (0 = off)
  minFileSizeMb: number;
  onlyIfSmaller: boolean;
  minSavingsPercent: number;
  preserveTimestamps: boolean;
  autoQueueOnScan: boolean;
  autoStartQueue: boolean;
}

export interface Library {
  id: number;
  name: string;
  path: string;
  includeSubfolders: boolean;
  extensions: string[];
  enabled: boolean;
  lastScannedAt: string | null;
  fileCount: number;
  hevcCount: number;
  pendingCount: number;
  totalSizeBytes: number;
  createdAt: string;
}

export type JobStatus =
  | 'pending'
  | 'probing'
  | 'processing'
  | 'completed'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export interface VideoJob {
  id: number;
  libraryId: number | null;
  filePath: string;
  fileName: string;
  outputPath: string | null;
  status: JobStatus;
  originalCodec: string | null;
  originalBitDepth: number | null;
  targetBitDepth: number | null;
  isHdr: boolean;
  originalWidth: number | null;
  originalHeight: number | null;
  originalBitrate: number | null;
  durationSec: number | null;
  originalSizeBytes: number;
  newSizeBytes: number | null;
  spaceSavedBytes: number | null;
  progressPercent: number;
  fps: number | null;
  speed: string | null;
  etaSeconds: number | null;
  currentOutputBytes: number | null;
  errorMessage: string | null;
  skipReason: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface SystemCapabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
  availableEncoders: EncoderType[];
  vaapiDeviceAvailable: boolean;
  cpuCount: number;
  totalMemoryGb: number;
  defaultMediaRoot: string;
  configDir: string;
}

export interface DashboardSummary {
  queueRunning: boolean;
  queuePaused: boolean;
  waitingForSchedule: boolean;
  activeJobCount: number;
  maxRunners: number;
  pendingCount: number;
  completedCount: number;
  skippedCount: number;
  failedCount: number;
  totalOriginalBytes: number;
  totalNewBytes: number;
  totalSavedBytes: number;
  activeJobs: VideoJob[];
  recentLogs: LogEntry[];
}

export interface LogEntry {
  id: number;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface ProbeResult {
  durationSec: number;
  videoCodec: string;
  videoProfile: string;
  width: number;
  height: number;
  bitrate: number;
  pixelFormat: string;
  bitDepth: number;
  isHdr: boolean;
  colorPrimaries: string | null;
  colorTransfer: string | null;
  colorSpace: string | null;
  audioStreams: Array<{ index: number; codec: string; language: string | null; channels: number }>;
  subtitleStreams: Array<{ index: number; codec: string; language: string | null }>;
}

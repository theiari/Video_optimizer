import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import { getConfigDir, getDefaultMediaRoot } from './db.js';
import type {
  ConversionSettings,
  EncoderType,
  ProbeResult,
  SystemCapabilities,
} from './types.js';

const execFileAsync = promisify(execFile);

export async function probeVideo(filePath: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string };
    streams?: Array<{
      index?: number;
      codec_type?: string;
      codec_name?: string;
      codec_tag_string?: string;
      profile?: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
      bits_per_raw_sample?: string;
      color_primaries?: string;
      color_transfer?: string;
      color_space?: string;
      bit_rate?: string;
      channels?: number;
      tags?: { language?: string };
      side_data_list?: Array<{
        side_data_type?: string;
        dv_profile?: number;
        dv_level?: number;
        dv_bl_signal_compatibility_id?: number;
      }>;
    }>;
  };

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s, idx) => ({
      index: s.index ?? idx,
      codec: (s.codec_name ?? '').toLowerCase(),
      language: s.tags?.language?.toLowerCase() ?? null,
      channels: Number(s.channels ?? 2) || 2,
    }));
  const subtitleStreams = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s, idx) => ({
      index: s.index ?? idx,
      codec: (s.codec_name ?? '').toLowerCase(),
      language: s.tags?.language?.toLowerCase() ?? null,
    }));

  const durationSec = Number(parsed.format?.duration ?? 0) || 0;
  const bitrate =
    Number(videoStream?.bit_rate ?? parsed.format?.bit_rate ?? 0) || 0;

  const pixelFormat = videoStream?.pix_fmt ?? 'unknown';
  const videoProfile = videoStream?.profile ?? '';
  const bitsRaw = Number(videoStream?.bits_per_raw_sample ?? 0) || 0;
  const bitDepth = detectBitDepthFromStream(pixelFormat, videoProfile, bitsRaw);

  const colorTransfer = videoStream?.color_transfer?.toLowerCase() ?? null;
  const colorPrimaries = videoStream?.color_primaries?.toLowerCase() ?? null;
  const colorSpace = videoStream?.color_space?.toLowerCase() ?? null;
  const dv = detectDolbyVisionFromStream(videoStream);
  const isHdr =
    dv.isDolbyVision ||
    colorTransfer === 'smpte2084' ||
    colorTransfer === 'arib-std-b67' ||
    colorPrimaries === 'bt2020';

  return {
    durationSec,
    videoCodec: (videoStream?.codec_name ?? 'unknown').toLowerCase(),
    videoProfile,
    width: Number(videoStream?.width ?? 0) || 0,
    height: Number(videoStream?.height ?? 0) || 0,
    bitrate,
    pixelFormat,
    bitDepth,
    isHdr,
    isDolbyVision: dv.isDolbyVision,
    dolbyVisionProfile: dv.dolbyVisionProfile,
    colorPrimaries,
    colorTransfer,
    colorSpace,
    audioStreams,
    subtitleStreams,
  };
}

export function detectDolbyVisionFromStream(videoStream?: {
  codec_tag_string?: string;
  side_data_list?: Array<{
    side_data_type?: string;
    dv_profile?: number;
    dv_bl_signal_compatibility_id?: number;
  }>;
}): { isDolbyVision: boolean; dolbyVisionProfile: string | null } {
  if (!videoStream) {
    return { isDolbyVision: false, dolbyVisionProfile: null };
  }

  const doviEntry = videoStream.side_data_list?.find((sd) => {
    const t = (sd.side_data_type ?? '').toLowerCase();
    return t.includes('dovi configuration record') || t.includes('dolby vision');
  });

  if (doviEntry) {
    let profileStr: string | null = null;
    if (typeof doviEntry.dv_profile === 'number') {
      profileStr =
        doviEntry.dv_profile === 8 && typeof doviEntry.dv_bl_signal_compatibility_id === 'number'
          ? `${doviEntry.dv_profile}.${doviEntry.dv_bl_signal_compatibility_id}`
          : String(doviEntry.dv_profile);
    }
    return { isDolbyVision: true, dolbyVisionProfile: profileStr };
  }

  const tag = (videoStream.codec_tag_string ?? '').toLowerCase();
  if (tag === 'dvh1' || tag === 'dvhe') {
    return { isDolbyVision: true, dolbyVisionProfile: null };
  }

  return { isDolbyVision: false, dolbyVisionProfile: null };
}

export function detectBitDepthFromStream(
  pixFmt: string,
  profile: string,
  bitsPerRawSample?: number
): number {
  if (bitsPerRawSample && bitsPerRawSample >= 12) return 12;
  if (bitsPerRawSample && bitsPerRawSample >= 10) return 10;
  const pf = pixFmt.toLowerCase();
  if (
    pf.includes('10le') ||
    pf.includes('10be') ||
    pf.includes('p010') ||
    pf.includes('p210') ||
    pf.includes('p410')
  ) {
    return 10;
  }
  if (pf.includes('12le') || pf.includes('12be') || pf.includes('p012')) {
    return 12;
  }
  if (profile.toLowerCase().includes('10')) {
    return 10;
  }
  return 8;
}

export function resolveTargetBitDepth(
  settings: ConversionSettings,
  probe?: Pick<ProbeResult, 'bitDepth' | 'isHdr'>
): 8 | 10 {
  if (settings.bitDepthMode === '8bit') return 8;
  if (settings.bitDepthMode === '10bit') return 10;
  // Auto mode: keep 10-bit (or HDR) sources at 10-bit, and keep 8-bit sources at 8-bit
  if (probe && (probe.bitDepth >= 10 || probe.isHdr)) {
    return 10;
  }
  return 8;
}

export async function detectCapabilities(): Promise<SystemCapabilities> {
  let ffmpegAvailable = false;
  let ffprobeAvailable = false;
  let ffmpegVersion: string | null = null;
  const availableEncoders: EncoderType[] = [];

  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    ffmpegAvailable = true;
    const firstLine = stdout.split(/\r?\n/)[0] ?? '';
    const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    ffmpegVersion = match ? match[1] : firstLine.trim();
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 5000 });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  if (ffmpegAvailable) {
    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-encoders'], {
        timeout: 5000,
      });
      const candidateEncoders: EncoderType[] = [
        'libx265',
        'hevc_nvenc',
        'hevc_qsv',
        'hevc_vaapi',
      ];
      for (const enc of candidateEncoders) {
        if (stdout.includes(enc)) {
          availableEncoders.push(enc);
        }
      }
    } catch {
      // ignore
    }
  }

  return {
    ffmpegAvailable,
    ffprobeAvailable,
    ffmpegVersion,
    availableEncoders,
    vaapiDeviceAvailable: fs.existsSync('/dev/dri/renderD128'),
    cpuCount: os.cpus().length,
    totalMemoryGb: Math.round((os.totalmem() / (1024 * 1024 * 1024)) * 10) / 10,
    defaultMediaRoot: getDefaultMediaRoot(),
    configDir: getConfigDir(),
  };
}

export function isHevcCodec(codec: string | null | undefined): boolean {
  if (!codec) return false;
  const c = codec.toLowerCase();
  return c === 'hevc' || c === 'h265' || c === 'x265';
}

export function isAv1Codec(codec: string | null | undefined): boolean {
  if (!codec) return false;
  const c = codec.toLowerCase();
  return c === 'av1' || c === 'libaom-av1' || c === 'libsvtav1';
}

const BITMAP_SUBTITLE_CODECS = new Set([
  'hdmv_pgs_subtitle',
  'dvd_subtitle',
  'dvb_subtitle',
  'pgssub',
  'vobsub',
]);

export interface BuildFfmpegOptions {
  pass?: 1 | 2;
  passLogFile?: string;
}

export function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  settings: ConversionSettings,
  probe?: ProbeResult,
  options?: BuildFfmpegOptions
): string[] {
  const isPass1 = options?.pass === 1;
  const isPass2 = options?.pass === 2;
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];

  if (settings.threadsPerWorker > 0) {
    args.push('-threads', String(settings.threadsPerWorker));
  }

  if (settings.encoder === 'hevc_vaapi') {
    args.push('-vaapi_device', '/dev/dri/renderD128');
  }

  args.push('-i', inputPath);

  // Map primary video stream
  args.push('-map', '0:v:0');

  const isMp4Output = !isPass1 && outputPath.toLowerCase().endsWith('.mp4');

  if (isPass1) {
    args.push('-an', '-sn');
  } else {
    // Audio stream mapping (optional language filtering inspired by Unmanic/Tdarr)
    const langFilter = parseLanguageList(settings.keepAudioLanguages);
    if (langFilter.length > 0 && probe && probe.audioStreams.length > 0) {
      const matched = probe.audioStreams.filter(
        (a) => a.language && langFilter.includes(a.language)
      );
      if (matched.length > 0) {
        for (const stream of matched) {
          args.push('-map', `0:${stream.index}`);
        }
      } else {
        // Fallback: keep all audio so we never accidentally strip all audio!
        args.push('-map', '0:a?');
      }
    } else {
      args.push('-map', '0:a?');
    }

    // Subtitle mapping
    const effectiveSubMode =
      settings.subtitleMode ?? (settings.keepSubtitles ? 'copy' : 'drop');

    if (effectiveSubMode !== 'drop' && (!probe || probe.subtitleStreams.length > 0)) {
      if (effectiveSubMode === 'text_only' && probe) {
        const textSubs = probe.subtitleStreams.filter(
          (s) => !BITMAP_SUBTITLE_CODECS.has(s.codec)
        );
        for (const s of textSubs) {
          args.push('-map', `0:${s.index}`);
        }
        if (textSubs.length > 0) {
          args.push('-c:s', isMp4Output ? 'mov_text' : 'copy');
        }
      } else if (isMp4Output) {
        const hasBitmapSubs = probe?.subtitleStreams.some((s) =>
          BITMAP_SUBTITLE_CODECS.has(s.codec)
        );
        if (!hasBitmapSubs) {
          args.push('-map', '0:s?', '-c:s', 'mov_text');
        }
      } else {
        args.push('-map', '0:s?', '-c:s', 'copy');
      }
    }

    if (settings.keepMetadata) {
      args.push('-map_metadata', '0', '-map_chapters', '0');
    } else {
      args.push('-map_metadata', '-1', '-map_chapters', '-1');
    }
  }

  // Video filter chain (Deinterlace + Max Resolution Downscale + Custom VF)
  const targetBitDepth = resolveTargetBitDepth(settings, probe);
  const vfChain: string[] = [];

  if (settings.deinterlace === 'yadif') {
    vfChain.push('yadif=0:-1:0');
  } else if (settings.deinterlace === 'bwdif') {
    vfChain.push('bwdif=0:-1:0');
  }

  if (settings.maxResolution !== 'original') {
    const maxWidthMap: Record<string, number> = {
      '2160p': 3840,
      '1080p': 1920,
      '720p': 1280,
    };
    const maxW = maxWidthMap[settings.maxResolution];
    if (maxW && (!probe || probe.width === 0 || probe.width > maxW)) {
      vfChain.push(`scale='min(${maxW},iw)':-2`);
    }
  }

  if (settings.customVideoFilter.trim()) {
    vfChain.push(settings.customVideoFilter.trim());
  }

  if (settings.encoder === 'hevc_vaapi') {
    const vaapiFmt = targetBitDepth === 10 ? 'p010' : 'nv12';
    vfChain.push(`format=${vaapiFmt},hwupload`);
  }

  if (vfChain.length > 0) {
    args.push('-vf', vfChain.join(','));
  }

  // Video encoder configuration
  const x265PixFmt = targetBitDepth === 10 ? 'yuv420p10le' : 'yuv420p';
  const nvencPixFmt = targetBitDepth === 10 ? 'p010le' : 'yuv420p';

  switch (settings.encoder) {
    case 'libx265': {
      args.push('-c:v', 'libx265');
      args.push('-preset', mapPresetForEncoder(settings.preset, 'libx265'));
      args.push('-pix_fmt', x265PixFmt);

      const effectiveProfile =
        settings.hevcProfile !== 'auto'
          ? settings.hevcProfile
          : targetBitDepth === 10
            ? 'main10'
            : 'main';
      args.push('-profile:v', effectiveProfile);

      if (settings.hevcLevel && settings.hevcLevel !== 'auto') {
        args.push('-level:v', settings.hevcLevel);
      }

      if (settings.rateControl === 'crf') {
        args.push('-crf', String(settings.crf));
      } else {
        args.push('-b:v', `${settings.bitrateKbps}k`);
      }

      if (settings.maxBitrateKbps > 0) {
        args.push('-maxrate', `${settings.maxBitrateKbps}k`);
        const bufsize =
          settings.bufsizeKbps > 0 ? settings.bufsizeKbps : settings.maxBitrateKbps * 2;
        args.push('-bufsize', `${bufsize}k`);
      }

      if (settings.tune !== 'none') {
        args.push('-tune', settings.tune);
      }

      const x265Parts = ['log-level=error'];
      if (settings.aqMode >= 0) {
        x265Parts.push(`aq-mode=${settings.aqMode}`);
      }
      if (settings.preserveHdrMetadata && probe?.isHdr) {
        x265Parts.push('hdr10=1', 'hdr10-opt=1');
      }
      if (settings.x265Params.trim()) {
        x265Parts.push(settings.x265Params.trim());
      }
      args.push('-x265-params', x265Parts.join(':'));
      break;
    }

    case 'hevc_nvenc': {
      args.push('-c:v', 'hevc_nvenc');
      args.push('-preset', mapPresetForEncoder(settings.preset, 'hevc_nvenc'));
      args.push('-pix_fmt', nvencPixFmt);
      if (settings.hevcProfile !== 'auto') {
        args.push('-profile:v', settings.hevcProfile);
      }
      if (settings.rateControl === 'crf') {
        args.push('-rc', 'vbr', '-cq', String(settings.crf), '-b:v', '0');
      } else {
        args.push('-rc', 'vbr', '-b:v', `${settings.bitrateKbps}k`);
      }
      if (settings.maxBitrateKbps > 0) {
        args.push('-maxrate', `${settings.maxBitrateKbps}k`);
        const bufsize =
          settings.bufsizeKbps > 0 ? settings.bufsizeKbps : settings.maxBitrateKbps * 2;
        args.push('-bufsize', `${bufsize}k`);
      }
      break;
    }

    case 'hevc_qsv': {
      args.push('-c:v', 'hevc_qsv');
      args.push('-preset', mapPresetForEncoder(settings.preset, 'hevc_qsv'));
      if (settings.hevcProfile !== 'auto') {
        args.push('-profile:v', settings.hevcProfile);
      }
      if (settings.rateControl === 'crf') {
        args.push('-global_quality', String(settings.crf));
      } else {
        args.push('-b:v', `${settings.bitrateKbps}k`);
      }
      if (settings.maxBitrateKbps > 0) {
        args.push('-maxrate', `${settings.maxBitrateKbps}k`);
      }
      break;
    }

    case 'hevc_vaapi': {
      args.push('-c:v', 'hevc_vaapi');
      if (settings.rateControl === 'crf') {
        args.push('-qp', String(settings.crf));
      } else {
        args.push('-b:v', `${settings.bitrateKbps}k`);
      }
      if (settings.maxBitrateKbps > 0) {
        args.push('-maxrate', `${settings.maxBitrateKbps}k`);
      }
      break;
    }
  }

  // Preserve color metadata tags for HDR / BT.2020 when applicable
  if (settings.preserveHdrMetadata && probe?.isHdr) {
    if (probe.colorPrimaries) args.push('-color_primaries', probe.colorPrimaries);
    if (probe.colorTransfer) args.push('-color_trc', probe.colorTransfer);
    if (probe.colorSpace) args.push('-colorspace', probe.colorSpace);
  }

  // Audio configuration (skip on pass 1)
  if (!isPass1) {
    const effectiveAudioMode = resolveEffectiveAudioMode(settings, probe);
    if (effectiveAudioMode === 'copy') {
      args.push('-c:a', 'copy');
    } else {
      const codecFlag =
        effectiveAudioMode === 'aac'
          ? 'aac'
          : effectiveAudioMode === 'ac3'
            ? 'ac3'
            : 'libopus';
      args.push('-c:a', codecFlag, '-b:a', `${settings.audioBitrateKbps}k`);
      if (settings.audioChannels === 'stereo') {
        args.push('-ac', '2');
      } else if (settings.audioChannels === '5.1') {
        args.push('-ac', '6');
      }
    }
  }

  if (isPass1 || isPass2) {
    args.push('-pass', isPass1 ? '1' : '2');
    if (options?.passLogFile) {
      args.push('-passlogfile', options.passLogFile);
    }
  }

  if (settings.extraArgs.trim()) {
    args.push(...splitShellArgs(settings.extraArgs.trim()));
  }

  if (isMp4Output) {
    args.push('-movflags', '+faststart', '-tag:v', 'hvc1');
  }

  if (isPass1) {
    args.push('-f', 'null');
  }

  args.push('-progress', 'pipe:1', '-nostats', outputPath);
  return args;
}

function resolveEffectiveAudioMode(
  settings: ConversionSettings,
  probe?: ProbeResult
): 'copy' | 'aac' | 'opus' | 'ac3' {
  if (settings.audioMode === 'smart_aac') {
    const efficient = new Set(['aac', 'opus', 'ac3', 'eac3']);
    const allEfficient =
      probe &&
      probe.audioStreams.length > 0 &&
      probe.audioStreams.every((a) => efficient.has(a.codec));
    return allEfficient ? 'copy' : 'aac';
  }
  return settings.audioMode;
}

function parseLanguageList(input: string): string[] {
  return input
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function mapPresetForEncoder(preset: string, encoder: EncoderType): string {
  if (encoder === 'libx265') return preset;
  if (encoder === 'hevc_nvenc') {
    const map: Record<string, string> = {
      ultrafast: 'p1',
      superfast: 'p2',
      veryfast: 'p2',
      faster: 'p3',
      fast: 'p3',
      medium: 'p4',
      slow: 'p5',
      slower: 'p6',
      veryslow: 'p7',
    };
    return map[preset] ?? 'p4';
  }
  if (encoder === 'hevc_qsv') {
    const map: Record<string, string> = {
      ultrafast: 'veryfast',
      superfast: 'veryfast',
      veryfast: 'veryfast',
      faster: 'faster',
      fast: 'fast',
      medium: 'medium',
      slow: 'slow',
      slower: 'slower',
      veryslow: 'veryslow',
    };
    return map[preset] ?? 'medium';
  }
  return preset;
}

export function splitShellArgs(input: string): string[] {
  const result: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        result.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) result.push(current);
  return result;
}

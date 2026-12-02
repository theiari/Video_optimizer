import { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  Clock,
  Cpu,
  Filter,
  Gauge,
  Save,
  Send,
  Server,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Volume2,
} from 'lucide-react';
import { api } from '../api';
import type {
  AudioChannels,
  AudioMode,
  BitDepthMode,
  ConversionSettings,
  DeinterlaceMode,
  DolbyVisionMode,
  EncoderType,
  HevcProfile,
  MaxResolution,
  OriginalAction,
  OutputContainer,
  ProcessPriority,
  SubtitleMode,
  SystemCapabilities,
  TempDirMode,
  TuneMode,
} from '../types';

interface SettingsTabProps {
  settings: ConversionSettings;
  capabilities: SystemCapabilities | null;
  onSaved: (next: ConversionSettings) => void;
}

type SettingsSection = 'video' | 'runners' | 'filters_audio' | 'rules' | 'notifications';

const PRESETS = [
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
];

export function SettingsTab({ settings, capabilities, onSaved }: SettingsTabProps) {
  const [form, setForm] = useState<ConversionSettings>(settings);
  const [section, setSection] = useState<SettingsSection>('video');
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewBitDepth, setPreviewBitDepth] = useState<8 | 10>(8);
  const [commandPreview, setCommandPreview] = useState<string>('');
  const [testingNotif, setTestingNotif] = useState(false);
  const [notifStatus, setNotifStatus] = useState<string | null>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    let cancelled = false;
    void api
      .previewFfmpegCommand(form, previewBitDepth)
      .then((res) => {
        if (!cancelled) setCommandPreview(res.command);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
  }, [form, previewBitDepth]);

  const update = <K extends keyof ConversionSettings>(
    key: K,
    value: ConversionSettings[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSavedToast(false);
  };

  const applyQuickPreset = (
    name: 'balanced' | 'archival' | 'compact' | 'hardware' | 'bitrate4m'
  ) => {
    if (name === 'balanced') {
      setForm((p) => ({
        ...p,
        encoder: 'libx265',
        rateControl: 'crf',
        crf: 22,
        preset: 'medium',
        bitDepthMode: 'auto',
        hevcProfile: 'auto',
        aqMode: 3,
        tune: 'none',
      }));
    } else if (name === 'archival') {
      setForm((p) => ({
        ...p,
        encoder: 'libx265',
        rateControl: 'crf',
        crf: 18,
        preset: 'slow',
        bitDepthMode: 'auto',
        hevcProfile: 'auto',
        aqMode: 3,
        tune: 'none',
      }));
    } else if (name === 'compact') {
      setForm((p) => ({
        ...p,
        encoder: 'libx265',
        rateControl: 'crf',
        crf: 26,
        preset: 'medium',
        bitDepthMode: 'auto',
        hevcProfile: 'auto',
        aqMode: 2,
        tune: 'none',
      }));
    } else if (name === 'hardware') {
      const preferredHw: EncoderType = capabilities?.availableEncoders.includes('hevc_nvenc')
        ? 'hevc_nvenc'
        : capabilities?.availableEncoders.includes('hevc_qsv')
          ? 'hevc_qsv'
          : 'hevc_vaapi';
      setForm((p) => ({
        ...p,
        encoder: preferredHw,
        rateControl: 'crf',
        crf: 23,
        preset: 'medium',
        bitDepthMode: 'auto',
      }));
    } else {
      setForm((p) => ({
        ...p,
        encoder: 'libx265',
        rateControl: 'bitrate',
        bitrateKbps: 4000,
        maxBitrateKbps: 6000,
        bufsizeKbps: 12000,
        preset: 'medium',
        bitDepthMode: 'auto',
      }));
    }
    setSavedToast(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveSettings(form);
      onSaved(saved);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const encoderOptions: Array<{ id: EncoderType; label: string; hint: string }> = [
    { id: 'libx265', label: 'CPU (libx265)', hint: 'Best compression & quality' },
    { id: 'hevc_nvenc', label: 'NVIDIA (NVENC)', hint: 'GPU hardware encode' },
    { id: 'hevc_qsv', label: 'Intel (QSV)', hint: 'Intel QuickSync iGPU' },
    { id: 'hevc_vaapi', label: 'VAAPI (/dev/dri)', hint: 'Linux AMD / Intel GPU' },
  ];

  const crfHint =
    form.crf <= 18
      ? 'Visually lossless / archival'
      : form.crf <= 23
        ? 'Sweet spot — great quality & 40–60% savings'
        : form.crf <= 28
          ? 'High compression — smaller files'
          : 'Aggressive compression';

  const sectionTabs: Array<{ id: SettingsSection; label: string; icon: typeof Sliders }> = [
    { id: 'video', label: 'Video & Bit-Depth', icon: Sliders },
    { id: 'runners', label: 'Runners & CPU', icon: Server },
    { id: 'filters_audio', label: 'Filters, Audio & Subs', icon: Volume2 },
    { id: 'rules', label: 'Safety & Skip Rules', icon: ShieldCheck },
    { id: 'notifications', label: 'Notifications', icon: Bell },
  ];

  const handleTestNotification = async () => {
    setTestingNotif(true);
    setNotifStatus(null);
    try {
      const res = await api.testNotification(form);
      setNotifStatus(
        res.sentWebhook
          ? 'Test webhook & browser notification sent!'
          : 'Browser notification emitted (enable webhook URL above to also test webhook).'
      );
    } catch (err) {
      setNotifStatus(err instanceof Error ? err.message : 'Test failed');
    } finally {
      setTestingNotif(false);
    }
  };

  const requestBrowserPermission = async () => {
    if (typeof Notification === 'undefined') {
      setNotifStatus('Browser notifications are not supported in this browser.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      update('browserNotifications', true);
      setNotifStatus('Browser notification permission granted.');
    } else {
      setNotifStatus(`Browser notification permission: ${perm}`);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 pb-10">
      {/* Quick Profiles */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">
              Quick Profiles (HandBrake / Tdarr Style)
            </h2>
          </div>
          {capabilities && (
            <span className="font-mono text-[11px] text-slate-400">
              Host: {capabilities.cpuCount} CPU threads • {capabilities.totalMemoryGb} GB RAM
              {capabilities.ffmpegVersion ? ` • FFmpeg ${capabilities.ffmpegVersion}` : ''}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <PresetButton
            title="Balanced (Default)"
            subtitle="Auto Bit-Depth • CRF 22 • Medium"
            active={
              form.encoder === 'libx265' &&
              form.rateControl === 'crf' &&
              form.crf === 22 &&
              form.preset === 'medium' &&
              form.bitDepthMode === 'auto'
            }
            onClick={() => applyQuickPreset('balanced')}
          />
          <PresetButton
            title="Archival Quality"
            subtitle="Auto Bit-Depth • CRF 18 • Slow"
            active={
              form.encoder === 'libx265' &&
              form.rateControl === 'crf' &&
              form.crf === 18 &&
              form.preset === 'slow'
            }
            onClick={() => applyQuickPreset('archival')}
          />
          <PresetButton
            title="Max Space Saver"
            subtitle="Auto Bit-Depth • CRF 26 • Medium"
            active={
              form.encoder === 'libx265' &&
              form.rateControl === 'crf' &&
              form.crf === 26 &&
              form.preset === 'medium'
            }
            onClick={() => applyQuickPreset('compact')}
          />
          <PresetButton
            title="Fast Hardware GPU"
            subtitle="NVENC/QSV/VAAPI • CQ 23"
            active={form.encoder !== 'libx265'}
            onClick={() => applyQuickPreset('hardware')}
          />
          <PresetButton
            title="Target Bitrate 4M"
            subtitle="VBR 4000 kbps • Max 6000"
            active={form.rateControl === 'bitrate' && form.bitrateKbps === 4000}
            onClick={() => applyQuickPreset('bitrate4m')}
          />
        </div>
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-1.5">
        {sectionTabs.map((t) => {
          const Icon = t.icon;
          const active = section === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition sm:flex-initial ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SECTION 1: VIDEO & BIT-DEPTH */}
      {section === 'video' && (
        <div className="space-y-5 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div>
            <label className="mb-2 block text-xs font-medium text-slate-300">
              HEVC Encoder Engine
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {encoderOptions.map((enc) => {
                const detected =
                  capabilities?.availableEncoders.includes(enc.id) ?? enc.id === 'libx265';
                const selected = form.encoder === enc.id;
                return (
                  <button
                    key={enc.id}
                    type="button"
                    onClick={() => update('encoder', enc.id)}
                    className={`flex flex-col rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-indigo-500 bg-indigo-500/15'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">{enc.label}</span>
                      <Cpu className="h-3.5 w-3.5 text-slate-400" />
                    </div>
                    <span className="mt-1 text-[11px] text-slate-400">{enc.hint}</span>
                    {capabilities && (
                      <span
                        className={`mt-1.5 text-[10px] font-medium ${
                          detected ? 'text-emerald-400' : 'text-amber-400/80'
                        }`}
                      >
                        {detected ? 'Available' : 'Not detected'}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Rate Control + Color Bit Depth */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Gauge className="h-3.5 w-3.5 text-indigo-400" />
                  Rate Control Mode
                </span>
                <div className="inline-flex rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
                  <button
                    type="button"
                    onClick={() => update('rateControl', 'crf')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                      form.rateControl === 'crf'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Quality (CRF / CQ)
                  </button>
                  <button
                    type="button"
                    onClick={() => update('rateControl', 'bitrate')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                      form.rateControl === 'bitrate'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Target Bitrate
                  </button>
                </div>
              </div>

              {form.rateControl === 'crf' ? (
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Constant Quality (CRF / CQ)</span>
                    <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 font-mono font-bold text-indigo-300">
                      {form.crf}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={36}
                    step={1}
                    value={form.crf}
                    onChange={(e) => update('crf', Number(e.target.value))}
                    className="mt-2.5 w-full accent-indigo-500"
                  />
                  <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                    <span>12 (Higher Quality)</span>
                    <span className="text-indigo-300">{crfHint}</span>
                    <span>36 (Smaller File)</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs text-slate-300">Target (kbps)</label>
                      <input
                        type="number"
                        min={200}
                        max={100000}
                        step={100}
                        value={form.bitrateKbps}
                        onChange={(e) => update('bitrateKbps', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-slate-300">Maxrate (0=off)</label>
                      <input
                        type="number"
                        min={0}
                        max={150000}
                        step={100}
                        value={form.maxBitrateKbps}
                        onChange={(e) => update('maxBitrateKbps', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-slate-300">Bufsize (0=auto)</label>
                      <input
                        type="number"
                        min={0}
                        max={300000}
                        step={500}
                        value={form.bufsizeKbps}
                        onChange={(e) => update('bufsizeKbps', Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-sm text-white focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-slate-200">
                    <input
                      type="checkbox"
                      checked={form.twoPass}
                      onChange={(e) => update('twoPass', e.target.checked)}
                      className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                    />
                    <span>
                      Enable <strong>Two-Pass VBR</strong> (Pass 1 analyzes, Pass 2 allocates bits)
                    </span>
                  </label>
                </div>
              )}
            </div>

            {/* Color Bit Depth Auto-Detector */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-white">
                    Color Bit-Depth Detection
                  </label>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      form.bitDepthMode === 'auto'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {form.bitDepthMode === 'auto'
                      ? 'Auto-Detect Active'
                      : `Forced ${form.bitDepthMode}`}
                  </span>
                </div>
                <select
                  value={form.bitDepthMode}
                  onChange={(e) => update('bitDepthMode', e.target.value as BitDepthMode)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="auto">
                    Auto — Match Source (8-bit → 8-bit, 10-bit/HDR → 10-bit)
                  </option>
                  <option value="8bit">Force 8-bit (yuv420p)</option>
                  <option value="10bit">Force 10-bit (yuv420p10le)</option>
                </select>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Auto inspects each file with <code className="text-slate-300">ffprobe</code> so 8-bit movies stay 8-bit and 10-bit/HDR movies stay 10-bit.
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-white">
                  Dolby Vision Handling
                </label>
                <select
                  value={form.dolbyVisionMode}
                  onChange={(e) => update('dolbyVisionMode', e.target.value as DolbyVisionMode)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="preserve">Preserve HDR / Dolby Vision Metadata (Default)</option>
                  <option value="strip_to_hdr10">Strip DV Layer → Standard HDR10 (10-bit)</option>
                  <option value="skip">Skip Dolby Vision Files</option>
                </select>
              </div>

              <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.preserveHdrMetadata}
                  onChange={(e) => update('preserveHdrMetadata', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                />
                Preserve HDR10 / HLG / BT.2020 color metadata tags
              </label>
            </div>
          </div>

          {/* Preset, Profile, Level, Tune, AQ */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Encoder Preset
              </label>
              <select
                value={form.preset}
                onChange={(e) => update('preset', e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                {PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                HEVC Profile
              </label>
              <select
                value={form.hevcProfile}
                onChange={(e) => update('hevcProfile', e.target.value as HevcProfile)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="auto">Auto (Main / Main10)</option>
                <option value="main">Main (8-bit)</option>
                <option value="main10">Main 10 (10-bit)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                HEVC Level
              </label>
              <select
                value={form.hevcLevel}
                onChange={(e) => update('hevcLevel', e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="auto">Auto</option>
                <option value="4.0">4.0 (1080p)</option>
                <option value="4.1">4.1 (1080p High)</option>
                <option value="5.0">5.0 (4K)</option>
                <option value="5.1">5.1 (4K High)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                x265 Tune
              </label>
              <select
                value={form.tune}
                disabled={form.encoder !== 'libx265'}
                onChange={(e) => update('tune', e.target.value as TuneMode)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none disabled:opacity-40"
              >
                <option value="none">None (Default)</option>
                <option value="grain">Film Grain</option>
                <option value="animation">Animation / Anime</option>
                <option value="fastdecode">Fast Decode</option>
                <option value="ssim">SSIM</option>
                <option value="psnr">PSNR</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Adaptive Quant (AQ)
              </label>
              <select
                value={form.aqMode}
                disabled={form.encoder !== 'libx265'}
                onChange={(e) => update('aqMode', Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none disabled:opacity-40"
              >
                <option value={-1}>x265 Default</option>
                <option value={0}>0 (Disabled)</option>
                <option value={1}>1 (Variance AQ)</option>
                <option value={2}>2 (Auto-Variance)</option>
                <option value={3}>3 (Dark-Scene Boost)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Custom x265 Params (optional)
              </label>
              <input
                type="text"
                value={form.x265Params}
                onChange={(e) => update('x265Params', e.target.value)}
                placeholder="e.g. bframes=6:rc-lookahead=30:no-sao=1"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Extra FFmpeg Output Flags (optional)
              </label>
              <input
                type="text"
                value={form.extraArgs}
                onChange={(e) => update('extraArgs', e.target.value)}
                placeholder="e.g. -max_muxing_queue_size 1024"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: RUNNERS & SYSTEM RESOURCES */}
      {section === 'runners' && (
        <div className="space-y-5 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="border-b border-slate-800 pb-3">
            <h2 className="flex items-center gap-2 text-base font-semibold text-white">
              <Server className="h-4 w-4 text-indigo-400" />
              Runners, Threads & Resource Limits
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Control how many videos convert in parallel and how much CPU each runner uses (inspired by Tdarr & Unmanic workers).
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Parallel Runners (Workers)
              </label>
              <select
                value={form.concurrency}
                onChange={(e) => update('concurrency', Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n} Runner{n > 1 ? 's' : ''} in parallel
                    {n === 1 ? ' (Recommended for CPU)' : ''}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                For CPU encoding (`libx265`), 1–2 runners is usually fastest; GPU encoders can run 2–4.
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                CPU Threads per Runner (0 = Auto)
              </label>
              <input
                type="number"
                min={0}
                max={64}
                value={form.threadsPerWorker}
                onChange={(e) => update('threadsPerWorker', Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {capabilities
                  ? `Host has ${capabilities.cpuCount} threads. Leave 0 for FFmpeg auto, or cap e.g. ${Math.max(2, Math.floor(capabilities.cpuCount / 2))} to leave headroom for Unraid/Plex.`
                  : 'Passed as FFmpeg -threads N.'}
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Worker Process Priority (Nice)
              </label>
              <select
                value={form.processPriority}
                onChange={(e) => update('processPriority', e.target.value as ProcessPriority)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="normal">Normal</option>
                <option value="below_normal">Below Normal (Recommended)</option>
                <option value="low">Low (Background friendly)</option>
                <option value="idle">Idle (Yields to everything)</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                Keeps Jellyfin/Plex streaming and Unraid UI responsive while encoding.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 border-t border-slate-800/80 pt-5 md:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <label className="block text-xs font-semibold text-white">
                Temporary Encoding Directory
              </label>
              <select
                value={form.tempDirMode}
                onChange={(e) => update('tempDirMode', e.target.value as TempDirMode)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="alongside">
                  Alongside Original File (Zero-copy rename on Unraid shares)
                </option>
                <option value="custom">Custom Temp Folder (e.g. NVMe Cache or /tmp RAM)</option>
              </select>
              {form.tempDirMode === 'custom' && (
                <input
                  type="text"
                  value={form.customTempDir}
                  onChange={(e) => update('customTempDir', e.target.value)}
                  placeholder="/config/temp"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              )}
            </div>

            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                  <Clock className="h-3.5 w-3.5 text-sky-400" />
                  Active Hours Schedule
                </span>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={form.scheduleEnabled}
                    onChange={(e) => update('scheduleEnabled', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                  />
                  Enable window
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Start Hour (0–23)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    disabled={!form.scheduleEnabled}
                    value={form.scheduleStartHour}
                    onChange={(e) => update('scheduleStartHour', Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white disabled:opacity-40"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-400">Stop Hour (0–23)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    disabled={!form.scheduleEnabled}
                    value={form.scheduleEndHour}
                    onChange={(e) => update('scheduleEndHour', Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-white disabled:opacity-40"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Supports overnight ranges (e.g. 01 to 07 runs from 01:00 AM until 07:00 AM).
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: FILTERS, AUDIO & SUBTITLES */}
      {section === 'filters_audio' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-4 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <Filter className="h-4 w-4 text-indigo-400" />
              <h2 className="text-base font-semibold text-white">
                Video Filters (HandBrake / FileFlows)
              </h2>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Max Resolution Cap (Never Upscales)
              </label>
              <select
                value={form.maxResolution}
                onChange={(e) => update('maxResolution', e.target.value as MaxResolution)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="original">Keep Original Resolution</option>
                <option value="2160p">Cap at 4K (2160p)</option>
                <option value="1080p">Downscale larger videos to 1080p</option>
                <option value="720p">Downscale larger videos to 720p</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Deinterlacing
              </label>
              <select
                value={form.deinterlace}
                onChange={(e) => update('deinterlace', e.target.value as DeinterlaceMode)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="none">Off (Default)</option>
                <option value="yadif">YADIF (Fast deinterlace for .ts / DVD)</option>
                <option value="bwdif">BWDIF (High-quality motion adaptive)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Custom FFmpeg Video Filter (-vf)
              </label>
              <input
                type="text"
                value={form.customVideoFilter}
                onChange={(e) => update('customVideoFilter', e.target.value)}
                placeholder="e.g. hqdn3d=1.5:1.5:6:6"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
            <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
              <Volume2 className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-white">Audio & Subtitles</h2>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Audio Handling
                </label>
                <select
                  value={form.audioMode}
                  onChange={(e) => update('audioMode', e.target.value as AudioMode)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="copy">Copy Original Audio (Lossless)</option>
                  <option value="smart_aac">Smart AAC (Copy AAC/Opus/AC3, convert DTS/PCM)</option>
                  <option value="aac">Convert All to AAC</option>
                  <option value="opus">Convert All to Opus</option>
                  <option value="ac3">Convert All to AC3</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Audio Bitrate (kbps)
                </label>
                <input
                  type="number"
                  disabled={form.audioMode === 'copy'}
                  min={64}
                  max={768}
                  step={32}
                  value={form.audioBitrateKbps}
                  onChange={(e) => update('audioBitrateKbps', Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white disabled:opacity-40"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Channel Layout
                </label>
                <select
                  value={form.audioChannels}
                  disabled={form.audioMode === 'copy'}
                  onChange={(e) => update('audioChannels', e.target.value as AudioChannels)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-40"
                >
                  <option value="original">Keep Original Channels</option>
                  <option value="5.1">Downmix to 5.1 Surround</option>
                  <option value="stereo">Downmix to Stereo (2.0)</option>
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Keep Audio Languages (blank = all)
                </label>
                <input
                  type="text"
                  value={form.keepAudioLanguages}
                  onChange={(e) => update('keepAudioLanguages', e.target.value)}
                  placeholder="e.g. eng,ita,und"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Subtitles
                </label>
                <select
                  value={form.subtitleMode}
                  onChange={(e) => update('subtitleMode', e.target.value as SubtitleMode)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  <option value="copy">Keep All Subtitles</option>
                  <option value="text_only">Keep Text Subs Only (SRT/ASS, Drop PGS)</option>
                  <option value="drop">Drop All Subtitles</option>
                </select>
              </div>

              <div className="flex items-end pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={form.keepMetadata}
                    onChange={(e) => update('keepMetadata', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                  />
                  Preserve chapters & metadata
                </label>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: SAFETY & SKIP RULES */}
      {section === 'rules' && (
        <div className="space-y-4 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Output Container, File Safety & Smart Skip Rules
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Output Container
              </label>
              <select
                value={form.outputContainer}
                onChange={(e) => update('outputContainer', e.target.value as OutputContainer)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="mkv">MKV (.mkv — Recommended)</option>
                <option value="keep">Keep Original Extension</option>
                <option value="mp4">MP4 (.mp4)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Original File Handling
              </label>
              <select
                value={form.originalAction}
                onChange={(e) => update('originalAction', e.target.value as OriginalAction)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-indigo-500 focus:outline-none"
              >
                <option value="replace">Replace Original Safely (Reclaims Space)</option>
                <option value="keep_alongside">Keep Original (.hevc.mkv alongside)</option>
                <option value="move_to_backup">Move Original to Backup Folder</option>
              </select>
            </div>

            {form.originalAction === 'move_to_backup' && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Backup Folder Path
                </label>
                <input
                  type="text"
                  value={form.backupDir}
                  onChange={(e) => update('backupDir', e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Minimum File Size (MB)
              </label>
              <input
                type="number"
                min={0}
                max={50000}
                value={form.minFileSizeMb}
                onChange={(e) => update('minFileSizeMb', Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Min Source Bitrate (kbps, 0=off)
              </label>
              <input
                type="number"
                min={0}
                max={100000}
                step={100}
                value={form.minBitrateKbps}
                onChange={(e) => update('minBitrateKbps', Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Minimum Space Savings (%)
              </label>
              <input
                type="number"
                min={0}
                max={90}
                disabled={!form.onlyIfSmaller}
                value={form.minSavingsPercent}
                onChange={(e) => update('minSavingsPercent', Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white disabled:opacity-40"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={form.skipAlreadyHevc}
                onChange={(e) => update('skipAlreadyHevc', e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
              />
              Skip files already encoded in HEVC / H.265
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={form.skipAv1}
                onChange={(e) => update('skipAv1', e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
              />
              Skip files already encoded in AV1
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={form.onlyIfSmaller}
                onChange={(e) => update('onlyIfSmaller', e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
              />
              Only keep output if smaller by at least {form.minSavingsPercent}%
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={form.preserveTimestamps}
                onChange={(e) => update('preserveTimestamps', e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
              />
              Preserve original file modification timestamps
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={form.autoStartQueue}
                onChange={(e) => update('autoStartQueue', e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
              />
              Auto-start queue immediately after scanning libraries
            </label>
          </div>
        </div>
      )}

      {/* SECTION 5: NOTIFICATIONS */}
      {section === 'notifications' && (
        <div className="space-y-4 rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                <Bell className="h-4 w-4 text-indigo-400" />
                Notifications & Webhooks
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Get alerted via Discord, Slack, ntfy, custom JSON webhook, or browser notifications.
              </p>
            </div>
            <button
              type="button"
              disabled={testingNotif}
              onClick={() => void handleTestNotification()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {testingNotif ? 'Sending...' : 'Test Notification'}
            </button>
          </div>

          {notifStatus && (
            <div className="rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-2.5 text-xs text-slate-200">
              {notifStatus}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-white">
                <input
                  type="checkbox"
                  checked={form.notificationsEnabled}
                  onChange={(e) => update('notificationsEnabled', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                />
                Enable Webhook Notifications
              </label>
              <div>
                <label className="mb-1.5 block text-xs text-slate-300">
                  Webhook URL (Discord, Slack, ntfy, or generic JSON)
                </label>
                <input
                  type="url"
                  disabled={!form.notificationsEnabled}
                  value={form.webhookUrl}
                  onChange={(e) => update('webhookUrl', e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white placeholder:text-slate-600 focus:border-indigo-500 focus:outline-none disabled:opacity-40"
                />
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4">
              <span className="block text-xs font-semibold text-white">Trigger Events</span>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.notifyOnQueueComplete}
                  onChange={(e) => update('notifyOnQueueComplete', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                />
                Notify when optimization queue finishes
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={form.notifyOnJobFailed}
                  onChange={(e) => update('notifyOnJobFailed', e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                />
                Notify when a conversion job fails
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={form.browserNotifications}
                    onChange={(e) => update('browserNotifications', e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-600"
                  />
                  Browser desktop notifications
                </label>
                <button
                  type="button"
                  onClick={() => void requestBrowserPermission()}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                >
                  Allow in Browser
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live FFmpeg Command Preview */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-950/80 p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
            <Terminal className="h-3.5 w-3.5 text-indigo-400" />
            FFmpeg Command Preview
          </span>
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
            <button
              type="button"
              onClick={() => setPreviewBitDepth(8)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                previewBitDepth === 8 ? 'bg-indigo-600 text-white' : 'text-slate-400'
              }`}
            >
              8-bit Source
            </button>
            <button
              type="button"
              onClick={() => setPreviewBitDepth(10)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                previewBitDepth === 10 ? 'bg-indigo-600 text-white' : 'text-slate-400'
              }`}
            >
              10-bit Source
            </button>
          </div>
        </div>
        <div className="overflow-x-auto whitespace-pre-wrap rounded-xl bg-slate-900/80 p-3 font-mono text-[11px] text-emerald-300">
          {commandPreview || 'Generating command preview...'}
        </div>
      </div>

      {/* Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 px-5 py-4">
        <div className="text-xs text-slate-400">
          {error ? (
            <span className="text-rose-400">{error}</span>
          ) : savedToast ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
              <Check className="h-4 w-4" />
              Settings saved! New conversions will use these options.
            </span>
          ) : (
            'Changes apply to upcoming conversions.'
          )}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </div>
    </form>
  );
}

function PresetButton({
  title,
  subtitle,
  active,
  onClick,
}: {
  title: string;
  subtitle: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-3 text-left transition ${
        active
          ? 'border-indigo-500 bg-indigo-500/15'
          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
      }`}
    >
      <div className="text-xs font-semibold text-white">{title}</div>
      <div className="mt-0.5 font-mono text-[11px] text-slate-400">{subtitle}</div>
    </button>
  );
}

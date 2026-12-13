import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Gauge,
  Zap,
  Activity,
  ArrowDown,
  ArrowUp,
  RefreshCw,
  X,
  CheckCircle2,
  Clock,
  Server,
  Radio,
  Play,
  Download,
  AlertCircle,
  HelpCircle,
} from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { TaskStatus } from '../types';

interface SpeedTestModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTaskStatus?: TaskStatus | null;
  activeTaskTitle?: string;
}

interface SpeedPoint {
  time: string;
  speed: number; // in MB/s
}

export const SpeedTestModal: React.FC<SpeedTestModalProps> = ({
  isOpen,
  onClose,
  activeTaskStatus,
  activeTaskTitle,
}) => {
  const [isRunningTest, setIsRunningTest] = useState(false);
  const [ping, setPing] = useState<number | null>(null);
  const [jitter, setJitter] = useState<number | null>(null);
  const [currentSpeedMBs, setCurrentSpeedMBs] = useState<number>(0);
  const [peakSpeedMBs, setPeakSpeedMBs] = useState<number>(0);
  const [avgSpeedMBs, setAvgSpeedMBs] = useState<number>(0);
  const [downloadProgress, setDownloadProgress] = useState<number>(0);
  const [testPhase, setTestPhase] = useState<'idle' | 'ping' | 'download' | 'completed' | 'error'>('idle');
  const [speedHistory, setSpeedHistory] = useState<SpeedPoint[]>([]);
  const [unitMode, setUnitMode] = useState<'MBs' | 'Mbps'>('MBs');
  const [bdixDetected, setBdixDetected] = useState<boolean>(true);
  const [serverLocation, setServerLocation] = useState<string>('BDIX & Cloud Edge Node');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  // If there's an active download task in progress, feed its speed into history if test is idle
  useEffect(() => {
    if (activeTaskStatus && activeTaskStatus.status === 'downloading' && testPhase === 'idle') {
      const sp = activeTaskStatus.speed || '';
      let num = 0;
      if (sp.includes('MiB/s') || sp.includes('MB/s')) {
        num = parseFloat(sp) || 0;
      } else if (sp.includes('KiB/s') || sp.includes('KB/s')) {
        num = (parseFloat(sp) || 0) / 1024;
      } else {
        const match = sp.match(/([\d.]+)/);
        if (match) num = parseFloat(match[1]) || 0;
      }

      if (num > 0) {
        setCurrentSpeedMBs(parseFloat(num.toFixed(2)));
        setPeakSpeedMBs((prev) => Math.max(prev, parseFloat(num.toFixed(2))));
        const now = new Date();
        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setSpeedHistory((prev) => {
          const next = [...prev, { time: timeStr, speed: parseFloat(num.toFixed(2)) }];
          return next.slice(-20);
        });
      }
    }
  }, [activeTaskStatus?.speed, activeTaskStatus?.status, testPhase]);

  // Clean up on unmount or close
  useEffect(() => {
    if (!isOpen && abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsRunningTest(false);
    }
  }, [isOpen]);

  // Measure Ping and Jitter
  const measurePing = async (signal: AbortSignal): Promise<{ ping: number; jitter: number }> => {
    const pings: number[] = [];
    for (let i = 0; i < 3; i++) {
      if (signal.aborted) break;
      const tStart = performance.now();
      try {
        const res = await fetch(`/api/speedtest/ping?t=${Date.now()}`, {
          cache: 'no-store',
          signal,
        });
        if (res.ok) {
          const data = await res.json();
          const tEnd = performance.now();
          pings.push(Math.round(tEnd - tStart));
          if (data.serverLocation) setServerLocation(data.serverLocation);
          if (data.bdixDetected !== undefined) setBdixDetected(data.bdixDetected);
        }
      } catch (err: any) {
        if (signal.aborted) throw err;
      }
      await new Promise((r) => setTimeout(r, 80));
    }

    if (pings.length === 0) return { ping: 15, jitter: 2 };
    const avg = Math.round(pings.reduce((a, b) => a + b, 0) / pings.length);
    const jit = pings.length > 1 ? Math.round(Math.abs(pings[pings.length - 1] - pings[0]) / 2) : 1;
    return { ping: avg, jitter: jit };
  };

  // Run the full speed test
  const startSpeedTest = useCallback(async () => {
    if (isRunningTest) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const ac = new AbortController();
    abortControllerRef.current = ac;

    setIsRunningTest(true);
    setTestPhase('ping');
    setErrorMessage(null);
    setCurrentSpeedMBs(0);
    setPeakSpeedMBs(0);
    setAvgSpeedMBs(0);
    setDownloadProgress(0);
    setSpeedHistory([]);

    try {
      // 1. Measure Ping
      const pingResult = await measurePing(ac.signal);
      setPing(pingResult.ping);
      setJitter(pingResult.jitter);

      if (ac.signal.aborted) return;

      // 2. Measure Download Throughput (8MB chunk)
      setTestPhase('download');
      const startTime = performance.now();
      let loadedBytes = 0;
      const speedsCollected: number[] = [];
      let lastReportTime = startTime;
      let lastReportBytes = 0;

      const res = await fetch(`/api/speedtest/chunk?size=8&_nocache=${Date.now()}`, {
        cache: 'no-store',
        signal: ac.signal,
      });

      if (!res.ok) {
        throw new Error(`Speedtest server returned HTTP ${res.status}`);
      }

      const totalSize = 8 * 1024 * 1024;
      const reader = res.body?.getReader();

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            loadedBytes += value.byteLength;
            const now = performance.now();
            const elapsedSinceLast = (now - lastReportTime) / 1000;

            if (elapsedSinceLast >= 0.15) {
              const bytesSinceLast = loadedBytes - lastReportBytes;
              const instantMBs = bytesSinceLast / (1024 * 1024) / elapsedSinceLast;
              const roundedMBs = parseFloat(instantMBs.toFixed(2));

              setCurrentSpeedMBs(roundedMBs);
              speedsCollected.push(roundedMBs);
              setPeakSpeedMBs((prev) => Math.max(prev, roundedMBs));

              const pct = Math.min(100, Math.round((loadedBytes / totalSize) * 100));
              setDownloadProgress(pct);

              const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
              setSpeedHistory((prev) => {
                const updated = [...prev, { time: timeStr, speed: roundedMBs }];
                return updated.slice(-20);
              });

              lastReportTime = now;
              lastReportBytes = loadedBytes;
            }
          }
        }
      }

      // Final calculations
      const totalElapsedSec = (performance.now() - startTime) / 1000;
      const finalAvgMBs = parseFloat((loadedBytes / (1024 * 1024) / Math.max(totalElapsedSec, 0.1)).toFixed(2));
      setAvgSpeedMBs(finalAvgMBs);
      setCurrentSpeedMBs(finalAvgMBs);
      setDownloadProgress(100);
      setTestPhase('completed');
    } catch (err: any) {
      if (!ac.signal.aborted) {
        setTestPhase('error');
        setErrorMessage(err.message || 'Speed test failed to communicate with server.');
      }
    } finally {
      setIsRunningTest(false);
    }
  }, [isRunningTest]);

  // Auto-run test once when opened if idle and no data
  useEffect(() => {
    if (isOpen && testPhase === 'idle' && ping === null && !isRunningTest) {
      startSpeedTest();
    }
  }, [isOpen, testPhase, ping, isRunningTest, startSpeedTest]);

  if (!isOpen) return null;

  // Convert for display
  const displaySpeed = unitMode === 'Mbps' ? (currentSpeedMBs * 8).toFixed(1) : currentSpeedMBs.toFixed(2);
  const displayPeak = unitMode === 'Mbps' ? (peakSpeedMBs * 8).toFixed(1) : peakSpeedMBs.toFixed(2);
  const displayAvg = unitMode === 'Mbps' ? (avgSpeedMBs * 8).toFixed(1) : avgSpeedMBs.toFixed(2);
  const unitLabel = unitMode === 'Mbps' ? 'Mbps' : 'MB/s';

  // Gauge needle rotation (0 to 100 MB/s mapped to -90deg to +90deg)
  const maxScale = unitMode === 'Mbps' ? 400 : 50;
  const rawRatio = Math.min(1, currentSpeedMBs / (unitMode === 'Mbps' ? 50 : 50));
  const needleDeg = -90 + rawRatio * 180;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-md animate-fadeIn">
      <div
        className="relative w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-7 shadow-2xl shadow-cyan-950/40 text-slate-100 flex flex-col max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-inner">
              <Gauge className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-slate-100 tracking-tight">Live Speed Meter</h3>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  REAL-TIME
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Network throughput, latency & active download speed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-200 hover:bg-slate-800/80 transition-colors cursor-pointer"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Speed Unit Toggle & BDIX Status */}
        <div className="flex items-center justify-between pt-4 pb-2">
          <div className="flex items-center space-x-2">
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
              <Zap className="w-3.5 h-3.5" />
              {bdixDetected ? 'BDIX Routing Active' : 'Edge Node Active'}
            </span>
            <span className="text-[11px] text-slate-500 hidden sm:inline">({serverLocation})</span>
          </div>

          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setUnitMode('MBs')}
              className={`px-2.5 py-1 rounded-lg font-mono font-semibold transition-all ${
                unitMode === 'MBs'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              MB/s
            </button>
            <button
              type="button"
              onClick={() => setUnitMode('Mbps')}
              className={`px-2.5 py-1 rounded-lg font-mono font-semibold transition-all ${
                unitMode === 'Mbps'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Mbps
            </button>
          </div>
        </div>

        {/* Speedometer Gauge Visual */}
        <div className="relative flex flex-col items-center justify-center my-3 py-4 bg-slate-950/60 rounded-3xl border border-slate-800/70 shadow-inner overflow-hidden">
          {/* Subtle radial glow */}
          <div className="absolute inset-0 bg-radial-gradient from-cyan-500/10 via-transparent to-transparent pointer-events-none" />

          {/* Semi-circular meter arc */}
          <div className="relative w-48 h-28 sm:w-56 sm:h-32 flex items-end justify-center overflow-hidden">
            <div className="absolute top-0 w-48 h-48 sm:w-56 sm:h-56 rounded-full border-8 border-slate-800 border-t-cyan-500 border-r-cyan-400 shadow-lg" />
            
            {/* Needle */}
            <div
              className="absolute bottom-0 w-1.5 h-20 sm:h-24 bg-gradient-to-t from-cyan-400 to-amber-400 origin-bottom rounded-full transition-transform duration-300 ease-out shadow-md shadow-cyan-400/50"
              style={{
                transform: `rotate(${needleDeg}deg)`,
              }}
            />
            {/* Needle Pivot Center */}
            <div className="absolute bottom-0 w-5 h-5 rounded-full bg-slate-900 border-2 border-cyan-400 z-10 -mb-2.5" />
          </div>

          {/* Current Speed Readout */}
          <div className="mt-2 text-center z-10">
            <div className="text-4xl sm:text-5xl font-mono font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-blue-400 to-indigo-300">
              {displaySpeed}
            </div>
            <div className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-0.5">
              {unitLabel} {isRunningTest && <span className="text-cyan-400 animate-pulse">• Testing...</span>}
            </div>
          </div>

          {/* Progress bar during active test */}
          {isRunningTest && (
            <div className="w-48 sm:w-64 mt-3 bg-slate-800 h-1.5 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all duration-200"
                style={{ width: `${downloadProgress}%` }}
              />
            </div>
          )}
        </div>

        {/* 3-Column Stats: Ping, Peak, Average */}
        <div className="grid grid-cols-3 gap-2.5 my-2">
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-center gap-1">
              <Clock className="w-3 h-3 text-cyan-400" />
              Latency / Ping
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-slate-100 mt-1">
              {ping !== null ? `${ping} ms` : '--'}
            </div>
            <div className="text-[10px] text-slate-500">
              {jitter !== null ? `±${jitter}ms jitter` : 'Local server'}
            </div>
          </div>

          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-center gap-1">
              <ArrowDown className="w-3 h-3 text-emerald-400" />
              Peak Speed
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-emerald-400 mt-1">
              {displayPeak} <span className="text-[10px] font-normal text-slate-400">{unitLabel}</span>
            </div>
            <div className="text-[10px] text-slate-500">Fastest burst</div>
          </div>

          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center justify-center gap-1">
              <Activity className="w-3 h-3 text-indigo-400" />
              Average Speed
            </div>
            <div className="text-base sm:text-lg font-mono font-bold text-indigo-300 mt-1">
              {displayAvg} <span className="text-[10px] font-normal text-slate-400">{unitLabel}</span>
            </div>
            <div className="text-[10px] text-slate-500">Stream throughput</div>
          </div>
        </div>

        {/* Live Active Download Speed Monitor (If task in progress) */}
        {activeTaskStatus && (activeTaskStatus.status === 'downloading' || activeTaskStatus.status === 'processing') && (
          <div className="my-2 p-3.5 bg-gradient-to-r from-cyan-950/40 via-blue-950/30 to-indigo-950/40 border border-cyan-500/40 rounded-2xl">
            <div className="flex items-center justify-between text-xs font-semibold mb-2">
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Download className="w-4 h-4 animate-bounce" />
                Active Download: {activeTaskTitle ? `${activeTaskTitle.slice(0, 32)}...` : 'Video Stream'}
              </span>
              <span className="font-mono text-cyan-400 font-bold bg-cyan-950 px-2 py-0.5 rounded border border-cyan-800/60">
                {activeTaskStatus.speed || '0 KB/s'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-400 font-mono">
              <div>Progress: <span className="text-slate-200 font-bold">{activeTaskStatus.progress || 0}%</span></div>
              <div>Transferred: <span className="text-slate-200 font-bold">{activeTaskStatus.downloadedSize || '0 MB'}</span></div>
              <div>ETA: <span className="text-slate-200 font-bold">{activeTaskStatus.eta || '--:--'}</span></div>
            </div>
          </div>
        )}

        {/* Live Transfer Speed Graph */}
        {speedHistory.length > 2 && (
          <div className="my-2 bg-slate-950/70 border border-slate-800/80 rounded-2xl p-3 shadow-inner">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-2">
              <span className="flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-cyan-400" />
                Speed Graph (গতি লেখচিত্র)
              </span>
              <span className="font-mono text-cyan-400">{currentSpeedMBs.toFixed(2)} MB/s</span>
            </div>
            <div className="h-24 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={speedHistory} margin={{ top: 2, right: 2, left: -25, bottom: 0 }}>
                  <defs>
                    <linearGradient id="modalSpeedGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="time" stroke="#64748b" fontSize={9} tickLine={false} />
                  <YAxis stroke="#64748b" fontSize={9} tickLine={false} unit="M" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.5rem',
                      fontSize: '11px',
                      color: '#f8fafc',
                    }}
                    formatter={(val: any) => [`${val} MB/s`, 'Speed']}
                  />
                  <Area
                    type="monotone"
                    dataKey="speed"
                    stroke="#06b6d4"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#modalSpeedGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* Error notice if test failed */}
        {errorMessage && (
          <div className="my-2 p-3 bg-rose-950/40 border border-rose-500/40 rounded-xl text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Action Button: Run Test */}
        <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3">
          <div className="text-[11px] text-slate-400 hidden sm:block">
            <span>Server: </span>
            <span className="font-medium text-slate-300">{serverLocation}</span>
          </div>

          <button
            type="button"
            onClick={startSpeedTest}
            disabled={isRunningTest}
            className={`flex-1 sm:flex-initial flex items-center justify-center space-x-2 px-5 py-2.5 rounded-xl font-bold text-xs transition-all shadow-md cursor-pointer ${
              isRunningTest
                ? 'bg-slate-800 text-slate-400 cursor-not-allowed'
                : 'bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white shadow-cyan-600/30'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRunningTest ? 'animate-spin' : ''}`} />
            <span>{isRunningTest ? 'Testing Speed...' : 'Run Speed Test (আবার টেস্ট করুন)'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

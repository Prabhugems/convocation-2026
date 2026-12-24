'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  Radio,
  LayoutDashboard,
  Tag,
  Box,
  CheckCircle,
  XCircle,
  Package,
  Truck,
  ArrowLeft,
  Loader2,
  RefreshCw,
  ScanLine,
  Pencil,
  AlertTriangle,
  Send,
  Search,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  ClipboardList,
  Download,
  Ban,
  ToggleLeft,
  ToggleRight,
  Wifi,
  WifiOff,
  Trash2,
  History,
  CheckCircle2,
} from 'lucide-react';
import { isWd01Format, convertWd01ToUhfEpc } from '@/types/rfid';

// Display EPC in clean 24-char format (convert 32-char WD01 if needed)
function displayEpc(epc: string): string {
  const upper = epc.toUpperCase().trim();
  if (isWd01Format(upper)) {
    return convertWd01ToUhfEpc(upper);
  }
  if (/^[0-9A-F]{32,}$/.test(upper)) {
    return upper.slice(0, 24);
  }
  return upper;
}

interface DashboardStats {
  totalTags: number;
  graduateTags: number;
  boxTags: number;
  encoded: number;
  scanned: number;
  dispatched: number;
  delivered: number;
  returned: number;
  void: number;
  stationBreakdown: Record<string, number>;
  recentScans: Array<{
    station: string;
    timestamp: string;
    scannedBy: string;
    action: string;
    epc?: string;
    graduateName?: string;
    convocationNumber?: string;
    notes?: string;
  }>;
  boxSummary: {
    totalBoxes: number;
    itemsInBoxes: number;
  };
}

interface VerifyResult {
  found: boolean;
  tag?: {
    epc: string;
    type: string;
    convocationNumber?: string;
    boxId?: string;
    graduateName?: string;
    status: string;
    currentStation: string;
    encodedAt: string;
    encodedBy: string;
    lastScanAt?: string;
    lastScanBy?: string;
    scanHistory: Array<{
      station: string;
      timestamp: string;
      scannedBy: string;
      action: string;
    }>;
    boxContents?: string[];
    boxLabel?: string;
  };
  boxItems?: Array<{
    epc: string;
    type: string;
    graduateName?: string;
    status: string;
  }>;
}

interface ReconciliationData {
  station: string;
  totalEncoded: number;
  scannedAtStation: number;
  missingCount: number;
  missing: Array<{
    epc: string;
    graduateName?: string;
    convocationNumber?: string;
    status: string;
    currentStation: string;
  }>;
}

// Dispatch dialog state
interface DispatchDialogState {
  open: boolean;
  mode: 'dispatch' | 'handover';
}

const STATION_LABELS: Record<string, string> = {
  encoding: 'Encoding',
  packing: 'Packing',
  'dispatch-venue': 'Dispatch to Venue',
  registration: 'Registration',
  'gown-issue': 'Gown Issue',
  'gown-return': 'Gown Return',
  'certificate-collection': 'Certificate Collection',
  'return-ho': 'Return to HO',
  'address-label': 'Address Label',
  'final-dispatch': 'Final Dispatch',
  handover: 'Handover',
};

const STATUS_COLORS: Record<string, string> = {
  encoded: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
  scanned: 'bg-cyan-500/20 text-cyan-400 border-cyan-500/30',
  dispatched: 'bg-purple-500/20 text-purple-400 border-purple-500/30',
  delivered: 'bg-green-500/20 text-green-400 border-green-500/30',
  returned: 'bg-amber-500/20 text-amber-400 border-amber-500/30',
  void: 'bg-red-500/20 text-red-400 border-red-500/30',
};

export default function RfidDashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Verify section
  const [verifyEpc, setVerifyEpc] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [verifyFlash, setVerifyFlash] = useState<'success' | 'error' | null>(null);
  const [verifyHistory, setVerifyHistory] = useState<Array<{
    epc: string;
    displayEpc: string;
    found: boolean;
    graduateName?: string;
    convocationNumber?: string;
    status?: string;
    timestamp: Date;
  }>>([]);
  const [showVerifyHistory, setShowVerifyHistory] = useState(false);
  const verifyInputRef = useRef<HTMLInputElement>(null);

  // Dispatch/Handover dialog
  const [dispatchDialog, setDispatchDialog] = useState<DispatchDialogState>({
    open: false,
    mode: 'dispatch',
  });
  const [dispatchEpcs, setDispatchEpcs] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [dispatchMethod, setDispatchMethod] = useState<string>('DTDC');
  const [handoverTo, setHandoverTo] = useState('');
  const [operatorName, setOperatorName] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('rfid_operator') || '';
    }
    return '';
  });
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<{
    successful: number;
    failed: number;
  } | null>(null);
  const [showConfirmDispatch, setShowConfirmDispatch] = useState(false);

  // Void tag
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voidLoading, setVoidLoading] = useState(false);
  const [voidSuccess, setVoidSuccess] = useState<string | null>(null);

  // Dashboard auto-refresh
  const [dashAutoRefresh, setDashAutoRefresh] = useState(false);
  const dashAutoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Bridge connection status
  const [bridgeConnected, setBridgeConnected] = useState<boolean | null>(null);

  // Track previous scan EPCs for highlight
  const [newScanEpcs, setNewScanEpcs] = useState<Set<string>>(new Set());
  const prevScansRef = useRef<string[]>([]);

  // Reconciliation
  const [reconStation, setReconStation] = useState<string>('packing');
  const [reconLoading, setReconLoading] = useState(false);
  const [reconData, setReconData] = useState<ReconciliationData | null>(null);
  const [reconError, setReconError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const handleReconcile = async () => {
    setReconLoading(true);
    setReconError(null);
    setReconData(null);

    try {
      const response = await fetch(
        `/api/rfid/reconciliation?station=${encodeURIComponent(reconStation)}`
      );
      const data = await response.json();

      if (!data.success) {
        setReconError(data.error || 'Reconciliation failed');
        return;
      }

      setReconData(data.data);
    } catch (err) {
      setReconError(
        `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    } finally {
      setReconLoading(false);
    }
  };

  // Auto-refresh reconciliation
  const autoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconStationRef = useRef(reconStation);
  reconStationRef.current = reconStation;

  useEffect(() => {
    if (autoRefresh && reconData) {
      autoRefreshRef.current = setInterval(async () => {
        try {
          const response = await fetch(
            `/api/rfid/reconciliation?station=${encodeURIComponent(reconStationRef.current)}`
          );
          const data = await response.json();
          if (data.success) {
            setReconData(data.data);
          }
        } catch {
          // Silently ignore auto-refresh errors
        }
      }, 10_000);
    }
    return () => {
      if (autoRefreshRef.current) {
        clearInterval(autoRefreshRef.current);
        autoRefreshRef.current = null;
      }
    };
  }, [autoRefresh, reconData]);

  // Stop auto-refresh when station changes
  useEffect(() => {
    setAutoRefresh(false);
  }, [reconStation]);

  // Bridge connection status polling (10s)
  useEffect(() => {
    const checkBridge = async () => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort('Bridge check timeout'), 3000);
        const dashBridgeUrl = (typeof window !== 'undefined' && localStorage.getItem('rfid_bridge_url')) || 'http://localhost:8080';
        await fetch(`${dashBridgeUrl}/api/status`, { signal: controller.signal });
        clearTimeout(timeout);
        setBridgeConnected(true);
      } catch {
        setBridgeConnected(false);
      }
    };

    checkBridge();
    const interval = setInterval(checkBridge, 10_000);
    return () => clearInterval(interval);
  }, []);

  // Detect new scans and highlight them
  useEffect(() => {
    if (!stats) return;
    const currentEpcs = stats.recentScans
      .slice(0, 20)
      .map((s) => `${s.epc}-${s.timestamp}`)
      .filter(Boolean);
    const prevSet = new Set(prevScansRef.current);
    const newOnes = new Set(currentEpcs.filter((e) => !prevSet.has(e)));

    if (newOnes.size > 0 && prevScansRef.current.length > 0) {
      setNewScanEpcs(newOnes);
      // Clear highlight after animation
      setTimeout(() => setNewScanEpcs(new Set()), 2000);
    }
    prevScansRef.current = currentEpcs;
  }, [stats]);

  // CSV download for missing tags
  const handleDownloadCsv = () => {
    if (!reconData || reconData.missingCount === 0) return;

    const header = 'EPC,Graduate Name,Convocation Number,Current Station,Status';
    const rows = reconData.missing.map((tag) =>
      [
        tag.epc,
        `"${(tag.graduateName || '').replace(/"/g, '""')}"`,
        tag.convocationNumber || '',
        STATION_LABELS[tag.currentStation] || tag.currentStation,
        tag.status,
      ].join(',')
    );
    const csv = [header, ...rows].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const date = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `missing-tags-${reconData.station}-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Void tag handler
  const handleVoidTag = async () => {
    if (!verifyResult?.tag || !voidReason.trim()) return;
    setVoidLoading(true);
    setVoidSuccess(null);

    const voidedBy = localStorage.getItem('rfid_operator') || 'Dashboard User';

    try {
      const response = await fetch('/api/rfid/void', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          epc: verifyResult.tag.epc,
          reason: voidReason.trim(),
          voidedBy,
        }),
      });
      const data = await response.json();

      if (!data.success) {
        setVerifyError(data.error || 'Failed to void tag');
        return;
      }

      setVoidSuccess(`Tag ${verifyResult.tag.epc} voided successfully`);
      setVoidDialogOpen(false);
      setVoidReason('');
      setVerifyResult(null);
      fetchStats(true);
    } catch (err) {
      setVerifyError(
        `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    } finally {
      setVoidLoading(false);
    }
  };

  const fetchStats = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);

    try {
      const url = isRefresh ? '/api/rfid/dashboard' : '/api/rfid/dashboard';
      const options: RequestInit = isRefresh
        ? { method: 'POST' }
        : { method: 'GET' };

      const response = await fetch(url, options);
      const data = await response.json();

      if (!data.success) {
        setError(data.error || 'Failed to fetch dashboard data');
        return;
      }

      setStats(data.data);
    } catch (err) {
      setError(`Network error: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  // Dashboard auto-refresh (30s)
  useEffect(() => {
    if (dashAutoRefresh) {
      dashAutoRefreshRef.current = setInterval(() => {
        fetchStats(true);
      }, 30_000);
    }
    return () => {
      if (dashAutoRefreshRef.current) {
        clearInterval(dashAutoRefreshRef.current);
        dashAutoRefreshRef.current = null;
      }
    };
  }, [dashAutoRefresh, fetchStats]);

  // Verify tag — accepts optional EPC directly (for auto-verify from onChange)
  // autoScanned=true means it came from a 32-char reader scan (auto-clear input for next scan)
  const handleVerify = async (directEpc?: string, autoScanned = false) => {
    const epcToVerify = (directEpc || verifyEpc).trim();
    if (!epcToVerify) return;
    setVerifying(true);
    setVerifyError(null);
    setVerifyResult(null);
    setVerifyFlash(null);

    try {
      const response = await fetch(
        `/api/rfid/verify?epc=${encodeURIComponent(epcToVerify.toUpperCase())}`
      );
      const data = await response.json();

      if (!data.success) {
        setVerifyError(data.error || 'Verification failed');
        setVerifyFlash('error');
        // Add to history as not found
        setVerifyHistory(prev => [{
          epc: epcToVerify.toUpperCase(),
          displayEpc: displayEpc(epcToVerify),
          found: false,
          timestamp: new Date(),
        }, ...prev]);
        return;
      }

      const result = {
        found: data.found,
        tag: data.data?.tag,
        boxItems: data.data?.boxItems,
      };
      setVerifyResult(result);
      setVerifyFlash(data.found ? 'success' : 'error');

      // Add to verify history
      setVerifyHistory(prev => [{
        epc: epcToVerify.toUpperCase(),
        displayEpc: displayEpc(epcToVerify),
        found: data.found,
        graduateName: data.data?.tag?.graduateName,
        convocationNumber: data.data?.tag?.convocationNumber,
        status: data.data?.tag?.status,
        timestamp: new Date(),
      }, ...prev]);
    } catch (err) {
      setVerifyError(
        `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
      setVerifyFlash('error');
    } finally {
      setVerifying(false);
      // Always clear input after verification so next scan works immediately
      setVerifyEpc('');
      // Refocus input for continuous scanning
      setTimeout(() => verifyInputRef.current?.focus(), 100);
      // Clear flash after animation
      setTimeout(() => setVerifyFlash(null), 1500);
    }
  };

  // Dispatch/Handover
  const handleDispatchOrHandover = async () => {
    setShowConfirmDispatch(false);
    setDispatchLoading(true);
    setDispatchResult(null);

    localStorage.setItem('rfid_operator', operatorName);

    const epcs = dispatchEpcs
      .split(/[\n,]+/)
      .map(e => e.trim().toUpperCase())
      .filter(Boolean);

    if (epcs.length === 0) return;

    try {
      const url =
        dispatchDialog.mode === 'dispatch'
          ? '/api/rfid/dispatch'
          : '/api/rfid/handover';

      const body =
        dispatchDialog.mode === 'dispatch'
          ? {
              epcs,
              trackingNumber: trackingNumber.trim() || undefined,
              dispatchMethod,
              dispatchedBy: operatorName.trim(),
              notes: dispatchNotes.trim() || undefined,
            }
          : {
              epcs,
              handoverTo: handoverTo.trim(),
              handoverBy: operatorName.trim(),
              notes: dispatchNotes.trim() || undefined,
            };

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data = await response.json();

      if (!data.success) {
        setError(data.error || 'Operation failed');
        return;
      }

      setDispatchResult({
        successful: data.data.successful,
        failed: data.data.failed,
      });

      // Refresh stats after dispatch
      fetchStats(true);
    } catch (err) {
      setError(
        `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    } finally {
      setDispatchLoading(false);
    }
  };

  const prepareDispatch = (mode: 'dispatch' | 'handover') => {
    setDispatchDialog({ open: true, mode });
    setDispatchResult(null);
    setDispatchEpcs('');
    setTrackingNumber('');
    setHandoverTo('');
    setDispatchNotes('');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0c1222] text-[#f1f5f9] flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-10 h-10 animate-spin text-cyan-400 mx-auto mb-4" />
          <p className="text-slate-400">Loading RFID Dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0c1222] text-[#f1f5f9]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-4">
            <Link
              href="/stations"
              className="p-2 rounded-lg bg-slate-800/50 hover:bg-slate-700/50 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-3">
                <LayoutDashboard className="w-7 h-7 text-cyan-400" />
                RFID Dashboard
              </h1>
              <p className="text-slate-400 mt-1">
                Real-time UHF RFID tracking overview
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* Bridge connection indicator */}
            <div
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border ${
                bridgeConnected === null
                  ? 'bg-slate-800/50 border-slate-600 text-slate-400'
                  : bridgeConnected
                    ? 'bg-green-500/10 border-green-500/30 text-green-400'
                    : 'bg-red-500/10 border-red-500/30 text-red-400'
              }`}
            >
              {bridgeConnected ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {bridgeConnected === null
                  ? 'Checking...'
                  : bridgeConnected
                    ? 'Bridge Connected'
                    : 'Bridge Offline'}
              </span>
            </div>

            <Link
              href="/staff/rfid/guide"
              className="flex items-center gap-2 px-3 py-2 bg-slate-800/50 hover:bg-slate-700/50 rounded-lg transition-colors text-sm"
            >
              <HelpCircle className="w-4 h-4" />
              Guide
            </Link>
            <Link
              href="/staff/rfid/encode"
              className="flex items-center gap-2 px-3 py-2 bg-slate-800/50 hover:bg-slate-700/50 rounded-lg transition-colors text-sm"
            >
              <Pencil className="w-4 h-4" />
              Encode
            </Link>
            <Link
              href="/staff/rfid/scan"
              className="flex items-center gap-2 px-3 py-2 bg-slate-800/50 hover:bg-slate-700/50 rounded-lg transition-colors text-sm"
            >
              <ScanLine className="w-4 h-4" />
              Scanner
            </Link>
            <button
              onClick={() => setDashAutoRefresh(!dashAutoRefresh)}
              title={dashAutoRefresh ? 'Stop auto-refresh (30s)' : 'Auto-refresh every 30s'}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg transition-colors text-sm border ${
                dashAutoRefresh
                  ? 'bg-cyan-500/20 border-cyan-500/30 text-cyan-300'
                  : 'bg-slate-800/50 border-slate-600 text-slate-400 hover:text-slate-300'
              }`}
            >
              {dashAutoRefresh ? (
                <ToggleRight className="w-4 h-4" />
              ) : (
                <ToggleLeft className="w-4 h-4" />
              )}
              Auto
            </button>
            <button
              onClick={() => fetchStats(true)}
              disabled={refreshing}
              className="flex items-center gap-2 px-3 py-2 bg-cyan-600 hover:bg-cyan-700 rounded-lg transition-colors text-sm"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-6 p-3 bg-red-500/10 border border-red-500/30 rounded-lg flex items-start gap-2">
            <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <p className="text-sm text-red-300">{error}</p>
          </div>
        )}

        {stats && (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4 mb-8 animate-stagger-1">
              <StatCard label="Total Tags" value={stats.totalTags} icon={<Radio className="w-5 h-5" />} color="text-slate-300" />
              <StatCard label="Graduate" value={stats.graduateTags} icon={<Tag className="w-5 h-5" />} color="text-blue-400" />
              <StatCard label="Boxes" value={stats.boxTags} icon={<Box className="w-5 h-5" />} color="text-amber-400" />
              <StatCard label="Encoded" value={stats.encoded} icon={<Pencil className="w-5 h-5" />} color="text-cyan-400" />
              <StatCard label="Dispatched" value={stats.dispatched} icon={<Truck className="w-5 h-5" />} color="text-purple-400" />
              <StatCard label="Delivered" value={stats.delivered} icon={<CheckCircle className="w-5 h-5" />} color="text-green-400" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8 animate-stagger-2">
              {/* Station Breakdown */}
              <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-5 hover:border-slate-600 transition-all duration-300">
                <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                  <Package className="w-5 h-5 text-cyan-400" />
                  Station Breakdown
                </h3>
                <div className="space-y-2">
                  {Object.entries(stats.stationBreakdown)
                    .filter(([, count]) => count > 0)
                    .sort(([, a], [, b]) => b - a)
                    .map(([station, count]) => (
                      <div
                        key={station}
                        className="flex items-center justify-between px-3 py-2 bg-slate-900/30 rounded-lg"
                      >
                        <span className="text-sm text-slate-300">
                          {STATION_LABELS[station] || station}
                        </span>
                        <span className="text-sm font-medium text-cyan-400">{count}</span>
                      </div>
                    ))}
                  {Object.values(stats.stationBreakdown).every(v => v === 0) && (
                    <p className="text-sm text-slate-500 text-center py-4">No station data yet</p>
                  )}
                </div>
              </div>

              {/* Box Summary */}
              <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-5 hover:border-slate-600 transition-all duration-300">
                <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                  <Box className="w-5 h-5 text-amber-400" />
                  Box Summary
                </h3>
                <div className="space-y-4">
                  {/* Visual stats */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="group relative p-4 bg-gradient-to-br from-amber-500/10 to-amber-600/5 border border-amber-500/20 rounded-xl text-center overflow-hidden hover:border-amber-500/40 transition-all duration-300">
                      <div className="absolute -top-3 -right-3 w-12 h-12 bg-amber-500/10 rounded-full group-hover:scale-150 transition-transform duration-500" />
                      <Box className="w-5 h-5 text-amber-400 mx-auto mb-1.5" />
                      <p className="text-2xl font-bold text-amber-400 animate-count-pop">{stats.boxSummary.totalBoxes}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Total Boxes</p>
                    </div>
                    <div className="group relative p-4 bg-gradient-to-br from-blue-500/10 to-blue-600/5 border border-blue-500/20 rounded-xl text-center overflow-hidden hover:border-blue-500/40 transition-all duration-300">
                      <div className="absolute -top-3 -right-3 w-12 h-12 bg-blue-500/10 rounded-full group-hover:scale-150 transition-transform duration-500" />
                      <Tag className="w-5 h-5 text-blue-400 mx-auto mb-1.5" />
                      <p className="text-2xl font-bold text-blue-400 animate-count-pop">{stats.boxSummary.itemsInBoxes}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Items in Boxes</p>
                    </div>
                  </div>

                  {/* Avg items per box */}
                  {stats.boxSummary.totalBoxes > 0 && (
                    <div className="flex items-center justify-between p-2.5 bg-slate-900/30 rounded-lg">
                      <span className="text-xs text-slate-400">Avg. items/box</span>
                      <span className="text-sm font-bold text-slate-200">
                        {(stats.boxSummary.itemsInBoxes / stats.boxSummary.totalBoxes).toFixed(1)}
                      </span>
                    </div>
                  )}

                  {/* Capacity bar */}
                  {stats.boxSummary.totalBoxes > 0 && stats.graduateTags > 0 && (
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Boxed vs Total Tags</span>
                        <span className="font-medium text-amber-400">
                          {Math.round((stats.boxSummary.itemsInBoxes / stats.graduateTags) * 100)}%
                        </span>
                      </div>
                      <div className="h-2 bg-slate-700/50 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-1000 ease-out"
                          style={{ width: `${Math.min(100, Math.round((stats.boxSummary.itemsInBoxes / stats.graduateTags) * 100))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Empty state */}
                  {stats.boxSummary.totalBoxes === 0 && (
                    <div className="py-3 text-center">
                      <Box className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                      <p className="text-xs text-slate-500">No boxes encoded yet</p>
                      <p className="text-[11px] text-slate-600 mt-0.5">Encode box tags on the Encode page</p>
                    </div>
                  )}

                  {/* Divider */}
                  <div className="h-px bg-slate-700/50" />

                  {/* Quick actions */}
                  <div className="space-y-2">
                    <p className="text-[11px] text-slate-500 font-medium uppercase tracking-wide">Actions</p>
                    <button
                      onClick={() => prepareDispatch('dispatch')}
                      className="w-full py-2.5 px-4 bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/30 rounded-lg text-sm text-purple-300 transition-all duration-200 flex items-center justify-center gap-2 hover:scale-[1.02] active:scale-[0.98]"
                    >
                      <Truck className="w-4 h-4" />
                      Dispatch Tags
                    </button>
                    <button
                      onClick={() => prepareDispatch('handover')}
                      className="w-full py-2.5 px-4 bg-green-600/20 hover:bg-green-600/30 border border-green-500/30 rounded-lg text-sm text-green-300 transition-all duration-200 flex items-center justify-center gap-2 hover:scale-[1.02] active:scale-[0.98]"
                    >
                      <Send className="w-4 h-4" />
                      Handover Tags
                    </button>
                  </div>
                </div>
              </div>

              {/* Verify Tag */}
              <div className={`bg-slate-800/50 backdrop-blur-sm rounded-xl border p-5 transition-all duration-300 ${
                verifyFlash === 'success' ? 'border-green-500/70 shadow-[0_0_15px_rgba(34,197,94,0.2)]' :
                verifyFlash === 'error' ? 'border-red-500/70 shadow-[0_0_15px_rgba(239,68,68,0.2)]' :
                'border-slate-700/50'
              }`}>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold flex items-center gap-2">
                    <Search className="w-5 h-5 text-green-400" />
                    Verify Tag
                    {verifyHistory.length > 0 && (
                      <span className="text-xs font-normal text-slate-500 bg-slate-700/50 px-2 py-0.5 rounded-full">
                        {verifyHistory.filter(h => h.found).length}/{verifyHistory.length} found
                      </span>
                    )}
                  </h3>
                  <div className="flex items-center gap-2">
                    {verifyHistory.length > 0 && (
                      <button
                        onClick={() => setShowVerifyHistory(!showVerifyHistory)}
                        className="text-xs text-slate-400 hover:text-slate-300 flex items-center gap-1 transition-colors"
                        title="Toggle scan history"
                      >
                        <History className="w-3.5 h-3.5" />
                        History
                      </button>
                    )}
                    <button
                        onClick={() => {
                          setVerifyEpc('');
                          setVerifyResult(null);
                          setVerifyError(null);
                          setVerifyFlash(null);
                          setShowHistory(false);
                          setVoidSuccess(null);
                          verifyInputRef.current?.focus();
                        }}
                        className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 transition-colors"
                        title="Clear"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear
                      </button>
                  </div>
                </div>

                {/* Flash indicator for auto-scans */}
                {verifyFlash && (
                  <div className={`flex items-center gap-2 mb-3 p-2 rounded-lg text-sm animate-pulse ${
                    verifyFlash === 'success'
                      ? 'bg-green-500/15 border border-green-500/30 text-green-300'
                      : 'bg-red-500/15 border border-red-500/30 text-red-300'
                  }`}>
                    {verifyFlash === 'success' ? (
                      <><CheckCircle2 className="w-4 h-4" /> Tag verified successfully</>
                    ) : (
                      <><XCircle className="w-4 h-4" /> Tag not found</>
                    )}
                  </div>
                )}

                <div className="flex gap-2 mb-4">
                  <input
                    ref={verifyInputRef}
                    type="text"
                    value={verifyEpc}
                    onChange={e => {
                      const val = e.target.value;
                      setVerifyEpc(val);
                      // Auto-verify when 24 or 32 hex chars received (reader scan)
                      const trimmed = val.trim();
                      if ((trimmed.length === 24 || trimmed.length === 32) && /^[0-9A-Fa-f]+$/.test(trimmed)) {
                        handleVerify(trimmed, trimmed.length === 32);
                      }
                    }}
                    onKeyDown={e => e.key === 'Enter' && handleVerify()}
                    placeholder="Scan or enter EPC / Convocation No."
                    className="flex-1 px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-green-500 font-mono uppercase text-sm"
                  />
                  <button
                    onClick={() => handleVerify()}
                    disabled={verifying || !verifyEpc.trim()}
                    className="px-3 py-2 bg-green-600 hover:bg-green-700 disabled:bg-slate-700 rounded-lg transition-colors"
                    title="Verify"
                  >
                    {verifying ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Search className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {verifyError && (
                  <div className="p-2 bg-red-500/10 border border-red-500/30 rounded-lg mb-3">
                    <p className="text-xs text-red-300">{verifyError}</p>
                  </div>
                )}

                {verifyResult && !verifyResult.found && (
                  <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400" />
                      <p className="text-sm text-amber-300">Tag not found in system</p>
                    </div>
                  </div>
                )}

                {verifyResult && verifyResult.found && verifyResult.tag && (
                  <div className="space-y-2">
                    <div className="p-3 bg-slate-900/30 rounded-lg space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-green-400" />
                          <span className="font-mono text-sm font-medium">{displayEpc(verifyResult.tag.epc)}</span>
                        </div>
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full border ${
                            STATUS_COLORS[verifyResult.tag.status] || STATUS_COLORS.encoded
                          }`}
                        >
                          {verifyResult.tag.status}
                        </span>
                      </div>
                      {verifyResult.tag.graduateName && (
                        <p className="text-sm text-slate-300">{verifyResult.tag.graduateName}</p>
                      )}
                      {verifyResult.tag.convocationNumber && (
                        <p className="text-xs text-slate-500 font-mono">
                          Conv: {verifyResult.tag.convocationNumber}
                        </p>
                      )}
                      {verifyResult.tag.boxLabel && (
                        <p className="text-xs text-amber-400">{verifyResult.tag.boxLabel}</p>
                      )}
                      <p className="text-xs text-slate-500">
                        Station: {STATION_LABELS[verifyResult.tag.currentStation] || verifyResult.tag.currentStation}
                      </p>
                      {verifyResult.tag.lastScanAt && (
                        <p className="text-xs text-slate-500">
                          Last scan: {new Date(verifyResult.tag.lastScanAt).toLocaleString()} by{' '}
                          {verifyResult.tag.lastScanBy}
                        </p>
                      )}
                    </div>

                    {/* Box contents */}
                    {verifyResult.boxItems && verifyResult.boxItems.length > 0 && (
                      <div className="p-3 bg-amber-500/5 border border-amber-500/20 rounded-lg">
                        <p className="text-xs font-medium text-amber-400 mb-2">
                          Box Contents ({verifyResult.boxItems.length})
                        </p>
                        <div className="space-y-1 max-h-24 overflow-y-auto">
                          {verifyResult.boxItems.map((item, i) => (
                            <div key={i} className="flex items-center justify-between text-xs">
                              <span className="font-mono text-slate-400">{displayEpc(item.epc)}</span>
                              <span className="text-slate-500">{item.graduateName || item.status}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Scan history toggle */}
                    {verifyResult.tag.scanHistory.length > 0 && (
                      <button
                        onClick={() => setShowHistory(!showHistory)}
                        className="w-full flex items-center justify-between px-3 py-2 bg-slate-900/30 rounded-lg text-xs text-slate-400 hover:text-slate-300"
                      >
                        <span>Scan History ({verifyResult.tag.scanHistory.length})</span>
                        {showHistory ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    )}

                    {showHistory && verifyResult.tag.scanHistory.length > 0 && (
                      <div className="space-y-1 max-h-40 overflow-y-auto">
                        {[...verifyResult.tag.scanHistory].reverse().map((scan, i) => (
                          <div key={i} className="px-3 py-1.5 bg-slate-900/20 rounded text-xs">
                            <div className="flex justify-between">
                              <span className="text-slate-400">
                                {STATION_LABELS[scan.station] || scan.station}
                              </span>
                              <span className="text-slate-500">
                                {new Date(scan.timestamp).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-slate-500">{scan.action} - {scan.scannedBy}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Void Tag button */}
                    {verifyResult.tag.status !== 'void' && (
                      <button
                        onClick={() => {
                          setVoidDialogOpen(true);
                          setVoidReason('');
                          setVoidSuccess(null);
                        }}
                        className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-red-600/20 hover:bg-red-600/30 border border-red-500/30 rounded-lg text-sm text-red-300 transition-colors"
                      >
                        <Ban className="w-4 h-4" />
                        Void Tag
                      </button>
                    )}
                  </div>
                )}

                {voidSuccess && (
                  <div className="p-2 bg-green-500/10 border border-green-500/30 rounded-lg mt-3">
                    <p className="text-xs text-green-300">{voidSuccess}</p>
                  </div>
                )}

                {/* Session Verify History */}
                {showVerifyHistory && verifyHistory.length > 0 && (
                  <div className="mt-4 border-t border-slate-700/50 pt-4">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs font-medium text-slate-400">Session History ({verifyHistory.length})</p>
                      <button
                        onClick={() => {
                          setVerifyHistory([]);
                          setShowVerifyHistory(false);
                        }}
                        className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        Clear All
                      </button>
                    </div>
                    <div className="space-y-1 max-h-48 overflow-y-auto">
                      {verifyHistory.map((entry, i) => (
                        <div
                          key={i}
                          onClick={() => {
                            setVerifyEpc(entry.epc);
                            handleVerify(entry.epc);
                          }}
                          className="flex items-center justify-between px-3 py-2 bg-slate-900/30 rounded-lg text-xs cursor-pointer hover:bg-slate-900/50 transition-colors"
                        >
                          <div className="flex items-center gap-2">
                            {entry.found ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-green-400 flex-shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
                            )}
                            <div>
                              <span className="font-mono text-slate-300">{entry.displayEpc}</span>
                              {entry.graduateName && (
                                <span className="text-slate-500 ml-2">{entry.graduateName}</span>
                              )}
                            </div>
                          </div>
                          <span className="text-slate-600 flex-shrink-0">
                            {entry.timestamp.toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Reconciliation */}
            <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-5 mb-8">
              <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-orange-400" />
                Reconciliation
              </h3>
              <p className="text-sm text-slate-400 mb-4">
                Check which encoded tags have NOT been scanned at a specific station.
              </p>

              <div className="flex gap-2 mb-4">
                <select
                  value={reconStation}
                  onChange={(e) => setReconStation(e.target.value)}
                  className="flex-1 px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 focus:outline-none focus:border-orange-500 text-sm"
                >
                  {Object.entries(STATION_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  onClick={handleReconcile}
                  disabled={reconLoading}
                  className="px-4 py-2 bg-orange-600 hover:bg-orange-700 disabled:bg-slate-700 rounded-lg transition-colors text-sm font-medium flex items-center gap-2"
                >
                  {reconLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ClipboardList className="w-4 h-4" />
                  )}
                  Check
                </button>
                {reconData && (
                  <button
                    onClick={() => setAutoRefresh(!autoRefresh)}
                    title={autoRefresh ? 'Stop auto-refresh' : 'Auto-refresh every 10s'}
                    className={`px-3 py-2 rounded-lg transition-colors text-sm flex items-center gap-2 border ${
                      autoRefresh
                        ? 'bg-orange-500/20 border-orange-500/30 text-orange-300'
                        : 'bg-slate-800/50 border-slate-600 text-slate-400 hover:text-slate-300'
                    }`}
                  >
                    {autoRefresh ? (
                      <ToggleRight className="w-4 h-4" />
                    ) : (
                      <ToggleLeft className="w-4 h-4" />
                    )}
                    Auto
                  </button>
                )}
              </div>

              {reconError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg mb-4">
                  <p className="text-sm text-red-300">{reconError}</p>
                </div>
              )}

              {reconData && reconData.totalEncoded === 0 && (
                <div className="p-4 bg-slate-900/30 rounded-lg text-center">
                  <p className="text-sm text-slate-400">No tags to reconcile</p>
                </div>
              )}

              {reconData && reconData.totalEncoded > 0 && (
                <>
                  {/* Summary bar */}
                  <div
                    className={`p-4 rounded-lg border mb-4 ${
                      reconData.missingCount === 0
                        ? 'bg-green-500/10 border-green-500/30'
                        : 'bg-red-500/10 border-red-500/30'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {reconData.missingCount === 0 ? (
                          <CheckCircle className="w-5 h-5 text-green-400" />
                        ) : (
                          <AlertTriangle className="w-5 h-5 text-red-400" />
                        )}
                        <span className="text-sm font-medium">
                          {reconData.scannedAtStation} / {reconData.totalEncoded} scanned
                          {reconData.missingCount > 0 && (
                            <span className="text-red-400 ml-2">
                              &mdash; {reconData.missingCount} missing
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-400">
                          at {STATION_LABELS[reconData.station] || reconData.station}
                        </span>
                        {reconData.missingCount > 0 && (
                          <button
                            onClick={handleDownloadCsv}
                            className="flex items-center gap-1 px-2 py-1 bg-slate-700/50 hover:bg-slate-600/50 rounded text-xs text-slate-300 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            CSV
                          </button>
                        )}
                      </div>
                    </div>
                    {/* Progress bar */}
                    <div className="mt-3 w-full bg-slate-700 rounded-full h-2">
                      <div
                        className={`h-2 rounded-full transition-all ${
                          reconData.missingCount === 0 ? 'bg-green-500' : 'bg-orange-500'
                        }`}
                        style={{
                          width: `${(reconData.scannedAtStation / reconData.totalEncoded) * 100}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Missing tags table */}
                  {reconData.missingCount > 0 && (
                    <div className="overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead className="sticky top-0 bg-slate-800">
                          <tr className="text-slate-400 border-b border-slate-700/50">
                            <th className="text-left py-2 px-3 font-medium">EPC</th>
                            <th className="text-left py-2 px-3 font-medium">Graduate Name</th>
                            <th className="text-left py-2 px-3 font-medium">Conv Number</th>
                            <th className="text-left py-2 px-3 font-medium">Current Station</th>
                            <th className="text-left py-2 px-3 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {reconData.missing.map((tag) => (
                            <tr
                              key={tag.epc}
                              className="border-b border-slate-700/30 hover:bg-slate-700/20"
                            >
                              <td className="py-2 px-3 font-mono text-xs">{displayEpc(tag.epc)}</td>
                              <td className="py-2 px-3 text-slate-300">
                                {tag.graduateName || '-'}
                              </td>
                              <td className="py-2 px-3 font-mono text-xs text-slate-400">
                                {tag.convocationNumber || '-'}
                              </td>
                              <td className="py-2 px-3 text-slate-300">
                                {STATION_LABELS[tag.currentStation] || tag.currentStation}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`text-xs px-2 py-0.5 rounded-full border ${
                                    STATUS_COLORS[tag.status] || STATUS_COLORS.encoded
                                  }`}
                                >
                                  {tag.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Recent Scans */}
            <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-5">
              <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
                <ScanLine className="w-5 h-5 text-cyan-400" />
                Recent Scans
              </h3>
              {stats.recentScans.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">No scans recorded yet</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-700/50">
                        <th className="text-left py-2 px-3 font-medium">EPC</th>
                        <th className="text-left py-2 px-3 font-medium">Conv Number</th>
                        <th className="text-left py-2 px-3 font-medium">Name</th>
                        <th className="text-left py-2 px-3 font-medium">Station</th>
                        <th className="text-left py-2 px-3 font-medium">Action</th>
                        <th className="text-left py-2 px-3 font-medium">By</th>
                        <th className="text-left py-2 px-3 font-medium">Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.recentScans.slice(0, 20).map((scan, i) => {
                        const scanKey = `${scan.epc}-${scan.timestamp}`;
                        const isNew = newScanEpcs.has(scanKey);
                        return (
                        <tr
                          key={i}
                          className={`border-b border-slate-700/30 hover:bg-slate-700/20 transition-all duration-700 ${
                            isNew ? 'ring-1 ring-cyan-400/60 bg-cyan-500/10' : ''
                          }`}
                        >
                          <td className="py-2 px-3 font-mono text-xs">
                            {scan.epc ? displayEpc(scan.epc) : '-'}
                          </td>
                          <td className="py-2 px-3 font-mono text-xs text-slate-400">
                            {scan.convocationNumber || '-'}
                          </td>
                          <td className="py-2 px-3 text-slate-300 text-sm">
                            {scan.graduateName || '-'}
                          </td>
                          <td className="py-2 px-3 text-slate-300">
                            {STATION_LABELS[scan.station] || scan.station}
                          </td>
                          <td className="py-2 px-3 text-slate-400">{scan.action}</td>
                          <td className="py-2 px-3 text-slate-400">{scan.scannedBy}</td>
                          <td className="py-2 px-3 text-slate-500 text-xs">
                            {new Date(scan.timestamp).toLocaleString()}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Dispatch/Handover Dialog */}
      {dispatchDialog.open && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
              {dispatchDialog.mode === 'dispatch' ? (
                <>
                  <Truck className="w-5 h-5 text-purple-400" />
                  Dispatch Tags
                </>
              ) : (
                <>
                  <Send className="w-5 h-5 text-green-400" />
                  Handover Tags
                </>
              )}
            </h3>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">
                  EPCs (one per line or comma-separated)
                </label>
                <textarea
                  value={dispatchEpcs}
                  onChange={e => setDispatchEpcs(e.target.value)}
                  rows={4}
                  placeholder="118AEC1001&#10;BOX-001&#10;118AEC1002"
                  className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 font-mono text-sm uppercase"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">
                  {dispatchDialog.mode === 'dispatch' ? 'Dispatched By' : 'Handover By'}
                </label>
                <input
                  type="text"
                  value={operatorName}
                  onChange={e => setOperatorName(e.target.value)}
                  placeholder="Your name"
                  className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>

              {dispatchDialog.mode === 'dispatch' && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1">
                      Dispatch Method
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {['DTDC', 'India Post', 'Hand Delivery'].map(method => (
                        <button
                          key={method}
                          onClick={() => setDispatchMethod(method)}
                          className={`py-2 px-3 rounded-lg text-sm border transition-all ${
                            dispatchMethod === method
                              ? 'border-purple-500 bg-purple-500/20 text-purple-300'
                              : 'border-slate-600 text-slate-400 hover:border-slate-500'
                          }`}
                        >
                          {method}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-300 mb-1">
                      Tracking Number
                    </label>
                    <input
                      type="text"
                      value={trackingNumber}
                      onChange={e => setTrackingNumber(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </>
              )}

              {dispatchDialog.mode === 'handover' && (
                <div>
                  <label className="block text-sm font-medium text-slate-300 mb-1">
                    Handover To
                  </label>
                  <input
                    type="text"
                    value={handoverTo}
                    onChange={e => setHandoverTo(e.target.value)}
                    placeholder="Recipient name"
                    className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-300 mb-1">Notes</label>
                <input
                  type="text"
                  value={dispatchNotes}
                  onChange={e => setDispatchNotes(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>

              {dispatchResult && (
                <div
                  className={`p-3 rounded-lg border ${
                    dispatchResult.failed > 0
                      ? 'bg-amber-500/10 border-amber-500/30'
                      : 'bg-green-500/10 border-green-500/30'
                  }`}
                >
                  <p className="text-sm">
                    <span className="text-green-400">{dispatchResult.successful} successful</span>
                    {dispatchResult.failed > 0 && (
                      <span className="text-red-400 ml-2">{dispatchResult.failed} failed</span>
                    )}
                  </p>
                </div>
              )}
            </div>

            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setDispatchDialog({ open: false, mode: 'dispatch' })}
                className="flex-1 py-2.5 px-4 bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors"
              >
                Close
              </button>
              <button
                onClick={() => {
                  const epcs = dispatchEpcs
                    .split(/[\n,]+/)
                    .map(e => e.trim())
                    .filter(Boolean);
                  if (epcs.length === 0 || !operatorName.trim()) {
                    setError('EPCs and operator name are required');
                    return;
                  }
                  if (dispatchDialog.mode === 'handover' && !handoverTo.trim()) {
                    setError('Handover recipient is required');
                    return;
                  }
                  setShowConfirmDispatch(true);
                }}
                disabled={dispatchLoading}
                className={`flex-1 py-2.5 px-4 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
                  dispatchDialog.mode === 'dispatch'
                    ? 'bg-purple-600 hover:bg-purple-700'
                    : 'bg-green-600 hover:bg-green-700'
                }`}
              >
                {dispatchLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : dispatchDialog.mode === 'dispatch' ? (
                  'Process Dispatch'
                ) : (
                  'Process Handover'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Void Tag Confirmation Dialog */}
      {voidDialogOpen && verifyResult?.tag && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-md w-full">
            <div className="flex items-center gap-3 mb-4">
              <Ban className="w-6 h-6 text-red-400" />
              <h3 className="text-lg font-semibold">Void Tag</h3>
            </div>

            <div className="p-3 bg-slate-900/50 rounded-lg mb-4 space-y-1 text-sm">
              <p className="font-mono text-xs">{displayEpc(verifyResult.tag.epc)}</p>
              {verifyResult.tag.graduateName && (
                <p className="text-slate-300">{verifyResult.tag.graduateName}</p>
              )}
              {verifyResult.tag.convocationNumber && (
                <p className="text-xs text-slate-500">Conv: {verifyResult.tag.convocationNumber}</p>
              )}
            </div>

            <p className="text-sm text-slate-400 mb-3">
              This tag will be marked as void. You can then encode a new tag for the same graduate.
            </p>

            <div className="mb-4">
              <label className="block text-sm font-medium text-slate-300 mb-1">
                Reason for voiding
              </label>
              <input
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && voidReason.trim() && handleVoidTag()}
                placeholder="e.g. Damaged tag, lost tag"
                className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-red-500"
              />
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setVoidDialogOpen(false)}
                className="flex-1 py-2.5 px-4 bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleVoidTag}
                disabled={voidLoading || !voidReason.trim()}
                className="flex-1 py-2.5 px-4 bg-red-600 hover:bg-red-700 disabled:bg-slate-700 rounded-lg font-medium transition-colors flex items-center justify-center gap-2"
              >
                {voidLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Ban className="w-4 h-4" />
                    Confirm Void
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Dispatch/Handover Dialog */}
      {showConfirmDispatch && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-md w-full">
            <div className="flex items-center gap-3 mb-4">
              <AlertTriangle className="w-6 h-6 text-amber-400" />
              <h3 className="text-lg font-semibold">
                Confirm {dispatchDialog.mode === 'dispatch' ? 'Dispatch' : 'Handover'}
              </h3>
            </div>

            <div className="p-3 bg-slate-900/50 rounded-lg mb-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">Tags:</span>
                <span>
                  {
                    dispatchEpcs
                      .split(/[\n,]+/)
                      .map(e => e.trim())
                      .filter(Boolean).length
                  }
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">By:</span>
                <span>{operatorName}</span>
              </div>
              {dispatchDialog.mode === 'dispatch' && (
                <div className="flex justify-between">
                  <span className="text-slate-400">Method:</span>
                  <span>{dispatchMethod}</span>
                </div>
              )}
              {dispatchDialog.mode === 'handover' && (
                <div className="flex justify-between">
                  <span className="text-slate-400">To:</span>
                  <span>{handoverTo}</span>
                </div>
              )}
            </div>

            <p className="text-sm text-slate-400 mb-6">
              This will update all listed tags and trigger Tito check-ins for graduate
              tags. Box EPCs will also process their contents.
            </p>

            <div className="flex gap-3">
              <button
                onClick={() => setShowConfirmDispatch(false)}
                className="flex-1 py-2.5 px-4 bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setShowConfirmDispatch(false);
                  handleDispatchOrHandover();
                }}
                className={`flex-1 py-2.5 px-4 rounded-lg font-medium transition-colors ${
                  dispatchDialog.mode === 'dispatch'
                    ? 'bg-purple-600 hover:bg-purple-700'
                    : 'bg-green-600 hover:bg-green-700'
                }`}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Stat card component
function StatCard({
  label,
  value,
  icon,
  color,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  color: string;
}) {
  return (
    <div className="group bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-4 hover:border-slate-600 transition-all duration-300 hover:scale-[1.03]">
      <div className={`flex items-center gap-2 mb-2 ${color} group-hover:scale-110 transition-transform duration-300`}>{icon}</div>
      <p className="text-2xl font-bold animate-count-pop">{value}</p>
      <p className="text-xs text-slate-400">{label}</p>
    </div>
  );
}

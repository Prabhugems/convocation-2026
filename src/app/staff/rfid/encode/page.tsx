'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import Link from 'next/link';
import {
  Radio,
  Tag,
  Package,
  CheckCircle,
  XCircle,
  AlertTriangle,
  ArrowLeft,
  Loader2,
  Plus,
  Trash2,
  Box,
  Camera,
  Zap,
  Search,
  Lock,
  Pencil,
  Volume2,
  VolumeX,
  Timer,
} from 'lucide-react';
import UniversalScanner, { SearchInputType, extractTicketFromUrl } from '@/components/UniversalScanner';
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

// ─── Convocation Number Validation & RFID Hex Stripping ─────────────────────
// Convocation numbers: 2-3 digits + 2-4 letters + 3-5 digits (e.g., 120AEC1001, 23WEC001)
const CONV_NUM_RE = /^\d{2,3}[A-Z]{2,4}\d{3,5}$/i;
// Convocation number with trailing RFID hex appended (the core interference bug)
const CONV_PLUS_HEX_RE = /^(\d{2,3}[A-Z]{2,4}\d{3,5})([0-9A-F]{3,})$/i;
// Pure RFID hex
const PURE_HEX_RE = /^[0-9A-F]{20,}$/;
// Max length a convocation number can ever be
const CONV_NUM_MAX_LEN = 13;

// Sanitize convocation input — strips RFID hex that gets appended during simultaneous scan
function sanitizeConvocationInput(raw: string): { cleaned: string; hadRfidNoise: boolean } {
  const trimmed = raw.trim().toUpperCase();

  // Pure RFID hex in convocation field — clear entirely
  if (PURE_HEX_RE.test(trimmed)) {
    return { cleaned: '', hadRfidNoise: true };
  }

  // Convocation number with RFID hex appended (e.g., "120AEC1001EDC60D5AE")
  const match = trimmed.match(CONV_PLUS_HEX_RE);
  if (match) {
    console.log(`[Encode] Stripped RFID noise from convocation: "${trimmed}" → "${match[1]}"`);
    return { cleaned: match[1], hadRfidNoise: true };
  }

  // Too long to be a valid convocation number — try to extract one from the start
  if (trimmed.length > CONV_NUM_MAX_LEN) {
    const extractMatch = trimmed.match(/^(\d{2,3}[A-Z]{2,4}\d{3,5})/i);
    if (extractMatch) {
      console.log(`[Encode] Truncated overflow: "${trimmed}" → "${extractMatch[1]}"`);
      return { cleaned: extractMatch[1], hadRfidNoise: true };
    }
    // If it doesn't even start with a valid conv number pattern, it's garbage
    if (trimmed.length > 20) {
      return { cleaned: '', hadRfidNoise: true };
    }
  }

  return { cleaned: raw, hadRfidNoise: false };
}

// ─── Audio Feedback ──────────────────────────────────────────────────────────
// Web Audio API beeps — no external files needed

function playBeep(type: 'success' | 'error' | 'warning') {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'success') {
      // Rising two-tone beep
      osc.frequency.setValueAtTime(600, ctx.currentTime);
      osc.frequency.setValueAtTime(900, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    } else if (type === 'error') {
      // Low buzzer
      osc.type = 'square';
      osc.frequency.setValueAtTime(200, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
    } else {
      // Warning — two short beeps
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.25, ctx.currentTime + 0.15);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.3);
    }
  } catch {
    // Audio not available — silently ignore
  }
}

// ─── Fetch with timeout ──────────────────────────────────────────────────────

function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

// ─── Session counter persistence ─────────────────────────────────────────────

const SESSION_COUNT_KEY = 'rfid_session_count';
const SESSION_DATE_KEY = 'rfid_session_date';

function getPersistedSessionCount(): number {
  if (typeof window === 'undefined') return 0;
  const savedDate = localStorage.getItem(SESSION_DATE_KEY);
  const today = new Date().toDateString();
  if (savedDate !== today) {
    // New day — reset counter
    localStorage.setItem(SESSION_DATE_KEY, today);
    localStorage.setItem(SESSION_COUNT_KEY, '0');
    return 0;
  }
  return parseInt(localStorage.getItem(SESSION_COUNT_KEY) || '0', 10);
}

function persistSessionCount(count: number) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(SESSION_COUNT_KEY, String(count));
  localStorage.setItem(SESSION_DATE_KEY, new Date().toDateString());
}

interface EncodedTag {
  epc: string;
  type: string;
  graduateName?: string;
  convocationNumber?: string;
  boxId?: string;
  status: string;
}

export default function RfidEncodePage() {
  const [tagType, setTagType] = useState<'graduate' | 'box'>('graduate');
  const [epc, setEpc] = useState('');
  const [convocationNumber, setConvocationNumber] = useState('');
  const [boxId, setBoxId] = useState('');
  const [boxLabel, setBoxLabel] = useState('');
  const [encodedBy, setEncodedBy] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('rfid_encoded_by') || '';
    }
    return '';
  });
  const [encodedByLocked, setEncodedByLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [encodedTags, setEncodedTags] = useState<EncodedTag[]>([]);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [pendingEncode, setPendingEncode] = useState<{
    epc: string;
    type: string;
    convocationNumber?: string;
    boxId?: string;
    boxLabel?: string;
  } | null>(null);

  // Session counter — persists across page refreshes
  const [sessionCount, setSessionCount] = useState(() => getPersistedSessionCount());

  // Audio feedback toggle
  const [audioEnabled, setAudioEnabled] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('rfid_audio') !== 'off';
    }
    return true;
  });

  // QR Scanner
  const [showScanner, setShowScanner] = useState(false);
  const [scanLoading, setScanLoading] = useState(false);
  const [lookupName, setLookupName] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  // Box contents management
  const [boxItemEpcs, setBoxItemEpcs] = useState<string[]>([]);
  const [newBoxItem, setNewBoxItem] = useState('');

  // Reader status
  const [readerDetected, setReaderDetected] = useState(false);
  const [lastScanTime, setLastScanTime] = useState<number>(0);
  const [autoLinkEnabled, setAutoLinkEnabled] = useState(true);
  const [step1Locked, setStep1Locked] = useState(false);
  const epcInputRef = useRef<HTMLInputElement>(null);
  const convocationInputRef = useRef<HTMLInputElement>(null);

  // Cooldown: block EPC reads for 1.5s after convocation is verified
  const epcBlockedUntilRef = useRef<number>(0);
  const [cooldownActive, setCooldownActive] = useState(false);

  // RFID suppression: when convocation field is active, block RFID hex bursts
  const convocationInputActiveRef = useRef(false);
  // Tracks the hex-only portion of rapid input to detect RFID interference
  const hexBurstRef = useRef({ count: 0, lastTime: 0 });

  // Track keyboard input speed to detect reader vs manual typing
  const keyTimestamps = useRef<number[]>([]);

  // Auto-dismiss success message after 4s
  const successTimerRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (successMessage) {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      successTimerRef.current = setTimeout(() => {
        setSuccessMessage(null);
      }, 4000);
    }
    return () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, [successMessage]);

  // Audio toggle persistence
  useEffect(() => {
    localStorage.setItem('rfid_audio', audioEnabled ? 'on' : 'off');
  }, [audioEnabled]);

  // Play audio helper — respects toggle
  const beep = useCallback((type: 'success' | 'error' | 'warning') => {
    if (audioEnabled) playBeep(type);
  }, [audioEnabled]);

  // Global USB QR scanner listener — captures Tito URLs from handheld scanner
  // Also suppresses RFID hex bursts when convocation field is active
  const qrBufferRef = useRef('');
  const qrLastKeyRef = useRef(0);
  const qrBufferTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const now = Date.now();

      // ─── RFID suppression: block hex bursts when convocation field is focused ───
      // When convocation input is active and we detect rapid hex characters,
      // these are from the RFID reader (not the QR scanner or human typing).
      // Block them to prevent "120AEC1001EDC60D5AE..." corruption.
      if (convocationInputActiveRef.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const char = e.key.toUpperCase();
        const isHexChar = /^[0-9A-F]$/.test(char);
        const gap = now - hexBurstRef.current.lastTime;

        if (isHexChar && gap < 60) {
          // Rapid hex character — likely RFID reader
          hexBurstRef.current.count++;
          hexBurstRef.current.lastTime = now;

          // After 8+ rapid hex chars, this is definitely RFID interference — block it
          if (hexBurstRef.current.count >= 8) {
            e.preventDefault();
            e.stopPropagation();
            // Also preemptively block EPC field
            epcBlockedUntilRef.current = Math.max(epcBlockedUntilRef.current, now + 2000);
            return;
          }
        } else if (gap >= 60) {
          // Gap too long or non-hex char — reset burst counter
          hexBurstRef.current = { count: isHexChar ? 1 : 0, lastTime: now };
        }
      }

      // Buffer single printable characters that arrive rapidly (< 100ms apart = scanner)
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const gap = now - qrLastKeyRef.current;
        if (qrBufferRef.current.length === 0 || gap < 100) {
          qrBufferRef.current += e.key;
          qrLastKeyRef.current = now;
          if (qrBufferTimeoutRef.current) clearTimeout(qrBufferTimeoutRef.current);
          qrBufferTimeoutRef.current = setTimeout(() => {
            qrBufferRef.current = '';
          }, 300);
        } else {
          qrBufferRef.current = e.key;
          qrLastKeyRef.current = now;
        }
        return;
      }

      // On Enter, check if buffer has a Tito URL from scanner
      if (e.key === 'Enter' && qrBufferRef.current.length > 10) {
        const scanned = qrBufferRef.current.trim();
        qrBufferRef.current = '';
        if (qrBufferTimeoutRef.current) clearTimeout(qrBufferTimeoutRef.current);

        const isTitoUrl = /ti[._]to/i.test(scanned) || /^ti_/i.test(scanned);
        const isConvNumber = /^\d{2,3}[a-zA-Z]{2,4}\d{3,5}$/i.test(scanned);

        if (isTitoUrl || isConvNumber) {
          e.preventDefault();
          e.stopPropagation();
          console.log('[Encode] USB QR scanner captured:', scanned);

          const active = document.activeElement;
          if (active instanceof HTMLInputElement) {
            if (active === convocationInputRef.current) {
              setConvocationNumber('');
            }
          }

          if (isTitoUrl) {
            const slugMatch = scanned.match(/ti_[a-zA-Z0-9]+/i);
            if (slugMatch) {
              const slug = slugMatch[0];
              console.log('[Encode] USB QR → Tito slug:', slug);
              setConvocationNumber('Looking up...');
              setError(null);
              setScanLoading(true);
              setLookupName(null);
              fetchWithTimeout(`/api/tito/ticket/${encodeURIComponent(slug)}`)
                .then(res => res.json())
                .then(data => {
                  if (data.success && data.data?.convocationNumber) {
                    setConvocationNumber(data.data.convocationNumber.toUpperCase());
                    setLookupName(data.data.name || null);
                    setSuccessMessage(`Found: ${data.data.name || data.data.convocationNumber}`);
                    setTagType('graduate');
                    // Block RFID reads while QR scan result is being processed
                    epcBlockedUntilRef.current = Math.max(epcBlockedUntilRef.current, Date.now() + 2000);
                  } else {
                    setError(`Ticket not found for: ${slug}`);
                    setConvocationNumber('');
                  }
                })
                .catch((err) => {
                  setError(err.name === 'AbortError' ? 'Lookup timed out — try again' : 'Failed to look up ticket');
                  setConvocationNumber('');
                })
                .finally(() => setScanLoading(false));
            }
          } else if (isConvNumber) {
            const { cleaned } = sanitizeConvocationInput(scanned);
            const convNum = (cleaned || scanned).toUpperCase();
            setConvocationNumber(convNum);
            setTagType('graduate');
            // Block RFID reads immediately when QR scan fills convocation
            epcBlockedUntilRef.current = Math.max(epcBlockedUntilRef.current, Date.now() + 2000);
            lookupConvocationNumber(convNum);
          }
          return;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown, true);
      if (qrBufferTimeoutRef.current) clearTimeout(qrBufferTimeoutRef.current);
    };
  }, []);

  // Duplicate read prevention
  const lastScannedEpc = useRef<string>('');
  const lastScannedTime = useRef<number>(0);

  // Detect rapid keyboard input (reader types very fast, <50ms between keys)
  const handleEpcKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    const now = Date.now();

    // Block all EPC input during cooldown or if Step 1 not complete
    if (now < epcBlockedUntilRef.current || (tagType === 'graduate' && !step1Locked)) {
      e.preventDefault();
      setEpc('');
      return;
    }

    keyTimestamps.current.push(now);

    if (keyTimestamps.current.length > 10) {
      keyTimestamps.current = keyTimestamps.current.slice(-10);
    }

    if (e.key === 'Enter') {
      e.preventDefault();

      const timestamps = keyTimestamps.current;
      if (timestamps.length >= 5) {
        const avgGap =
          (timestamps[timestamps.length - 1] - timestamps[0]) / (timestamps.length - 1);
        if (avgGap < 50) {
          setReaderDetected(true);
          setLastScanTime(now);
        }
      }
      keyTimestamps.current = [];

      const currentEpc = (e.target as HTMLInputElement).value.toUpperCase().trim();

      // Duplicate read prevention: ignore same EPC within 3 seconds
      if (currentEpc && currentEpc === lastScannedEpc.current && now - lastScannedTime.current < 3000) {
        console.log('[Encode] Duplicate read ignored:', currentEpc.slice(0, 12));
        setEpc('');
        return;
      }

      if (currentEpc) {
        lastScannedEpc.current = currentEpc;
        lastScannedTime.current = now;
      }

      // Auto-link: trigger linking on Enter
      if (autoLinkEnabled && currentEpc) {
        setTimeout(() => {
          autoLinkRef.current?.(currentEpc);
        }, 100);
      }
    }
  }, [autoLinkEnabled, tagType, step1Locked]);

  // Ref for auto-link function (avoids stale closures)
  const autoLinkRef = useRef<((epcValue: string) => void) | null>(null);

  // Auto-link function — accepts EPC directly to avoid stale state issues
  useEffect(() => {
    autoLinkRef.current = (epcValue: string) => {
      if (loading) return;
      if (!epcValue) return;
      if (!encodedBy.trim()) {
        setError('Please enter your name (Encoded By) before auto-linking');
        beep('error');
        return;
      }
      if (tagType === 'graduate' && !convocationNumber.trim()) {
        setError('Enter convocation number first, then scan the tag');
        beep('error');
        convocationInputRef.current?.focus();
        setEpc('');
        return;
      }

      const normalizedEpc = epcValue.toUpperCase().trim();
      const encodeData = {
        epc: normalizedEpc,
        type: tagType,
        convocationNumber:
          tagType === 'graduate' ? convocationNumber.toUpperCase().trim() : undefined,
        boxId: tagType === 'box' ? boxId.trim() || undefined : undefined,
        boxLabel: tagType === 'box' ? boxLabel.trim() || undefined : undefined,
      };

      setLoading(true);
      setError(null);
      setSuccessMessage(null);
      localStorage.setItem('rfid_encoded_by', encodedBy);
      // Lock "Encoded By" after first encode
      if (!encodedByLocked) setEncodedByLocked(true);

      fetchWithTimeout('/api/rfid/encode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...encodeData,
          encodedBy: encodedBy.trim(),
        }),
      })
        .then(res => res.json())
        .then(data => {
          if (!data.success) {
            setError(data.error || 'Failed to encode tag');
            // If already tagged, reset EPC so operator can move to next
            if (data.alreadyTagged) {
              beep('warning');
              setEpc('');
            } else {
              beep('error');
              // Keep EPC on other failures so operator can retry
            }
            return;
          }

          beep('success');

          const tag = data.data;
          setEncodedTags(prev => [
            {
              epc: tag.epc,
              type: tag.type,
              graduateName: tag.graduateName,
              convocationNumber: tag.convocationNumber,
              boxId: tag.boxId,
              status: 'encoded',
            },
            ...prev,
          ]);

          // Update persistent session counter
          const newCount = sessionCount + 1;
          setSessionCount(newCount);
          persistSessionCount(newCount);

          const emoji = tag.type === 'graduate' ? ' 🎓' : ' 📦';
          const titoWarning = tag.type === 'graduate' && !tag.titoTicketSlug
            ? ' ⚠️ No Tito ticket'
            : '';
          setSuccessMessage(
            `✅ #${newCount} Linked ${tag.epc.slice(0, 12)}... → ${tag.convocationNumber || tag.boxId || tag.epc}${tag.graduateName ? ` (${tag.graduateName})` : ''}${emoji}${titoWarning}`
          );

          // Reset for next
          setEpc('');
          setConvocationNumber('');
          setBoxId('');
          setBoxLabel('');
          setBoxItemEpcs([]);
          setPendingEncode(null);
          setLookupName(null);
          setStep1Locked(false);

          setTimeout(() => convocationInputRef.current?.focus(), 300);
        })
        .catch(err => {
          const msg = err.name === 'AbortError'
            ? 'Request timed out — check network and try again'
            : `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`;
          setError(msg);
          beep('error');
          // Keep EPC so operator can retry
        })
        .finally(() => {
          setLoading(false);
        });
    };
  }, [convocationNumber, tagType, boxId, boxLabel, encodedBy, encodedByLocked, loading, sessionCount, beep]);

  // After successful encode, focus convocation number field
  useEffect(() => {
    if (successMessage && convocationInputRef.current) {
      setTimeout(() => convocationInputRef.current?.focus(), 300);
    }
  }, [successMessage]);

  // Lock Step 1 and auto-move to Step 2 when graduate name is found
  // Show visible cooldown indicator
  useEffect(() => {
    if (lookupName && !epc.trim()) {
      setStep1Locked(true);
      // Block EPC reads for 1.5s to avoid stray nearby tag reads
      epcBlockedUntilRef.current = Date.now() + 1500;
      setCooldownActive(true);
      const timer = setTimeout(() => {
        epcInputRef.current?.focus();
        setCooldownActive(false);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [lookupName, epc]);

  // Debounced Tito URL detection
  const titoLookupRef = useRef(false);
  useEffect(() => {
    if (!convocationNumber || titoLookupRef.current) return;
    const clean = convocationNumber.replace(/[^\x20-\x7E]/g, '');
    if (!/ti[._]to/i.test(clean)) return;
    const parts = clean.split('/');
    const slugPart = parts.find(p => /^ti_/i.test(p));
    const slug = slugPart?.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!slug || slug.length < 13) return;

    const timer = setTimeout(() => {
      console.log('[Encode] Tito URL debounced, slug:', slug, 'length:', slug.length);
      titoLookupRef.current = true;
      setConvocationNumber('Looking up...');
      setError(null);
      setScanLoading(true);
      fetchWithTimeout(`/api/tito/ticket/${encodeURIComponent(slug)}`)
        .then(res => res.json())
        .then(data => {
          console.log('[Encode] Tito API response:', data);
          if (data.success && data.data?.convocationNumber) {
            setConvocationNumber(data.data.convocationNumber.toUpperCase());
            setLookupName(data.data.name || null);
            setSuccessMessage(`Found: ${data.data.name || data.data.convocationNumber}`);
          } else {
            setError(`Ticket not found for: ${slug}`);
            setConvocationNumber('');
          }
        })
        .catch((err) => {
          setError(err.name === 'AbortError' ? 'Lookup timed out — try again' : 'Failed to look up ticket');
          setConvocationNumber('');
        })
        .finally(() => {
          setScanLoading(false);
          titoLookupRef.current = false;
        });
    }, 800);

    return () => clearTimeout(timer);
  }, [convocationNumber]);

  // Handle QR scan result
  const handleScan = useCallback(async (query: string, type: SearchInputType) => {
    setError(null);
    setScanLoading(true);
    setLookupName(null);

    try {
      let ticketSlug: string | null = null;

      if (type === 'tito_url') {
        ticketSlug = extractTicketFromUrl(query);
      } else if (type === 'tito_ticket_id') {
        ticketSlug = query;
      } else if (type === 'convocation_number') {
        setConvocationNumber(query.toUpperCase());
        setTagType('graduate');
        setShowScanner(false);
        setScanLoading(false);
        lookupConvocationNumber(query.toUpperCase());
        return;
      }

      if (!ticketSlug) {
        setError(`Could not extract ticket from scanned value: ${query}`);
        setScanLoading(false);
        return;
      }

      const response = await fetchWithTimeout(`/api/tito/ticket/${ticketSlug}`);
      const data = await response.json();

      if (!data.success || !data.data) {
        setError(data.error || 'Ticket not found');
        setScanLoading(false);
        return;
      }

      const convNum = data.data.convocationNumber;
      if (!convNum) {
        setError('No convocation number found for this ticket');
        setScanLoading(false);
        return;
      }

      setConvocationNumber(convNum.toUpperCase());
      setTagType('graduate');
      setLookupName(data.data.name || null);
      setShowScanner(false);
      setSuccessMessage(`Found: ${data.data.name || convNum}`);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setError('Lookup timed out — try again');
      } else {
        setError(`Lookup failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
      }
    } finally {
      setScanLoading(false);
    }
  }, []);

  // Look up graduate name from convocation number — with loading state & timeout
  const lookupConvocationNumber = async (convNum: string) => {
    if (!convNum || convNum.length < 5) return;
    setLookupLoading(true);
    try {
      const response = await fetchWithTimeout(`/api/search?q=${encodeURIComponent(convNum)}`, {}, 10000);
      const data = await response.json();
      if (data.success && data.data && data.data.length > 0) {
        const match = data.data.find(
          (r: { convocationNumber?: string }) =>
            r.convocationNumber?.toUpperCase() === convNum.toUpperCase()
        );
        if (match) {
          setLookupName(match.name || null);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        console.warn('[Encode] Convocation lookup timed out for:', convNum);
      }
      // Silently fail lookup — operator can still proceed
    } finally {
      setLookupLoading(false);
    }
  };

  const handlePrepareEncode = () => {
    if (!epc.trim()) {
      setError('Please scan a tag or enter the EPC from the reader');
      return;
    }
    if (!encodedBy.trim()) {
      setError('Please enter your name (Encoded By)');
      return;
    }
    if (tagType === 'graduate' && !convocationNumber.trim()) {
      setError('Convocation number is required for graduate tags');
      return;
    }

    const normalizedEpc = epc.toUpperCase().trim();

    setPendingEncode({
      epc: normalizedEpc,
      type: tagType,
      convocationNumber:
        tagType === 'graduate' ? convocationNumber.toUpperCase().trim() : undefined,
      boxId: tagType === 'box' ? boxId.trim() || undefined : undefined,
      boxLabel: tagType === 'box' ? boxLabel.trim() || undefined : undefined,
    });
    setShowConfirmDialog(true);
  };

  const handleConfirmEncode = async () => {
    if (!pendingEncode) return;
    setShowConfirmDialog(false);
    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    localStorage.setItem('rfid_encoded_by', encodedBy);
    if (!encodedByLocked) setEncodedByLocked(true);

    try {
      const response = await fetchWithTimeout('/api/rfid/encode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...pendingEncode,
          encodedBy: encodedBy.trim(),
        }),
      });

      const data = await response.json();

      if (!data.success) {
        setError(data.error || 'Failed to encode tag');
        if (data.alreadyTagged) {
          beep('warning');
          setEpc('');
        } else {
          beep('error');
        }
        return;
      }

      beep('success');

      const tag = data.data;
      setEncodedTags(prev => [
        {
          epc: tag.epc,
          type: tag.type,
          graduateName: tag.graduateName,
          convocationNumber: tag.convocationNumber,
          boxId: tag.boxId,
          status: 'encoded',
        },
        ...prev,
      ]);

      const newCount = sessionCount + 1;
      setSessionCount(newCount);
      persistSessionCount(newCount);

      const titoWarning = tag.type === 'graduate' && !tag.titoTicketSlug
        ? ' ⚠️ No Tito ticket linked — check-in & QR code will not work!'
        : tag.titoTicketSlug
        ? ' 🎟️ Tito linked'
        : '';
      setSuccessMessage(
        `✅ #${newCount} Linked ${tag.epc.slice(0, 12)}... → ${tag.convocationNumber || tag.boxId || tag.epc}${tag.graduateName ? ` (${tag.graduateName})` : ''}${titoWarning}`
      );

      setEpc('');
      setConvocationNumber('');
      setBoxId('');
      setBoxLabel('');
      setBoxItemEpcs([]);
      setPendingEncode(null);
      setLookupName(null);
      setStep1Locked(false);
    } catch (err) {
      const msg = err instanceof Error && err.name === 'AbortError'
        ? 'Request timed out — check network and try again'
        : `Network error: ${err instanceof Error ? err.message : 'Unknown error'}`;
      setError(msg);
      beep('error');
    } finally {
      setLoading(false);
    }
  };

  const addBoxItem = () => {
    if (newBoxItem.trim() && !boxItemEpcs.includes(newBoxItem.toUpperCase().trim())) {
      setBoxItemEpcs(prev => [...prev, newBoxItem.toUpperCase().trim()]);
      setNewBoxItem('');
    }
  };

  const removeBoxItem = (index: number) => {
    setBoxItemEpcs(prev => prev.filter((_, i) => i !== index));
  };

  return (
    <div className="min-h-screen bg-[#0c1222] text-[#f1f5f9]">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Header */}
        <div className="flex items-center gap-4 mb-8">
          <Link
            href="/staff/rfid/scan"
            className="p-2 rounded-lg bg-slate-800/50 hover:bg-slate-700/50 transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="flex-1">
            <h1 className="text-2xl font-bold flex items-center gap-3">
              <Radio className="w-7 h-7 text-blue-400" />
              RFID Tag Encoding
            </h1>
            <p className="text-slate-400 mt-1">
              Link RFID tags to certificates — place tag on WD01 reader to scan
            </p>
          </div>
          {/* Session counter badge */}
          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className="text-2xl font-bold text-blue-400 tabular-nums">{sessionCount}</p>
              <p className="text-xs text-slate-500">today</p>
            </div>
            {/* Audio toggle */}
            <button
              onClick={() => setAudioEnabled(!audioEnabled)}
              className={`p-2 rounded-lg transition-colors ${
                audioEnabled
                  ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                  : 'bg-slate-800/50 text-slate-500 border border-slate-700/50'
              }`}
              title={audioEnabled ? 'Audio feedback ON — click to mute' : 'Audio feedback OFF — click to enable'}
            >
              {audioEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Reader Status */}
        <div
          className={`mb-6 p-3 rounded-lg flex items-center gap-3 ${
            readerDetected
              ? 'bg-green-500/10 border border-green-500/30'
              : 'bg-slate-800/50 border border-slate-700/50'
          }`}
        >
          <Zap
            className={`w-5 h-5 ${readerDetected ? 'text-green-400' : 'text-slate-500'}`}
          />
          <div className="flex-1">
            <p className={`text-sm font-medium ${readerDetected ? 'text-green-300' : 'text-slate-400'}`}>
              {readerDetected
                ? 'WD01 Reader Detected — scanning via keyboard emulation'
                : 'Click the EPC field and place a tag on the WD01 reader'}
            </p>
            {readerDetected && lastScanTime > 0 && (
              <p className="text-xs text-green-400/60 mt-0.5">
                Last scan: {new Date(lastScanTime).toLocaleTimeString()}
              </p>
            )}
          </div>
          {/* Auto-link toggle */}
          <button
            onClick={() => setAutoLinkEnabled(!autoLinkEnabled)}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              autoLinkEnabled
                ? 'bg-green-500/20 text-green-300 border border-green-500/30'
                : 'bg-slate-700/50 text-slate-400 border border-slate-600/50'
            }`}
            title={autoLinkEnabled ? 'Auto-link is ON: reader scan will link automatically' : 'Auto-link is OFF: manual button click required'}
          >
            <Zap className="w-3.5 h-3.5" />
            Auto-Link {autoLinkEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Encode Form */}
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-6 animate-stagger-1 hover:border-slate-600 transition-all duration-300">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Link Tag to Certificate</h2>
              <button
                onClick={() => setShowScanner(!showScanner)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm transition-colors ${
                  showScanner
                    ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                    : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                }`}
              >
                <Camera className="w-4 h-4" />
                {showScanner ? 'Hide Scanner' : 'Scan QR Code'}
              </button>
            </div>

            {/* QR Scanner */}
            {showScanner && (
              <div className="mb-4">
                {scanLoading && (
                  <div className="absolute inset-0 bg-black/50 flex items-center justify-center z-10 rounded-xl">
                    <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
                  </div>
                )}
                <UniversalScanner
                  onSearch={handleScan}
                  placeholder="Scan certificate QR or type convocation number"
                  loading={scanLoading}
                />
              </div>
            )}

            {/* Tag Type Selection */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-slate-300 mb-2">Tag Type</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  onClick={() => {
                    setTagType('graduate');
                    setError(null);
                  }}
                  className={`flex items-center justify-center gap-2 p-3 rounded-lg border transition-all ${
                    tagType === 'graduate'
                      ? 'border-blue-500 bg-blue-500/20 text-blue-300'
                      : 'border-slate-600 hover:border-slate-500 text-slate-400'
                  }`}
                >
                  <Tag className="w-5 h-5" />
                  Graduate
                </button>
                <button
                  onClick={() => {
                    setTagType('box');
                    setError(null);
                  }}
                  className={`flex items-center justify-center gap-2 p-3 rounded-lg border transition-all ${
                    tagType === 'box'
                      ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                      : 'border-slate-600 hover:border-slate-500 text-slate-400'
                  }`}
                >
                  <Box className="w-5 h-5" />
                  Box
                </button>
              </div>
            </div>

            {/* Encoded By — locks after first encode */}
            <div className="mb-4">
              <label className="block text-sm font-medium text-slate-300 mb-1 flex items-center gap-2">
                Encoded By
                {encodedByLocked && (
                  <span className="text-xs text-green-400 flex items-center gap-1">
                    <Lock className="w-3 h-3" /> Locked
                  </span>
                )}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={encodedBy}
                  onChange={e => {
                    if (!encodedByLocked) setEncodedBy(e.target.value);
                  }}
                  readOnly={encodedByLocked}
                  placeholder="Your name"
                  className={`flex-1 px-3 py-2 bg-slate-900/50 border rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none font-medium ${
                    encodedByLocked
                      ? 'border-green-500/30 bg-green-500/5 cursor-not-allowed'
                      : 'border-slate-600 focus:border-blue-500'
                  }`}
                />
                {encodedByLocked && (
                  <button
                    onClick={() => setEncodedByLocked(false)}
                    className="px-3 py-2 text-xs bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors flex items-center gap-1 text-slate-300"
                    title="Unlock to change operator name"
                  >
                    <Pencil className="w-3 h-3" />
                    Change
                  </button>
                )}
              </div>
            </div>

            {/* Step 1: Convocation Number (for graduate) */}
            {tagType === 'graduate' && (
              <div className={`mb-4 p-3 rounded-xl border transition-all ${
                step1Locked
                  ? 'border-green-500/40 bg-green-500/5'
                  : 'border-slate-700/50 bg-transparent'
              }`}>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-slate-300 flex items-center gap-2">
                    {step1Locked ? (
                      <Lock className="w-3.5 h-3.5 text-green-400" />
                    ) : (
                      <span className="w-5 h-5 flex items-center justify-center rounded-full bg-blue-500/20 text-blue-400 text-xs font-bold">1</span>
                    )}
                    {step1Locked ? 'Convocation Number (Locked)' : 'Step 1: Convocation Number'}
                  </label>
                  {step1Locked && (
                    <button
                      onClick={() => {
                        setStep1Locked(false);
                        setLookupName(null);
                        setEpc('');
                        setTimeout(() => convocationInputRef.current?.focus(), 100);
                      }}
                      className="flex items-center gap-1 px-2 py-1 text-xs bg-slate-700 hover:bg-slate-600 rounded-md transition-colors text-slate-300"
                      title="Unlock to edit convocation number"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit
                    </button>
                  )}
                </div>
                {step1Locked ? (
                  <div className="flex items-center gap-3 mt-2">
                    <span className="font-mono text-lg font-bold text-green-300">{convocationNumber}</span>
                    {lookupName && (
                      <span className="text-sm text-green-400">— {lookupName}</span>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex gap-2">
                      <div className="flex-1 relative">
                        <input
                          ref={convocationInputRef}
                          type="text"
                          value={convocationNumber}
                          autoFocus
                          maxLength={CONV_NUM_MAX_LEN + 20}
                          onFocus={() => {
                            convocationInputActiveRef.current = true;
                            hexBurstRef.current = { count: 0, lastTime: 0 };
                          }}
                          onBlur={() => {
                            convocationInputActiveRef.current = false;
                            hexBurstRef.current = { count: 0, lastTime: 0 };
                            // Sanitize on blur (catches any remaining RFID noise)
                            if (convocationNumber) {
                              const { cleaned } = sanitizeConvocationInput(convocationNumber);
                              if (cleaned !== convocationNumber) {
                                setConvocationNumber(cleaned);
                              }
                            }
                            lookupConvocationNumber(convocationNumber);
                          }}
                          onChange={e => {
                            const raw = e.target.value;
                            const { cleaned, hadRfidNoise } = sanitizeConvocationInput(raw);

                            if (hadRfidNoise) {
                              console.log(`[Encode] RFID noise stripped: "${raw}" → "${cleaned}"`);
                              setConvocationNumber(cleaned);
                              if (cleaned) {
                                // Valid convocation number was extracted — auto-lookup
                                setLookupName(null);
                                lookupConvocationNumber(cleaned.toUpperCase());
                              }
                              return;
                            }

                            setConvocationNumber(raw);
                            setLookupName(null);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter' && convocationNumber.trim()) {
                              e.preventDefault();
                              // Sanitize before processing — strip any RFID noise from Enter
                              const { cleaned } = sanitizeConvocationInput(convocationNumber);
                              const val = cleaned.trim();
                              if (cleaned !== convocationNumber) {
                                setConvocationNumber(cleaned);
                              }
                              if (!val) return;
                              const slugMatch = val.match(/ti_[a-zA-Z0-9]+/i);
                              if (slugMatch || /ti[._]to/i.test(val)) {
                                const slug = slugMatch ? slugMatch[0] : null;
                                if (slug) {
                                  console.log('[Encode] Tito URL from input Enter:', slug);
                                  setConvocationNumber('Looking up...');
                                  setError(null);
                                  setScanLoading(true);
                                  setLookupName(null);
                                  fetchWithTimeout(`/api/tito/ticket/${encodeURIComponent(slug)}`)
                                    .then(res => res.json())
                                    .then(data => {
                                      if (data.success && data.data?.convocationNumber) {
                                        setConvocationNumber(data.data.convocationNumber.toUpperCase());
                                        setLookupName(data.data.name || null);
                                        setSuccessMessage(`Found: ${data.data.name || data.data.convocationNumber}`);
                                      } else {
                                        setError(`Ticket not found for: ${slug}`);
                                        setConvocationNumber('');
                                      }
                                    })
                                    .catch((err) => {
                                      setError(err.name === 'AbortError' ? 'Lookup timed out — try again' : 'Failed to look up ticket');
                                      setConvocationNumber('');
                                    })
                                    .finally(() => setScanLoading(false));
                                }
                              } else {
                                lookupConvocationNumber(val);
                              }
                            }
                          }}
                          placeholder="Convocation no. or scan QR / paste Tito URL"
                          className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 font-mono"
                        />
                        {/* Loading spinner for convocation lookup */}
                        {(lookupLoading || scanLoading) && (
                          <div className="absolute right-10 top-1/2 -translate-y-1/2">
                            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => lookupConvocationNumber(convocationNumber)}
                        disabled={lookupLoading}
                        className="px-3 py-2 text-sm bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-lg transition-colors"
                        title="Look up name"
                      >
                        {lookupLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                      </button>
                    </div>
                    {lookupName && (
                      <p className="text-sm text-green-400 mt-1.5">
                        ✓ {lookupName}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Box Fields */}
            {tagType === 'box' && (
              <>
                <div className="mb-4">
                  <label className="block text-sm font-medium text-slate-300 mb-1">Box ID</label>
                  <input
                    type="text"
                    value={boxId}
                    onChange={e => setBoxId(e.target.value)}
                    placeholder="e.g., 001"
                    className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 uppercase"
                  />
                </div>
                <div className="mb-4">
                  <label className="block text-sm font-medium text-slate-300 mb-1">Box Label</label>
                  <input
                    type="text"
                    value={boxLabel}
                    onChange={e => setBoxLabel(e.target.value)}
                    placeholder="e.g., FMAS Kolkata Box 1"
                    className="w-full px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                {/* Box Contents */}
                <div className="mb-4">
                  <label className="block text-sm font-medium text-slate-300 mb-1">
                    Box Contents (Graduate EPCs)
                  </label>
                  <div className="flex gap-2 mb-2">
                    <input
                      type="text"
                      value={newBoxItem}
                      onChange={e => setNewBoxItem(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addBoxItem()}
                      placeholder="Scan or type EPC"
                      className="flex-1 px-3 py-2 bg-slate-900/50 border border-slate-600 rounded-lg text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 uppercase font-mono"
                    />
                    <button
                      onClick={addBoxItem}
                      className="px-3 py-2 bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  {boxItemEpcs.length > 0 && (
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {boxItemEpcs.map((item, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between px-3 py-1.5 bg-slate-900/30 rounded text-sm"
                        >
                          <span className="font-mono text-slate-300">{item}</span>
                          <button
                            onClick={() => removeBoxItem(i)}
                            className="text-red-400 hover:text-red-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Step 2: EPC from Reader */}
            <div
              className={`mb-4 p-4 rounded-xl border-2 border-dashed transition-colors ${
                tagType === 'graduate' && !step1Locked
                  ? 'border-slate-600/30 bg-slate-900/20 opacity-50 cursor-not-allowed'
                  : cooldownActive
                    ? 'border-amber-500/40 bg-amber-500/5 cursor-wait'
                    : epc
                      ? 'border-green-500/50 bg-green-500/5 cursor-text'
                      : 'border-blue-500/40 bg-blue-500/5 cursor-text'
              }`}
              onClick={() => {
                if (tagType === 'graduate' && !step1Locked) return;
                if (cooldownActive) return;
                epcInputRef.current?.focus();
              }}
            >
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-slate-300 flex items-center gap-2">
                  {tagType === 'graduate' && (
                    <span className={`w-5 h-5 flex items-center justify-center rounded-full text-xs font-bold ${
                      step1Locked ? 'bg-blue-500/20 text-blue-400' : 'bg-slate-700 text-slate-500'
                    }`}>2</span>
                  )}
                  {cooldownActive ? (
                    <span className="flex items-center gap-1.5 text-amber-400">
                      <Timer className="w-4 h-4 animate-pulse" />
                      Wait — blocking stray reads...
                    </span>
                  ) : tagType === 'graduate'
                    ? step1Locked
                      ? 'Scan Tag (place on WD01 reader)'
                      : 'Scan Tag (complete Step 1 first)'
                    : 'Scan Tag (place on WD01 reader)'}
                </label>
                {epc && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEpc('');
                      epcInputRef.current?.focus();
                    }}
                    className="px-2 py-1 text-xs bg-slate-700 hover:bg-slate-600 rounded-md transition-colors flex items-center gap-1"
                    title="Clear and re-scan"
                  >
                    <XCircle className="w-3 h-3" />
                    Clear
                  </button>
                )}
              </div>
              {/* Hidden input to capture reader keystrokes */}
              <input
                ref={epcInputRef}
                type="text"
                value={epc}
                disabled={tagType === 'graduate' && !step1Locked}
                maxLength={32}
                onChange={e => {
                  const now = Date.now();
                  if (now < epcBlockedUntilRef.current) {
                    console.log('[Encode] EPC blocked during cooldown, clearing');
                    setEpc('');
                    return;
                  }
                  if (tagType === 'graduate' && !step1Locked) {
                    console.log('[Encode] EPC blocked — Step 1 not complete, clearing');
                    setEpc('');
                    return;
                  }
                  const val = e.target.value.slice(0, 32);
                  // Reject if it starts with a convocation number pattern (QR leak into EPC field)
                  if (/^\d{2,3}[A-Z]/i.test(val.trim())) {
                    console.log('[Encode] Convocation number detected in EPC field, rejecting:', val.slice(0, 12));
                    setEpc('');
                    return;
                  }
                  setEpc(val);
                  const trimmed = val.trim();
                  if (autoLinkEnabled && (trimmed.length === 32 || trimmed.length === 24)) {
                    if (trimmed.toUpperCase() === lastScannedEpc.current && now - lastScannedTime.current < 3000) {
                      console.log('[Encode] Duplicate read ignored:', trimmed.slice(0, 12));
                      setEpc('');
                      return;
                    }
                    lastScannedEpc.current = trimmed.toUpperCase();
                    lastScannedTime.current = now;
                    setTimeout(() => {
                      autoLinkRef.current?.(trimmed);
                    }, 200);
                  }
                }}
                onKeyDown={handleEpcKeyDown}
                className="sr-only"
                aria-label="EPC tag input"
              />
              {/* Character boxes display */}
              {epc ? (
                <div className="flex flex-wrap gap-1">
                  {epc.toUpperCase().split('').map((char, i) => (
                    <div
                      key={i}
                      className="w-7 h-9 flex items-center justify-center bg-slate-900/70 border border-green-500/40 rounded text-green-400 font-mono text-sm font-bold"
                    >
                      {char}
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`flex flex-wrap gap-1 ${cooldownActive ? '' : !epc ? 'animate-pulse' : ''}`}>
                  {Array.from({ length: 24 }).map((_, i) => (
                    <div
                      key={i}
                      className={`w-7 h-9 flex items-center justify-center rounded font-mono text-sm ${
                        cooldownActive
                          ? 'bg-amber-900/20 border border-amber-500/20 text-amber-600'
                          : 'bg-slate-900/30 border border-slate-600/40 text-slate-600'
                      }`}
                    >
                      -
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs mt-2" style={{ color: cooldownActive ? '#f59e0b' : '#64748b' }}>
                {cooldownActive
                  ? 'Cooldown active — nearby tags blocked for 1.5s'
                  : epc
                    ? `Tag scanned: ${epc.length} characters`
                    : 'Click here, then place tag on reader'}
              </p>
            </div>

            {/* Error / Success Messages */}
            {error && (
              <div className={`mb-4 p-3 rounded-lg flex items-start gap-2 ${
                error.includes('already tagged')
                  ? 'bg-amber-500/20 border border-amber-500/50'
                  : error.includes('timed out')
                    ? 'bg-orange-500/15 border border-orange-500/40'
                    : 'bg-red-500/10 border border-red-500/30'
              }`}>
                {error.includes('already tagged') ? (
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                )}
                <div className="flex-1">
                  <p className={`text-sm font-medium ${
                    error.includes('already tagged') ? 'text-amber-300' : 'text-red-300'
                  }`}>
                    {error.includes('already tagged') ? '⚠️ ALREADY TAGGED' : error}
                  </p>
                  {error.includes('already tagged') && (
                    <p className="text-sm text-amber-200/80 mt-1">{error}</p>
                  )}
                  {error.includes('timed out') && (
                    <p className="text-xs text-orange-300/70 mt-1">Check your internet connection and try scanning again</p>
                  )}
                </div>
                {/* Retry button for network/timeout errors */}
                {(error.includes('Network error') || error.includes('timed out')) && epc && (
                  <button
                    onClick={() => {
                      setError(null);
                      if (autoLinkRef.current) autoLinkRef.current(epc);
                    }}
                    className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors text-white font-medium shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {successMessage && (
              <div className="mb-4 p-3 bg-green-500/10 border border-green-500/30 rounded-lg flex items-start gap-2 animate-in fade-in duration-300">
                <CheckCircle className="w-5 h-5 text-green-400 shrink-0 mt-0.5" />
                <p className="text-sm text-green-300 flex-1">{successMessage}</p>
                <span className="text-xs text-green-500/50">auto-dismiss</span>
              </div>
            )}

            {/* Encode Button */}
            <button
              onClick={handlePrepareEncode}
              disabled={loading || !epc.trim() || !encodedBy.trim()}
              className="w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-700 disabled:text-slate-500 rounded-lg font-medium transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Linking...
                </>
              ) : (
                <>
                  <Radio className="w-5 h-5" />
                  #{sessionCount + 1} Link Tag to Certificate
                </>
              )}
            </button>
            {autoLinkEnabled && (
              <p className="text-xs text-center text-slate-500 mt-2">
                Auto-link is ON — reader scan will link automatically without clicking this button
              </p>
            )}
          </div>

          {/* Encoded Tags History */}
          <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl border border-slate-700/50 p-6 animate-stagger-2 hover:border-slate-600 transition-all duration-300">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Package className="w-5 h-5 text-green-400" />
              Session History
              {encodedTags.length > 0 && (
                <span className="ml-auto text-sm font-normal text-slate-400">
                  {encodedTags.length} this session / {sessionCount} today
                </span>
              )}
            </h2>

            {encodedTags.length === 0 ? (
              <div className="text-center py-12 text-slate-500">
                <Radio className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p>No tags encoded in this session</p>
                <p className="text-sm mt-1">Encoded tags will appear here</p>
                {sessionCount > 0 && (
                  <p className="text-xs mt-3 text-blue-400/60">
                    {sessionCount} tags encoded today (prior sessions)
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3 max-h-[500px] overflow-y-auto">
                {encodedTags.map((tag, i) => (
                  <div
                    key={i}
                    className="p-3 bg-slate-900/30 rounded-lg border border-slate-700/30"
                  >
                    <div className="flex items-center gap-2 mb-1">
                      {tag.type === 'box' ? (
                        <Box className="w-4 h-4 text-amber-400" />
                      ) : (
                        <Tag className="w-4 h-4 text-blue-400" />
                      )}
                      <span className="font-mono text-xs text-slate-400 truncate max-w-[180px]">
                        {displayEpc(tag.epc)}
                      </span>
                      <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-green-500/20 text-green-400">
                        #{sessionCount - i}
                      </span>
                    </div>
                    {tag.convocationNumber && (
                      <p className="text-sm font-medium text-blue-300 ml-6">
                        {tag.convocationNumber}
                      </p>
                    )}
                    {tag.graduateName && (
                      <p className="text-sm text-slate-400 ml-6">{tag.graduateName}</p>
                    )}
                    {tag.boxId && (
                      <p className="text-xs text-slate-500 ml-6">Box ID: {tag.boxId}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Dialog */}
      {showConfirmDialog && pendingEncode && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 max-w-md w-full">
            <div className="flex items-center gap-3 mb-4">
              <AlertTriangle className="w-6 h-6 text-amber-400" />
              <h3 className="text-lg font-semibold">Confirm Tag Linking</h3>
            </div>

            <div className="space-y-2 mb-6 p-4 bg-slate-900/50 rounded-lg">
              <div className="flex justify-between text-sm">
                <span className="text-slate-400">Tag EPC:</span>
                <span className="font-mono text-xs max-w-[200px] truncate">
                  {displayEpc(pendingEncode.epc)}
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-slate-400">Type:</span>
                <span className="capitalize">{pendingEncode.type}</span>
              </div>
              {pendingEncode.convocationNumber && (
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Conv. Number:</span>
                  <span className="font-mono font-medium text-blue-300">
                    {pendingEncode.convocationNumber}
                  </span>
                </div>
              )}
              {lookupName && (
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Graduate:</span>
                  <span className="text-green-300">{lookupName}</span>
                </div>
              )}
              {pendingEncode.boxId && (
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Box ID:</span>
                  <span>{pendingEncode.boxId}</span>
                </div>
              )}
              <div className="flex justify-between text-sm">
                <span className="text-slate-400">Encoded By:</span>
                <span>{encodedBy}</span>
              </div>
            </div>

            <p className="text-sm text-slate-400 mb-6">
              This will permanently link this physical tag to the{' '}
              {pendingEncode.type === 'graduate' ? 'graduate certificate' : 'box'}. Make sure
              you stick this label on the correct certificate.
            </p>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowConfirmDialog(false);
                  setPendingEncode(null);
                }}
                className="flex-1 py-2.5 px-4 bg-slate-700 hover:bg-slate-600 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmEncode}
                className="flex-1 py-2.5 px-4 bg-blue-600 hover:bg-blue-700 rounded-lg font-medium transition-colors"
              >
                Confirm & Link
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

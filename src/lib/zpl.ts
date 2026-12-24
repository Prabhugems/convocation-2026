/**
 * ZPL (Zebra Programming Language) Template Generator
 * For Zebra ZD230 Thermal Printer
 *
 * Packing Label: 55mm × 65mm (440 x 520 dots at 203 DPI)
 * Badge Label: 100mm × 153mm (803 x 1229 dots at 203 DPI)
 *
 * FIXED: Added label dimensions and media type to prevent over-feeding
 */

export interface ZPLLabelData {
  convocationNumber: string;
  name: string;
  ticketUrl: string;
}

/**
 * ZPL initialization commands for label dimensions
 * Prevents printer from feeding extra labels
 *
 * Commands:
 * ^PW - Print Width in dots
 * ^LL - Label Length in dots
 * ^MNM - Media type: Mark sensing (black bar on backing)
 * ^POI - Print Orientation Inverted (180° rotation)
 * ^LH - Label Home (X,Y offset from top-left)
 * ^MD - Media Darkness (-30 to 30, higher = darker)
 */
const ZPL_PACKING_INIT = ''; // printer permanently configured via ^JUS (PW440, LL520)

const ZPL_BADGE_INIT = `
^PW803
^LL1229
^MNM
^LH10,10
^MD10
`.trim();  // 100mm×153mm, black-mark sensing, with offset and darkness

/**
 * Generate ZPL code for 55mm × 65mm packing label
 *
 * Layout (440 × 520 dots at 203 DPI):
 * - Top: Dr. Name (large, bold)
 * - Bottom-left: QR code (large, scannable)
 * - Bottom-right: Convocation number rotated 90°
 */
export function generatePackingLabel(data: ZPLLabelData): string {
  const convNum = sanitizeZPL(data.convocationNumber || 'N/A');
  const name = truncateForLabel(sanitizeZPL(data.name || 'Unknown'), 20);
  const ticketUrl = sanitizeZPL(data.ticketUrl || '');

  return `^XA
^CI28
${ZPL_PACKING_INIT}
^MD15
^CF0,28
^FO0,60^FB440,1,0,C,0^FDDr. ${name}^FS
^FO130,130^BQN,2,5^FDQA,${ticketUrl}^FS
^CF0,40
^FO0,410^FB440,1,0,C,0^FD${convNum}^FS
^XZ`;
}

/**
 * Generate ZPL for 100mm × 153mm badge
 *
 * FIXED: Content shrunk to 75% to fit properly
 * FIXED: Includes label dimensions to prevent over-feeding
 */
export function generateBadgeLabel(data: ZPLLabelData & { course?: string }): string {
  const convNum = sanitizeZPL(data.convocationNumber || 'N/A');
  // Truncate long names to fit on badge (max 28 chars)
  const name = truncateForLabel(sanitizeZPL(data.name || 'Unknown'), 28);
  const course = sanitizeZPL(data.course || 'FMAS Course');
  const ticketUrl = sanitizeZPL(data.ticketUrl || '');

  // Shrunk content sizes (75% of original)
  return `^XA
^CI28
${ZPL_BADGE_INIT}
^CF0,38
^FO50,60^FDCONVOCATION 2026^FS
^CF0,24
^FO50,110^FD${course}^FS
^CF0,32
^FO50,150^FDDr. ${name}^FS
^FO180,200^BQN,2,6^FDQA,${ticketUrl}^FS
^CF0,28
^FO50,420^FD${convNum}^FS
^CF0,14
^FO50,470^FDCollect your certificate on 28th August 2026^FS
^FO50,495^FDat AMASI Office (Venue)^FS
^XZ`;
}

/**
 * Generate ZPL calibration command
 * Call this once when loading new label stock
 */
export function generateCalibrationCommand(): string {
  return `^XA^MNM^XZ~JC^XA^JUS^XZ`;
  // ^MNM = Set media type to mark sensing
  // ~JC = Calibrate label length sensor
  // ^JUS = Save settings to printer
}

/**
 * Generate ZPL command to clear print queue
 * Use when print queue is stuck
 */
export function generateClearQueueCommand(): string {
  return `~JA^XA^XZ`;
  // ~JA = Cancel all queued jobs
  // ^XA^XZ = Empty format to clear buffer
}

/**
 * Truncate long text for label display
 * Prevents text overflow on small labels
 */
export function truncateForLabel(text: string, maxLength: number = 25): string {
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength - 2) + '..';
}

/**
 * Sanitize text for ZPL to prevent injection
 */
function sanitizeZPL(text: string): string {
  // Remove ZPL control characters and limit length
  return text
    .replace(/[\^~]/g, '') // Remove ZPL special chars
    .replace(/[\x00-\x1F\x7F]/g, '') // Remove control chars
    .slice(0, 100); // Limit length
}

// Label printer keywords — used to find the right CUPS printer (not HP LaserJet)
const LABEL_PRINTER_KEYWORDS = ['honeywell', 'zebra', 'barcode', '4barcode', 'zd230', 'zd420', 'pc42', 'tsc', 'godex', 'sato'];

/**
 * Pick the printer to use from the enabled, USB-connected ones.
 * Priority: label printer that is the system default > first label printer
 * by keyword > system default > first available
 */
function pickLabelPrinter(candidates: string[], defaultPrinter: string | null): string {
  const isLabelPrinter = (name: string) =>
    LABEL_PRINTER_KEYWORDS.some((kw) => name.toLowerCase().includes(kw));
  const labelPrinters = candidates.filter(isLabelPrinter);
  const pool = labelPrinters.length > 0 ? labelPrinters : candidates;

  if (labelPrinters.length === 0) {
    console.log('[Print USB] Warning: no known label printer found among USB printers');
  }

  return defaultPrinter && pool.includes(defaultPrinter) ? defaultPrinter : pool[0];
}

/**
 * Decide which CUPS printer a USB job goes to
 *
 * Printer selection priority:
 *   1. cupsName argument, then CUPS_PRINTER (or CUPS_PRINTER_NAME) env var
 *   2. Enabled usb:// label printer (Honeywell, Zebra, etc.), system default first
 *   3. System default destination, IF it has a usb:// device URI and is enabled
 *   4. First enabled printer with a usb:// device URI
 *
 * The old logic preferred any system default — which silently sent jobs
 * to whichever printer was last set as default (often a stale network or
 * disconnected device) instead of the printer actually plugged in now.
 */
export async function resolveUSBPrinter(
  cupsName?: string
): Promise<{ success: true; printerName: string } | { success: false; error: string }> {
  const { exec } = await import('child_process');

  const run = (cmd: string) =>
    new Promise<string>((resolve, reject) => {
      exec(cmd, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    });

  let printerName = '';

  try {
    const override = cupsName || process.env.CUPS_PRINTER || process.env.CUPS_PRINTER_NAME;
    if (override) {
      printerName = override;
    } else {
      const [lpvOut, lppOut] = await Promise.all([run('lpstat -v'), run('lpstat -p')]);

      const usbPrinters: string[] = [];
      for (const line of lpvOut.split('\n')) {
        const m = line.match(/^device for ([^:]+):\s*(usb:\/\/.+)$/);
        if (m) usbPrinters.push(m[1].trim());
      }

      if (usbPrinters.length === 0) {
        return { success: false, error: 'No USB printers found in CUPS. Is the printer connected via USB?' };
      }

      const enabled = new Set<string>();
      for (const line of lppOut.split('\n')) {
        const m = line.match(/^printer (\S+) .* enabled/);
        if (m) enabled.add(m[1]);
      }

      const candidates = usbPrinters.filter((p) => enabled.has(p));
      if (candidates.length === 0) {
        return { success: false, error: 'No enabled USB printer found in CUPS' };
      }

      let defaultPrinter: string | null = null;
      try {
        const defOut = await run('lpstat -d');
        const m = defOut.match(/system default destination:\s*(\S+)/);
        if (m) defaultPrinter = m[1];
      } catch {
        // no system default — fall through
      }

      printerName = pickLabelPrinter(candidates, defaultPrinter);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `Failed to query CUPS: ${msg}` };
  }

  // Validate printer name before passing to shell — CUPS names are limited to
  // letters, digits, underscores, hyphens, dots
  if (!/^[A-Za-z0-9_.\-]+$/.test(printerName)) {
    return { success: false, error: `Invalid CUPS printer name: ${printerName}` };
  }

  return { success: true, printerName };
}

/**
 * Send ZPL to USB-connected printer via CUPS (lp command)
 * Uses raw mode to send ZPL directly without driver processing
 */
async function sendToPrinterUSB(
  zplCode: string,
  cupsName?: string
): Promise<{ success: boolean; error?: string; printerUsed?: string }> {
  const selected = await resolveUSBPrinter(cupsName);
  if (!selected.success) return selected;

  const { printerName } = selected;
  const { exec } = await import('child_process');

  console.log(`[Print USB] Sending ZPL to CUPS printer: ${printerName}`);

  return new Promise((resolve) => {
    const child = exec(
      `lp -d ${printerName} -o raw`,
      (err, stdout) => {
        if (err) {
          console.error(`[Print USB] Error: ${err.message}`);
          resolve({ success: false, error: `USB print error (${printerName}): ${err.message}` });
        } else {
          console.log(`[Print USB] Success: ${stdout.trim()}`);
          resolve({ success: true, printerUsed: printerName });
        }
      }
    );

    if (child.stdin) {
      child.stdin.write(zplCode);
      child.stdin.end();
    }
  });
}

/**
 * Send ZPL to printer via TCP or USB
 * Set printerIP to "USB" to print via USB-connected printer (CUPS);
 * cupsName optionally names the CUPS printer to use in that mode
 * Returns success/error status
 */
export async function sendToPrinter(
  zplCode: string,
  printerIP: string,
  printerPort: number = 9100,
  cupsName?: string
): Promise<{ success: boolean; error?: string; printerUsed?: string }> {
  // USB mode: send via CUPS lp command
  if (printerIP.toUpperCase() === 'USB') {
    return sendToPrinterUSB(zplCode, cupsName);
  }

  // Network mode: send via TCP
  const net = await import('net');

  return new Promise((resolve) => {
    const client = new net.Socket();

    // Set timeout
    client.setTimeout(5000);

    client.connect(printerPort, printerIP, () => {
      client.write(zplCode, 'utf8', (err) => {
        if (err) {
          client.destroy();
          resolve({ success: false, error: `Write error: ${err.message}` });
        } else {
          client.end();
          resolve({ success: true });
        }
      });
    });

    client.on('error', (err) => {
      resolve({ success: false, error: `Connection error: ${err.message}` });
    });

    client.on('timeout', () => {
      client.destroy();
      resolve({ success: false, error: 'Connection timeout' });
    });
  });
}

/**
 * Default printer settings
 */
export const DEFAULT_PRINTER_SETTINGS = {
  ip: '10.0.1.13',
  port: 9100,
  labelWidth: 3, // inches
  labelHeight: 2, // inches
};

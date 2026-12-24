import { NextRequest, NextResponse } from 'next/server';
import { sendToPrinter, resolveUSBPrinter, DEFAULT_PRINTER_SETTINGS } from '@/lib/zpl';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

interface RawPrintRequest {
  zpl: string;
  printerIP?: string;
  printerPort?: number;
}

/**
 * POST /api/print/zpl/raw
 *
 * Send raw ZPL code directly to a Zebra printer via TCP.
 * Used for mobile printing where Browser Print is not available.
 */
export async function POST(request: NextRequest) {
  try {
    const body: RawPrintRequest = await request.json();

    const {
      zpl,
      printerIP = DEFAULT_PRINTER_SETTINGS.ip,
      printerPort = DEFAULT_PRINTER_SETTINGS.port,
    } = body;

    // Validate ZPL code
    if (!zpl || typeof zpl !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Missing or invalid ZPL code' },
        { status: 400 }
      );
    }

    // Basic ZPL validation - should start with ^XA and end with ^XZ
    if (!zpl.includes('^XA') || !zpl.includes('^XZ')) {
      return NextResponse.json(
        { success: false, error: 'Invalid ZPL format: must contain ^XA and ^XZ' },
        { status: 400 }
      );
    }

    console.log(`[Print API Raw] Sending ZPL to ${printerIP}:${printerPort}`);
    console.log(`[Print API Raw] ZPL length: ${zpl.length} bytes`);

    // Send to printer
    const result = await sendToPrinter(zpl, printerIP, printerPort);

    if (result.success) {
      console.log(`[Print API Raw] Print successful`);
      return NextResponse.json({
        success: true,
        message: 'Label printed successfully',
        printer: { ip: printerIP, port: printerPort },
      });
    } else {
      console.error(`[Print API Raw] Print failed: ${result.error}`);
      return NextResponse.json(
        {
          success: false,
          error: result.error,
          printer: { ip: printerIP, port: printerPort },
        },
        { status: 500 }
      );
    }
  } catch (error) {
    console.error('[Print API Raw] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to print label' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/print/zpl/raw
 *
 * Diagnostic: list all CUPS printers and their status
 * Use ?test=1 to send a test label to the detected label printer
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const sendTest = searchParams.get('test') === '1';
  const targetPrinter = searchParams.get('printer');

  try {
    const { stdout: lpstatOut } = await execAsync('lpstat -p -d');
    const { stdout: lpstatAccept } = await execAsync('lpstat -a');

    // Parse printers
    const printerLines = lpstatOut.split('\n').filter(l => l.startsWith('printer '));
    const printers = printerLines.map(line => {
      const parts = line.split(' ');
      const name = parts[1];
      const isEnabled = line.includes('enabled');
      const isIdle = line.includes('idle');
      return { name, enabled: isEnabled, idle: isIdle, raw: line.trim() };
    });

    // Detect default
    const defaultMatch = lpstatOut.match(/system default destination: (.+)/);
    const defaultPrinter = defaultMatch ? defaultMatch[1].trim() : null;

    // Find label printer
    const labelKeywords = ['honeywell', 'zebra', 'barcode', '4barcode', 'zd', 'pc42', 'tsc'];
    const labelPrinters = printers.filter(p =>
      labelKeywords.some(kw => p.name.toLowerCase().includes(kw))
    );

    const result: Record<string, unknown> = {
      success: true,
      allPrinters: printers,
      defaultPrinter,
      labelPrinters: labelPrinters.map(p => p.name),
      recommendedPrinter: labelPrinters.length > 0 ? labelPrinters[0].name : defaultPrinter,
    };

    // Send test print if requested
    if (sendTest) {
      // Same selection as real label jobs, unless a printer was requested
      const selected = await resolveUSBPrinter(targetPrinter || undefined);
      if (!selected.success) {
        return NextResponse.json({ ...result, testPrint: selected });
      }
      const { printerName } = selected;

      const testZpl = `^XA
^CI28
^CF0,30
^FO30,30^FD*** TEST PRINT ***^FS
^CF0,22
^FO30,80^FDPrinter: ${printerName}^FS
^FO30,110^FDTime: ${new Date().toLocaleString()}^FS
^FO30,140^FDConvocation 2026^FS
^CF0,18
^FO30,180^FDIf you see this, ZPL is working!^FS
^XZ`;

      const printResult = await sendToPrinter(testZpl, 'USB', undefined, printerName);
      result.testPrint = { ...printResult, printerName };
    }

    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: `Failed to query CUPS: ${error instanceof Error ? error.message : error}`,
    }, { status: 500 });
  }
}

import QRCode from 'qrcode';

/** The QR code for a URL, as an SVG that scales to its box. */
export async function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
}

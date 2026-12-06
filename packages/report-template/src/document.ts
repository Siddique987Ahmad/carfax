/**
 * The report component without the PDF renderer (web/03, web/09): for React apps that render it
 * themselves. Doesn't import react-dom/server, which Next.js refuses in server components.
 */
export {
  ReportDocument,
  type ReportDocumentProps,
  type ReportVerification,
} from './ReportDocument';
export { qrSvg } from './qr';

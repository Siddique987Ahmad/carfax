import { ImageResponse } from 'next/og';

export const alt = 'Car history: service and mileage records from partner workshops';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/**
 * The image WhatsApp and social apps show for a shared link (web/03). Latin text only, in both
 * languages: the OG renderer has no Nastaliq font, and the image must be small.
 */
export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: 80,
        background: '#ffffff',
        borderTop: '24px solid #1d64d8',
        fontFamily: 'sans-serif',
      }}
    >
      <div style={{ fontSize: 36, color: '#1d64d8', fontWeight: 700 }}>Car history · Pakistan</div>
      <div
        style={{ fontSize: 68, fontWeight: 700, color: '#0f172a', marginTop: 24, lineHeight: 1.1 }}
      >
        Is the mileage real? Was it in an accident?
      </div>
      <div style={{ fontSize: 34, color: '#475569', marginTop: 28 }}>
        Service and odometer history from partner workshops, before you buy.
      </div>
    </div>,
    size,
  );
}

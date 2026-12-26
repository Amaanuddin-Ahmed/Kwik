import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * Crisp black-on-white vector QR code with generous 4-module quiet zone (Section 06 S05).
 * Always stays `#000000` on `#FFFFFF` in both light and dark themes. No decorative overlays!
 */
export function QrCodeSvg({
  value,
  size = 248,
  label = 'QR code',
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const [svgMarkup, setSvgMarkup] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toString(value, {
      type: 'svg',
      margin: 4, // Explicit 4-module quiet zone!
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#FFFFFF' },
      width: size,
    })
      .then((svg) => {
        if (active) setSvgMarkup(svg);
      })
      .catch(() => {
        if (active) setSvgMarkup('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!svgMarkup) {
    return (
      <div
        role="img"
        aria-label={label}
        style={{
          width: size,
          height: size,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#FFFFFF',
          color: '#142821',
          fontSize: 14,
        }}
      >
        Generating code…
      </div>
    );
  }

  return (
    <div
      className="qr-svg-wrap"
      role="img"
      aria-label={label}
      style={{ width: size, height: size, maxWidth: '100%' }}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}

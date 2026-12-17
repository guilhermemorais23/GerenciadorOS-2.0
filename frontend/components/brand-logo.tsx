/**
 * Logo do OSmart: engrenagem com chave inglesa e um arco azul, dentro de um
 * quadrado arredondado com borda azul brilhante. Desenhada em SVG para ficar nítida em
 * qualquer tamanho (menu, menu recolhido e login).
 */

/** Ângulos dos 8 dentes da engrenagem. */
const TEETH = [0, 45, 90, 135, 180, 225, 270, 315];

/** Só o ícone (usado sozinho quando o menu está recolhido). */
export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <div className="brand-mark" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 32 32" width={size * 0.78} height={size * 0.78}>
        <defs>
          <linearGradient id="brand-gear" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="1" stopColor="#b9c9df" />
          </linearGradient>
        </defs>
        {/* Engrenagem: dentes + corpo + furo central */}
        <g fill="url(#brand-gear)">
          {TEETH.map((angle) => (
            <rect
              key={angle}
              x="13.6"
              y="3.2"
              width="4.8"
              height="5"
              rx="1"
              transform={`rotate(${angle} 16 15)`}
            />
          ))}
          <circle cx="16" cy="15" r="8.6" />
        </g>
        <circle cx="16" cy="15" r="4.6" fill="#0a1830" />
        {/* Chave inglesa atravessando a engrenagem na diagonal */}
        <path
          d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
          transform="translate(7.2 6.6) scale(0.62)"
          fill="#eef3fb"
          stroke="#0a1830"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {/* Arco azul por baixo */}
        <path
          d="M4.5 25.5 C 11 30, 23 28, 29.5 17.5"
          fill="none"
          stroke="#2b9bff"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

/** Ícone + nome "OSmart / Gestão de serviços". */
export function BrandLogo({ size = 36, showText = true }: { size?: number; showText?: boolean }) {
  return (
    <>
      <BrandMark size={size} />
      {showText && (
        <div className="brand-text">
          <b>OSmart</b>
          <span>Gestão de serviços</span>
        </div>
      )}
    </>
  );
}

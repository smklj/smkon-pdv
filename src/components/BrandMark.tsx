type BrandMarkProps = {
  className?: string;
  size?: number;
  title?: string;
};

/**
 * Monograma oficial SMKON sem bordas, caixas, molduras ou sombras artificiais.
 * Renderizado como SVG puro com viewBox preciso para nitidez em qualquer resolução.
 */
export function BrandMark({ className = "", size, title = "SMKON" }: BrandMarkProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
    >
      <path
        d="M66.8 18.5H39.4C29.7 18.5 23.2 24.4 23.2 33.1C23.2 41.6 29.4 47.2 39.2 47.2H47.6C53.6 47.2 57.4 50.4 57.4 55.6V59.2L65.4 51.3C64.6 43.2 58.2 38.6 48.2 38.6H39.4C34.4 38.6 31.4 36.4 31.4 33C31.4 29.5 34.4 27.1 39.6 27.1H61.8L66.8 18.5Z"
        fill="currentColor"
      />
      <path
        d="M17.5 35.5V82H26.2V52.5L47.8 73.6L81.5 39.8H69.5L47.8 61.5L17.5 35.5Z"
        fill="currentColor"
      />
      <path
        d="M64.2 59.8L57.8 66.2L73.6 82H85.8L64.2 59.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

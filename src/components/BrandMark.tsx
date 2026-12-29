type BrandMarkProps = {
  className?: string;
  size?: number;
  title?: string;
};

/**
 * Monograma oficial SMKON (dourado, fundo transparente).
 * Usa a arte oficial em `public/branding/monogram-gold.webp` para manter
 * exatamente o desenho da marca em qualquer resolução.
 */
export function BrandMark({ className = "", size, title = "SMKON" }: BrandMarkProps) {
  return (
    <img
      className={className}
      src="./branding/monogram-gold.webp"
      width={size}
      height={size}
      alt={title}
      draggable={false}
    />
  );
}

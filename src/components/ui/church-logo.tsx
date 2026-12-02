import Image from 'next/image';
import { cn } from '@/lib/utils';

type ChurchLogoProps = {
  alt?: string;
  className?: string;
  /**
   * CSS width the logo occupies at its largest rendered size. The source asset
   * is 256x256 but the app only renders it as an icon (20-32px), so without a
   * `sizes` hint next/image assumes a viewport-wide slot and the browser can
   * pick a much larger candidate than the icon needs. Callers that render the
   * logo larger than 32px should pass a matching value.
   */
  sizes?: string;
};

export function ChurchLogo({
  alt = 'Jesus Our Hope International Assemblies logo',
  className,
  sizes = '32px',
}: ChurchLogoProps) {
  return (
    <Image
      src="/icon-removebg-preview.png"
      alt={alt}
      width={256}
      height={256}
      sizes={sizes}
      className={cn('object-contain', className)}
    />
  );
}

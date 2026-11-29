import Image from 'next/image';
import { cn } from '@/lib/utils';

type ChurchLogoProps = {
  alt?: string;
  className?: string;
};

export function ChurchLogo({
  alt = 'Jesus Our Hope International Assemblies logo',
  className,
}: ChurchLogoProps) {
  return (
    <Image
      src="/icon-removebg-preview.png"
      alt={alt}
      width={256}
      height={256}
      className={cn('object-contain', className)}
    />
  );
}

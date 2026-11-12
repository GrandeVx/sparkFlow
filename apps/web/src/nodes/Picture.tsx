import { useEffect, useRef, useState } from 'react';
import { fileUrl } from '../api/studio';
import { useThumb } from './thumbs';

// A picture on the canvas, through the server's copy `width` px wide (thumbs.ts), read once it comes near the screen;
// the picture itself when there is no copy.
export function Picture({ path, width, alt = '', title, className }: { path: string; width: number; alt?: string; title?: string; className: string }) {
  const element = useRef<HTMLImageElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (target === null || near) return;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { rootMargin: '50%' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [near]);
  const thumb = useThumb(near ? path : null, width);
  const src = thumb === undefined ? undefined : (thumb ?? fileUrl(path));
  return <img ref={element} src={src} alt={alt} title={title} decoding="async" draggable={false} className={className} />;
}

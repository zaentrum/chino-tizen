// An addon's picture (docs/chino, addons in the apps, 19.3.4): two wide and
// three high, from the address portal-api sealed for the addon on the
// connected server, asked without the bearer, a stream token or a cookie,
// kept in no cache, and shown as an object URL only while it shows
// (@/lib/contributionCalls loadPicture). Anything else - no picture, one
// that doesn't load - is the stand-in for a title without artwork, as the
// library's cards draw it. It says nothing to a screen reader: the title
// beside it names the thing. Its shape is a padding, which a percentage
// measures by the width: older engines know no `aspect-ratio`.
import { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { authStore } from '@/auth/session';
import { loadPicture } from '@/lib/contributionCalls';

export function AddonPicture({ picture, className = '' }: { picture: string; className?: string }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!picture) return undefined;
    let live = true;
    let made: string | null = null;
    void loadPicture(authStore.getApiBase(), picture, (blob) => URL.createObjectURL(blob)).then((u) => {
      if (!u) return;
      if (!live) {
        URL.revokeObjectURL(u);
        return;
      }
      made = u;
      setUrl(u);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [picture]);
  return (
    <div className={`relative overflow-hidden bg-surface-2 pt-[150%] ${className}`} aria-hidden="true">
      {url ? (
        <img src={url} alt="" className="absolute left-0 top-0 h-full w-full object-cover" data-picture="shown" />
      ) : (
        <div className="absolute left-0 top-0 flex h-full w-full items-center justify-center text-border-2" data-picture="stand-in">
          <ImageIcon className="h-8 w-8" />
        </div>
      )}
    </div>
  );
}

export default AddonPicture;

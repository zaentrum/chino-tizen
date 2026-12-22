// Left navigation rail — the persistent spine of every non-player screen.
// Layout mirrors chino-androidtv's TvSideRail (and chino-web's Sidebar): the
// `>c` brand mark up top, House / Film / Tv / Bookmark / Zap stacked in the
// middle, Settings pinned at the bottom. Each item is a focusable icon cell;
// ENTER navigates via @/router. The active route's cell carries the surface
// fill + accent glyph so the user always knows where they are; D-pad focus
// adds the ring (data-focused) on top.
//
// **more** (docs/chino, addons in the apps, 19.5.5, figure 19.18) stands over
// Settings while the server offers a page of an addon: a TV's avatar opens
// who's watching, so the pages are behind it. It is current while it or one
// of the pages shows.
import {
  House,
  Film,
  Tv,
  Bookmark,
  Zap,
  Ellipsis,
  Settings as SettingsIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { navigate } from '@/router';
import type { RailItem as FrameItem } from '@/components/Frame';
import { useFocusable } from '@/tv/focus';
import { MORE, MORE_PATH, pagesInMore } from '@/lib/addonPages';
import { useContributions } from '@/state/contributions';

/** The focusKeys of the rail's Home and **more**: a screen gives the focus to
 *  them while it has nothing of its own to give it to. */
export const RAIL_HOME_KEY = 'rail/home';
export const RAIL_MORE_KEY = 'rail/more';
/** The focusKey of the rail's Settings: LEFT on a row of settings' addons
 *  goes to it. */
export const RAIL_SETTINGS_KEY = 'rail/settings';

interface SideRailProps {
  /** The frame's item of the screen, lit on the rail where the rail has it;
   *  null for none. */
  current: FrameItem | null;
}

interface RailItemProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  active: boolean;
  to: string;
  focusKey?: string;
}

function RailItem({ icon: Icon, label, active, to, focusKey }: RailItemProps) {
  const { ref, focused } = useFocusable({ onEnter: () => navigate(to), focusKey });
  return (
    <div
      ref={ref}
      data-focused={focused}
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`flex h-12 w-12 cursor-default items-center justify-center rounded-lg transition-colors ${
        active ? 'bg-surface' : ''
      } ${focused ? 'bg-surface-2' : ''}`}
    >
      <Icon
        className={`h-6 w-6 ${active || focused ? 'text-accent' : 'text-muted'}`}
      />
    </div>
  );
}

export function SideRail({ current }: SideRailProps) {
  const { contributions } = useContributions();
  const more = pagesInMore(contributions).length > 0;
  return (
    <nav data-focus-own-column="" className="flex h-screen w-20 shrink-0 flex-col border-r border-border-2 bg-bg">
      {/* Logo cell — 64px tall with its own bottom divider, forming the L with
          the top bar's bottom divider. */}
      <div className="flex h-16 items-center justify-center border-b border-border-2">
        <span className="text-2xl font-bold text-accent">&gt;c</span>
      </div>

      {/* Primary nav — stacked, centred. */}
      <div className="flex flex-1 flex-col items-center space-y-2 px-4 pt-4">
        <RailItem icon={House} label="Home" active={current === 'home'} to="/" focusKey={RAIL_HOME_KEY} />
        <RailItem
          icon={Film}
          label="Movies"
          active={current === 'movies'}
          to="/browse/movie"
        />
        <RailItem
          icon={Tv}
          label="Series"
          active={current === 'shows'}
          to="/browse/series"
        />
        <RailItem
          icon={Bookmark}
          label="Watchlist"
          active={current === 'watchlist'}
          to="/watchlist"
        />
        <RailItem icon={Zap} label="Zap" active={current === 'zap'} to="/zap" />
      </div>

      {/* More, while the server offers a page, and Settings pinned at the
          bottom. */}
      <div className="flex flex-col items-center justify-center p-4">
        {more ? (
          <div className="mb-2">
            <RailItem
              icon={Ellipsis}
              label={MORE}
              active={current === 'more'}
              to={MORE_PATH}
              focusKey={RAIL_MORE_KEY}
            />
          </div>
        ) : null}
        <RailItem
          icon={SettingsIcon}
          label="Settings"
          active={current === 'settings'}
          to="/settings"
          focusKey={RAIL_SETTINGS_KEY}
        />
      </div>
    </nav>
  );
}

export default SideRail;

// App root + boot gate. The onboarding screens (AddServer, DeviceCode) each
// navigate('/') after their step and rely on THIS gate to decide what comes
// next, so the gate reads serverConfig + auth state fresh on every render and
// re-renders on navigation (useRoute subscribes to popstate) and when a server
// is saved or forgotten, which on the start path changes no path:
//
//   no server configured        -> AddServerScreen   (sets config, navigate('/'))
//   no account left on the TV   -> DeviceCodeScreen  (device flow, navigate('/'))
//   no account open, or /who    -> who's watching (and its add account)
//   an account open             -> MainApp (route switch + per-screen shell)
//
// FocusProvider installs the single global D-pad keydown handler; AuthProvider
// runs the background token-refresh timer.

import { useEffect, useSyncExternalStore } from 'react';
import { FocusProvider } from './tv/focus';
import { AuthProvider, authStore, useAuth } from './auth/session';
import { serverConfigStore } from './state/serverConfig';
import { useNoticesPolling } from './state/notices';
import { useContributionsReading } from './state/contributions';
import { useRoute, matchRoute, navigate } from './router';
import { awayAsks } from './lib/accountLock';
import Spinner from './components/Spinner';
import NetworkNotice from './components/NetworkNotice';

import AddServerScreen from './screens/onboarding/AddServerScreen';
import DeviceCodeScreen from './screens/onboarding/DeviceCodeScreen';
import AccountPickerScreen from './screens/onboarding/AccountPickerScreen';

import HomeScreen from './screens/HomeScreen';
import BrowseScreen from './screens/BrowseScreen';
import DetailScreen from './screens/DetailScreen';
import SearchScreen from './screens/SearchScreen';
import PersonScreen from './screens/PersonScreen';
import WatchlistScreen from './screens/WatchlistScreen';
import SettingsScreen, { useCrashDrain } from './screens/SettingsScreen';
import DeleteAccountScreen from './screens/DeleteAccountScreen';
import PrivacyScreen from './screens/PrivacyScreen';
import NoticesScreen from './screens/NoticesScreen';
import ZapScreen from './screens/ZapScreen';
import PlayerScreen from './screens/PlayerScreen';
import MoreScreen from './screens/MoreScreen';
import AddonPageScreen from './screens/AddonPageScreen';

/** Picks the screen for the current route. Detail and the player take their
 *  ids as props; the other id/param screens read useRoute() themselves. */
function MainApp(): JSX.Element {
  const { path } = useRoute();
  const { name, params } = matchRoute(path);
  // What addons told the signed-in person, kept current while they are
  // signed in — this tree is mounted only then — for the top bar's bell.
  const { account } = useAuth();
  useNoticesPolling(account?.sub ?? null);
  // What the server's addons add, for the account active on this server,
  // kept current the same way (@/state/contributions).
  useContributionsReading(account?.sub ?? null, authStore.getApiBase());
  switch (name) {
    case 'browse':
      return <BrowseScreen />;
    case 'detail':
      // Not keyed by the id: one title's screen opened from another's is the
      // same screen, loading anew, and it draws no addon sections while it
      // loads (@/components/addons/TitleSections).
      return <DetailScreen id={params.id} />;
    case 'search':
      return <SearchScreen />;
    case 'person':
      return <PersonScreen />;
    case 'watchlist':
      return <WatchlistScreen />;
    case 'settings':
    case 'privacy':
      // The privacy policy lies over settings, which stays as it was: BACK
      // comes back to it with the focus on the row that opened the page.
      return (
        <>
          <SettingsScreen />
          {name === 'privacy' ? <PrivacyScreen /> : null}
        </>
      );
    case 'deleteAccount':
      return <DeleteAccountScreen />;
    case 'addAccount':
      return <DeviceCodeScreen adding />;
    case 'notices':
      return <NoticesScreen />;
    case 'zap':
      return <ZapScreen />;
    case 'more':
      return <MoreScreen />;
    case 'addon':
      // Keyed by the page and what opened it: another page is a fresh one.
      return <AddonPageScreen key={path} />;
    case 'player':
      // Keyed by the item: the next episode (auto-play, "Next episode") is a
      // fresh player, not the last one's refs — its resume position, watched
      // and auto-advance guards would otherwise carry over to the new title.
      return <PlayerScreen key={params.id} itemId={params.id} />;
    case 'trailer':
      // A title's extra, its trailer, in the same player, in its extra mode:
      // the same controls, menus and keys, and nothing of the title's own —
      // no progress, no watched state (@/lib/playMode). Keyed by both ids.
      return (
        <PlayerScreen
          key={`${params.itemId}/${params.extraId}`}
          itemId={params.itemId}
          extraId={params.extraId}
        />
      );
    case 'home':
    default:
      return <HomeScreen />;
  }
}

/** Back at the front after 15 minutes or more away, with a code on one of the
 *  TV's accounts: who's watching asks again (docs/chino, start, 3.5.5;
 *  @/lib/accountLock's awayAsks says when). It closes the open account itself (@/screens/onboarding/AccountPickerScreen),
 *  once the screen that was open has gone. */
function useAskAfterAway(): void {
  useEffect(() => {
    let hiddenAt: number | null = null;
    const seen = (): void => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const since = hiddenAt;
      hiddenAt = null;
      const open = authStore.getActiveAccount() !== null;
      if (awayAsks(authStore.getAccounts(), since, Date.now(), open)) navigate('/who?lock');
    };
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, []);
}

/** The boot gate — reactive to route changes (via useRoute) and auth state. */
function Root(): JSX.Element {
  const { path } = useRoute(); // re-render the gate whenever navigate()/back() changes the path
  const auth = useAuth();
  useCrashDrain(); // install crash drain + flush pending reports once, at root
  useAskAfterAway();

  const hasServer = useSyncExternalStore(serverConfigStore.subscribe, () => serverConfigStore.get() != null);
  const route = matchRoute(path).name;
  if (hasServer && auth.status === 'authed' && route !== 'who') return <MainApp />;

  // Before sign-in the privacy policy lies over the screen it was opened
  // from, which stays mounted under it: BACK finds that screen as it was (a
  // sign-in code that was showing is still the same code).
  const privacy = route === 'privacy' ? <PrivacyScreen /> : null;
  let screen: JSX.Element;
  if (!hasServer) screen = <AddServerScreen />;
  else if (auth.status === 'loading') screen = <Spinner fullscreen label="Starting…" />;
  // No account left to choose: none on the TV, or only one whose sign-in has
  // ended.
  else if (auth.accounts.length === 0 || (auth.accounts.length === 1 && auth.accounts[0].ended))
    screen = <DeviceCodeScreen key="sign-in" />;
  else if (route === 'addAccount') screen = <DeviceCodeScreen key="add" adding />;
  else screen = <AccountPickerScreen />;
  return (
    <>
      {screen}
      {privacy}
    </>
  );
}

export default function App(): JSX.Element {
  return (
    <FocusProvider>
      <AuthProvider>
        <Root />
        <NetworkNotice />
      </AuthProvider>
    </FocusProvider>
  );
}

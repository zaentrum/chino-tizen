// The templates' harness: one contribution of the server's list, in its
// place, at the TV's size - as a screen of the app will hold it - so the
// screen tests drive it with the remote against the fake server. The app's
// own wiring throughout: the list read with the account's bearer, the
// content asked in its place, the pictures, the focus engine.
//
//   /harness/?addon=sample&key=find&place=group&values={"words":"el"}&now=<ms>
//
// `now` fixes the time a list's row says how long ago from. What a card or a
// row opens, and a page gone, are written into [data-harness] for the test,
// and how often the page was told it is gone into [data-gone].
// window.accounts chooses or removes an account, as who's watching does, or
// signs one out and in again at once; window.contributions is the wiring's
// calls and reads, for an account the test names.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { AuthProvider, authStore, useAuth } from '@/auth/session';
import { FocusProvider } from '@/tv/focus';
import { findContribution, type Contribution } from '@/lib/contributions';
import type { ContentOpen, Place } from '@/lib/contributionContent';
import { calls, readFor, useContributions, useContributionsReading } from '@/state/contributions';
import { AddonContent, PageShown, useContentPlace } from '@/components/addons/AddonPlace';
import { AddonHeading } from '@/components/addons/AddonTemplates';

const params = new URLSearchParams(window.location.search);
const ADDON = params.get('addon') ?? 'sample';
const KEY = params.get('key') ?? '';
const PLACE = (params.get('place') ?? 'page') as Place;
const VALUES = JSON.parse(params.get('values') ?? '{}') as Record<string, string>;
const NOW = Number(params.get('now') ?? Date.now());

function InPlace({ c, onOpen, onGone }: { c: Contribution; onOpen: (open: ContentOpen) => void; onGone: () => void }) {
  const { shown, retry } = useContentPlace(c, PLACE, VALUES);
  if (PLACE === 'page') {
    return (
      <div>
        {c.slot === 'detail' ? null : <AddonHeading page addonTitle={c.addonTitle} title={c.title} />}
        <PageShown c={c} shown={shown} retry={retry} onGone={onGone} now={NOW} onOpen={onOpen} />
      </div>
    );
  }
  // A group in search and a section on a title's screen show their content
  // and nothing else.
  if (shown.shows !== 'content') return null;
  return (
    <section data-place={PLACE}>
      <AddonHeading addonTitle={c.addonTitle} title={c.title} />
      <AddonContent content={shown.content} addonTitle={c.addonTitle} keyPrefix={PLACE} now={NOW} onOpen={onOpen} focusFirst />
    </section>
  );
}

function Harness() {
  const { account } = useAuth();
  useContributionsReading(account ? account.sub : null, authStore.getApiBase());
  const view = useContributions();
  const [said, setSaid] = useState('');
  const [gone, setGone] = useState(0);
  const c = findContribution(view.contributions, ADDON, KEY);
  return (
    <div className="min-h-screen bg-bg px-12 py-8 text-text">
      {c ? (
        <InPlace
          c={c}
          onOpen={(open) => setSaid(`open ${JSON.stringify(open)}`)}
          onGone={() => {
            setSaid('gone');
            setGone((n) => n + 1);
          }}
        />
      ) : null}
      <div data-harness={said} data-gone={gone} data-known={view.known.kind} style={{ display: 'none' }} />
    </div>
  );
}

(window as unknown as { accounts: unknown }).accounts = {
  choose: (sub: string) => authStore.setActive(sub),
  remove: (sub: string) => authStore.remove(sub),
  again: (sub: string) => {
    const account = authStore.getAccounts().find((a) => a.sub === sub);
    authStore.remove(sub);
    if (account) authStore.addOrUpdate(account, true);
  },
};
(window as unknown as { contributions: unknown }).contributions = { calls, readFor };

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <FocusProvider>
      <AuthProvider>
        <Harness />
      </AuthProvider>
    </FocusProvider>,
  );
}

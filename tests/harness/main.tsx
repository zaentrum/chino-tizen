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
//
//   /harness/?part=question|question-danger|row-actions|warning|toasts
//
// draws one of the parts of an addon's actions alone, over a page of the
// app's colour, as a page shows it (@/components/addons/AddonActions).
//
//   /harness/?frame=rail
//
// is the rail's focus beside a made-up page (railFrame.tsx).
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
import { AddonQuestion, AddonToaster, AddonWarning, RowActions } from '@/components/addons/AddonActions';
import type { ContentAction, ListItem } from '@/lib/contributionContent';
import { RailFrame } from './railFrame';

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

// The harness's own room around what it shows, written out: the stylesheet has
// only the classes the app's own sources use, so one used here alone is gone
// with the last screen that had it.
const ROOM = { padding: '2rem 3rem' };

function Harness() {
  const { account } = useAuth();
  useContributionsReading(account ? account.sub : null, authStore.getApiBase());
  const view = useContributions();
  const [said, setSaid] = useState('');
  const [gone, setGone] = useState(0);
  const c = findContribution(view.contributions, ADDON, KEY);
  return (
    <div className="min-h-screen bg-bg text-text" style={ROOM}>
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

const LET_GO: ContentAction = { key: 'let-go', label: 'let go', with: { id: 3 }, danger: true, confirm: 'Let go of Sintel? It leaves the titles you kept.' };
const ROW: ListItem = {
  title: 'Pioneer One',
  line: '2010',
  note: '',
  more: null,
  picture: '',
  status: null,
  time: '',
  progress: null,
  open: null,
  actions: [LET_GO, { key: 'keep-longer', label: 'keep longer', with: { id: 8 }, danger: false, confirm: '' }],
};

/** One part of an addon's actions, alone. */
function Part({ part }: { part: string }) {
  const nothing = () => undefined;
  return (
    <div className="min-h-screen bg-bg text-text" style={ROOM} data-part={part}>
      {part === 'question' ? <AddonQuestion action={{ ...LET_GO, danger: false }} onCancel={nothing} onConfirm={nothing} /> : null}
      {part === 'question-danger' ? <AddonQuestion action={LET_GO} onCancel={nothing} onConfirm={nothing} /> : null}
      {part === 'row-actions' ? <RowActions item={ROW} onPick={nothing} onClose={nothing} /> : null}
      {part === 'warning' ? <AddonWarning failure={{ sentence: "That didn't work: Sample addon refused it.", at: 1 }} /> : null}
      {part === 'toasts' ? <AddonToaster toasts={[{ id: 1, text: 'Kept Sintel.' }, { id: 2, text: 'Let go of Pioneer One.' }]} /> : null}
    </div>
  );
}

const PART = params.get('part');
const FRAME = params.get('frame');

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
      <AuthProvider>{FRAME === 'rail' ? <RailFrame params={params} /> : PART ? <Part part={PART} /> : <Harness />}</AuthProvider>
    </FocusProvider>,
  );
}

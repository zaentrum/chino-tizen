// accountSettings.ts against a TV and a chino-api of this file's own: the
// accounts, their copies and the TV's storage, and a server that can be slow,
// gone, older or set back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AccountSettings,
  BEFORE_KEY,
  COPY_PREFIX,
  FIELDS,
  choicesBefore,
  KEPT_VERSION,
  keptCountdown,
  firstSubtitleLanguage,
  languageChoiceName,
  wireLanguage,
  type Answer,
  type Choices,
  type Request,
  type Values,
} from './accountSettings.ts';

const NONE: Values = {
  audio_language: null,
  subtitle_language: null,
  auto_skip_intro: null,
  auto_play_next: null,
  countdown_seconds: null,
};

/** What the app wrote before this change, all at once. */
const OLD_FIRST = JSON.stringify({ autoSkipIntro: true, autoSkipCredits: true, autoPlayNext: true, skipCountdownSec: 10 });
const OLD_CHOICE = JSON.stringify({
  autoSkipIntro: false,
  autoSkipCredits: true,
  autoPlayNext: true,
  skipCountdownSec: 7,
  preferredAudioLang: 'de',
});

class Tv {
  people: string[];
  open: string | null;
  base = 'http://one/api';
  /** The server: whether it says it keeps the settings, and what it keeps. */
  flag = true;
  /** 'ok', 'gone' (no answer), 'old' (no route), 'unknown' (400
   *  setting_unknown), 'bare' (GET without the five keys), a status. */
  how: 'ok' | 'gone' | 'old' | 'unknown' | 'bare' | number = 'ok';
  kept: Record<string, Values> = {};
  languages: unknown = ['en', 'de', 'zh-Hans'];
  refuse = new Set<string>();
  device: string | null = null;
  onDevice: Choices[] = [];
  store = new Map<string, string>();
  /** Every request of the settings: "anna GET", "ben PATCH {…}". */
  asked: string[] = [];
  configs = 0;
  /** Requests held until let go, by account. */
  held = new Map<string, (() => void)[]>();
  holding = new Set<string>();

  constructor(...people: string[]) {
    this.people = people;
    this.open = people[0] ?? null;
  }

  app(): AccountSettings {
    return new AccountSettings({
      accounts: () => [...this.people],
      active: () => this.open,
      base: () => this.base,
      send: (sub, request) => this.send(sub, request),
      config: async () => {
        this.configs++;
        if (this.how === 'gone') throw new Error('gone');
        return { features: this.flag ? { playback_settings: true } : {} };
      },
      local: {
        getItem: (k) => this.store.get(k) ?? null,
        setItem: (k, v) => void this.store.set(k, v),
        removeItem: (k) => void this.store.delete(k),
      },
      deviceKept: () => this.device,
      keepOnDevice: (values) => void this.onDevice.push(values),
    });
  }

  private async send(sub: string, request: Request): Promise<Answer> {
    if (!this.people.includes(sub)) throw new Error('no account');
    if (request.path === '/v1/subtitles/languages') {
      return this.how === 'gone' ? Promise.reject(new Error('gone')) : { status: 200, body: { languages: this.languages } };
    }
    this.asked.push(`${sub} ${request.method}${request.body ? ` ${JSON.stringify(request.body)}` : ''}`);
    // What the server does is decided as the request arrives.
    const answer = this.answer(sub, request);
    if (this.holding.has(sub)) {
      await new Promise<void>((go) => this.held.set(sub, [...(this.held.get(sub) ?? []), go]));
    }
    if (answer === null) throw new Error('gone');
    return answer;
  }

  private answer(sub: string, request: Request): Answer | null {
    if (this.how === 'gone') return null;
    if (this.how === 'old') return { status: 404, body: null };
    if (typeof this.how === 'number') return { status: this.how, body: null };
    if (request.method === 'PATCH') {
      if (this.how === 'unknown' || this.how === 'bare') return { status: 400, body: { error: 'setting_unknown' } };
      const [field, value] = Object.entries(request.body!)[0];
      if (this.refuse.has(field)) return { status: 400, body: { error: `${field}_invalid` } };
      this.kept[sub] = { ...(this.kept[sub] ?? NONE), [field]: value };
    }
    if (this.how !== 'ok') return { status: 200, body: { language: null } };
    return { status: 200, body: { language: null, ...(this.kept[sub] ?? NONE) } };
  }

  /** Lets the oldest request held for `sub` be answered. */
  async let(sub: string): Promise<void> {
    this.held.get(sub)?.shift()?.();
    await settled();
  }

  patches(): string[] {
    return this.asked.filter((a) => a.includes(' PATCH '));
  }

  copy(sub: string): { known: Partial<Values>; waiting: Choices } | null {
    const raw = this.store.get(COPY_PREFIX + sub);
    return raw ? JSON.parse(raw) : null;
  }
}

/** Once everything that can run has run. */
const settled = () => new Promise<void>((done) => setTimeout(done, 0));

async function read(app: AccountSettings): Promise<void> {
  await app.read();
  await settled();
}

const chosen = (app: AccountSettings) => app.view()?.chosen;

test('a language is sent as its word, else as its shortest tag', () => {
  assert.equal(wireLanguage('orig', 'audio_language'), 'original');
  assert.equal(wireLanguage('Original', 'audio_language'), 'original');
  assert.equal(wireLanguage('OFF', 'subtitle_language'), 'off');
  assert.equal(wireLanguage('ger', 'subtitle_language'), 'de');
  assert.equal(wireLanguage('eng', 'audio_language'), 'en');
  assert.equal(wireLanguage('zh-hans', 'subtitle_language'), 'zh-Hans');
  assert.equal(wireLanguage('pt_br', 'audio_language'), 'pt-BR');
  assert.equal(wireLanguage('off', 'audio_language'), null);
  assert.equal(wireLanguage('original', 'subtitle_language'), null);
  assert.equal(wireLanguage(undefined, 'audio_language'), null);
});

test('the old first values are no choice: the app wrote them all at once', () => {
  assert.deepEqual(choicesBefore(OLD_FIRST), {});
  assert.deepEqual(choicesBefore(null), {});
  assert.deepEqual(choicesBefore('not json'), {});
  assert.deepEqual(choicesBefore('null'), {});
  assert.deepEqual(choicesBefore(OLD_CHOICE), { audio_language: 'de', auto_skip_intro: false, countdown_seconds: 7 });
  assert.deepEqual(choicesBefore(JSON.stringify({ autoPlayNext: false, preferredSubtitleLang: 'ja', skipCountdownSec: 30 })), {
    subtitle_language: 'ja',
    auto_play_next: false,
    countdown_seconds: 15,
  });
});

test('a countdown kept with a version was set, 10 seconds too; without one, 10 is the older build’s own', () => {
  assert.equal(keptCountdown({ skipCountdownSec: 10 }), undefined);
  assert.equal(keptCountdown({ skipCountdownSec: 10, version: KEPT_VERSION }), 10);
  assert.equal(keptCountdown({ skipCountdownSec: 5 }), 5);
  assert.equal(keptCountdown({}), undefined);
  assert.deepEqual(choicesBefore(JSON.stringify({ skipCountdownSec: 10, version: KEPT_VERSION })), { countdown_seconds: 10 });
  assert.deepEqual(choicesBefore(JSON.stringify({ skipCountdownSec: 10 })), {});
  assert.deepEqual(choicesBefore(JSON.stringify({ skipCountdownSec: 5 })), { countdown_seconds: 5 });
});

test('a countdown of 10 seconds set on a TV set back is part of the choice made before', async () => {
  const tv = new Tv('anna', 'ben');
  const app = tv.app();
  await read(app);
  tv.how = 'old';
  tv.flag = false;
  app.change('countdown_seconds', 12);
  await settled();
  assert.equal(app.change('countdown_seconds', 10), false);
  tv.how = 'ok';
  tv.flag = true;
  tv.asked = [];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  await read(app);
  assert.deepEqual(tv.patches(), ['ben PATCH {"countdown_seconds":10}']);
});

test('a first value is never sent', async () => {
  const tv = new Tv('anna');
  tv.device = OLD_FIRST;
  const app = tv.app();
  await read(app);
  await read(app);
  assert.deepEqual(chosen(app), NONE);
  assert.deepEqual(tv.asked, ['anna GET', 'anna GET']);
});

test('a change shows at once and is sent with its field alone', async () => {
  const tv = new Tv('anna');
  const app = tv.app();
  await read(app);
  tv.holding.add('anna');
  assert.equal(app.change('countdown_seconds', 3), true);
  assert.equal(chosen(app)!.countdown_seconds, 3);
  await settled();
  await tv.let('anna');
  assert.deepEqual(tv.patches(), ['anna PATCH {"countdown_seconds":3}']);
  assert.deepEqual(tv.copy('anna')!.waiting, {});
  assert.equal(chosen(app)!.countdown_seconds, 3);
});

test('a change made on another device shows with the next read', async () => {
  const tv = new Tv('anna');
  const app = tv.app();
  await read(app);
  tv.kept.anna = { ...NONE, auto_skip_intro: false, audio_language: 'ko' };
  await read(app);
  assert.equal(chosen(app)!.auto_skip_intro, false);
  assert.equal(chosen(app)!.audio_language, 'ko');
});

test('the choice made before goes once, for the fields never chosen', async () => {
  const tv = new Tv('anna');
  tv.device = OLD_CHOICE;
  tv.kept.anna = { ...NONE, audio_language: 'fr' };
  const app = tv.app();
  await read(app);
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_skip_intro":false}', 'anna PATCH {"countdown_seconds":7}']);
  assert.equal(chosen(app)!.audio_language, 'fr');
  tv.kept.anna = { ...NONE };
  await read(app);
  assert.equal(tv.patches().length, 2);
});

test('the choice made before is what shows while its account is not read yet', async () => {
  const tv = new Tv('anna');
  tv.device = OLD_CHOICE;
  const app = tv.app();
  tv.holding.add('anna');
  void app.read();
  await settled();
  assert.equal(chosen(app)!.audio_language, 'de');
  tv.how = 'gone';
  await tv.let('anna');
  // The answer that arrived first had nothing: the choice is still there.
  assert.equal(chosen(app)!.countdown_seconds, 7);
});

test('a choice made before whose save fails is sent only after another read', async () => {
  const tv = new Tv('anna');
  tv.device = JSON.stringify({ autoSkipIntro: false });
  const app = tv.app();
  tv.holding.add('anna');
  void app.read();
  await settled();
  tv.how = 500;
  await tv.let('anna'); // The GET, answered as it arrived: with nothing.
  await tv.let('anna'); // The PATCH: a failure.
  assert.deepEqual(tv.asked, ['anna GET', 'anna PATCH {"auto_skip_intro":false}']);
  assert.equal(app.waiting(), true);
  // Meanwhile the account got a choice elsewhere: it stays.
  tv.how = 'ok';
  tv.holding.clear();
  tv.kept.anna = { ...NONE, auto_skip_intro: true };
  await read(app);
  assert.deepEqual(tv.asked.slice(2), ['anna GET']);
  assert.equal(chosen(app)!.auto_skip_intro, true);
  assert.equal(app.waiting(), false);
});

test('the accounts on the TV when a server first keeps the settings get the choice, a later one does not', async () => {
  const tv = new Tv('anna', 'ben');
  tv.device = JSON.stringify({ autoPlayNext: false });
  const app = tv.app();
  await read(app);
  tv.people = ['anna', 'ben', 'cleo'];
  tv.open = 'cleo';
  app.accountsChanged();
  await settled();
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_play_next":false}', 'ben PATCH {"auto_play_next":false}']);
});

test('with nobody on the TV then, the first to sign in gets it', async () => {
  const tv = new Tv();
  tv.device = JSON.stringify({ autoPlayNext: false });
  tv.store.set('chino.playbackSettings.server', JSON.stringify({ base: tv.base, on: true }));
  const app = tv.app();
  tv.people = ['ben'];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  tv.people = ['ben', 'cleo'];
  tv.open = 'cleo';
  app.accountsChanged();
  await settled();
  assert.deepEqual(tv.patches(), ['ben PATCH {"auto_play_next":false}']);
});

test('a server without the flag: none of the five is sent, and a change is the TV’s', async () => {
  const tv = new Tv('anna');
  tv.flag = false;
  tv.device = OLD_CHOICE;
  const app = tv.app();
  await read(app);
  assert.equal(app.view(), null);
  assert.equal(app.change('auto_play_next', false), false);
  await settled();
  assert.deepEqual(tv.asked, []);
  assert.equal(app.waiting(), false);
  assert.equal(tv.store.has(BEFORE_KEY), false);
});

test('a server updated while the app runs is heard at the next read', async () => {
  const tv = new Tv('anna');
  tv.flag = false;
  tv.device = JSON.stringify({ autoPlayNext: false });
  const app = tv.app();
  await read(app);
  tv.flag = true;
  await read(app);
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_play_next":false}']);
  assert.equal(chosen(app)!.auto_play_next, false);
});

for (const how of ['old', 'unknown', 'bare', 503] as const) {
  test(`a server set back (${how}): what waits and what is known stay, nothing is refused, the flag is asked`, async () => {
    const tv = new Tv('anna');
    tv.kept.anna = { ...NONE, countdown_seconds: 9 };
    const app = tv.app();
    await read(app);
    tv.flag = false;
    tv.how = how;
    assert.equal(app.change('auto_skip_intro', false), true);
    await settled();
    assert.equal(app.view(), null);
    assert.deepEqual(tv.copy('anna')!.waiting, { auto_skip_intro: false });
    assert.equal(tv.copy('anna')!.known.countdown_seconds, 9);
    // It shows on the TV's own settings, which apply now.
    assert.deepEqual(tv.onDevice, [{ auto_skip_intro: false }]);
    // Updated again: what waits goes, before the answer is taken up.
    tv.flag = true;
    tv.how = 'ok';
    tv.asked = [];
    await read(app);
    assert.deepEqual(tv.asked, ['anna PATCH {"auto_skip_intro":false}', 'anna GET']);
    assert.deepEqual(chosen(app), { ...NONE, countdown_seconds: 9, auto_skip_intro: false });
    assert.deepEqual(app.view()!.refused, []);
  });
}

test('a read without the five does not overwrite the last known values or use the choice up', async () => {
  const tv = new Tv('anna');
  tv.device = JSON.stringify({ autoPlayNext: false });
  tv.store.set('chino.playbackSettings.server', JSON.stringify({ base: tv.base, on: true }));
  tv.how = 'bare';
  tv.flag = false;
  const app = tv.app();
  await read(app);
  assert.deepEqual(tv.copy('anna')!.known, {});
  tv.flag = true;
  tv.how = 'ok';
  await read(app);
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_play_next":false}']);
});

test('a later press on a server set back replaces what waits', async () => {
  const tv = new Tv('anna');
  const app = tv.app();
  await read(app);
  tv.how = 'old';
  tv.flag = false;
  app.change('auto_skip_intro', false);
  await settled();
  assert.equal(app.change('auto_skip_intro', true), false);
  assert.deepEqual(tv.copy('anna')!.waiting, { auto_skip_intro: true });
});

test('the values put on a TV set back are not another account’s choice made before', async () => {
  const tv = new Tv('anna', 'ben');
  tv.device = JSON.stringify({ autoPlayNext: false });
  const app = tv.app();
  await read(app);
  tv.how = 'old';
  tv.flag = false;
  app.change('countdown_seconds', 12);
  await settled();
  tv.device = JSON.stringify({ autoPlayNext: false, skipCountdownSec: 12 });
  tv.how = 'ok';
  tv.flag = true;
  tv.asked = [];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  await read(app);
  assert.deepEqual(tv.patches(), ['ben PATCH {"auto_play_next":false}']);
});

test('only 400 <field>_invalid is a refusal: the setting goes back and says so, until changed again', async () => {
  const tv = new Tv('anna');
  tv.kept.anna = { ...NONE, audio_language: 'de' };
  const app = tv.app();
  await read(app);
  tv.refuse.add('audio_language');
  app.change('audio_language', 'ja');
  await settled();
  assert.equal(chosen(app)!.audio_language, 'de');
  assert.deepEqual(app.view()!.refused, ['audio_language']);
  assert.deepEqual(tv.copy('anna')!.waiting, {});
  tv.refuse.clear();
  app.change('audio_language', 'fr');
  assert.deepEqual(app.view()!.refused, []);
});

test('a refused choice made before is dropped without a word', async () => {
  const tv = new Tv('anna');
  tv.device = OLD_CHOICE;
  tv.refuse.add('audio_language');
  const app = tv.app();
  await read(app);
  assert.deepEqual(app.view()!.refused, []);
  assert.equal(chosen(app)!.audio_language, null);
  assert.equal(chosen(app)!.countdown_seconds, 7);
});

test('without a connection the last known values apply, and a change goes before the next answer is taken up', async () => {
  const tv = new Tv('anna');
  tv.kept.anna = { ...NONE, countdown_seconds: 9 };
  await read(tv.app());
  tv.how = 'gone';
  const app = tv.app(); // The app started again, with no connection.
  await read(app);
  assert.equal(chosen(app)!.countdown_seconds, 9);
  app.change('countdown_seconds', 4);
  await settled();
  assert.equal(chosen(app)!.countdown_seconds, 4);
  assert.equal(app.waiting(), true);
  tv.how = 'ok';
  tv.asked = [];
  await read(app);
  assert.deepEqual(tv.asked, ['anna PATCH {"countdown_seconds":4}', 'anna GET']);
  assert.equal(app.waiting(), false);
});

test('a later change of a field while the earlier one is out is sent after it, and stands', async () => {
  const tv = new Tv('anna');
  const app = tv.app();
  await read(app);
  tv.holding.add('anna');
  app.change('countdown_seconds', 4);
  await settled();
  app.change('countdown_seconds', 5);
  await settled();
  // One request at a time for an account.
  assert.equal(tv.patches().length, 1);
  await tv.let('anna');
  assert.equal(chosen(app)!.countdown_seconds, 5);
  await tv.let('anna');
  assert.deepEqual(tv.patches(), ['anna PATCH {"countdown_seconds":4}', 'anna PATCH {"countdown_seconds":5}']);
  assert.equal(chosen(app)!.countdown_seconds, 5);
  assert.deepEqual(tv.copy('anna')!.waiting, {});
});

test('an answer older than a change made while the read was out does not undo it', async () => {
  const tv = new Tv('anna');
  const app = tv.app();
  await read(app);
  tv.holding.add('anna');
  void app.read();
  await settled();
  app.change('auto_skip_intro', false);
  await tv.let('anna');
  assert.equal(chosen(app)!.auto_skip_intro, false);
  await tv.let('anna');
  assert.equal(chosen(app)!.auto_skip_intro, false);
});

test('a change for the open account is sent while another account’s save is out, and each with its own bearer', async () => {
  const tv = new Tv('anna', 'ben');
  const app = tv.app();
  await read(app);
  tv.holding.add('anna');
  app.change('countdown_seconds', 4);
  await settled();
  tv.open = 'ben';
  app.accountsChanged();
  app.change('countdown_seconds', 8);
  await settled();
  assert.deepEqual(tv.patches(), ['anna PATCH {"countdown_seconds":4}', 'ben PATCH {"countdown_seconds":8}']);
  assert.equal(chosen(app)!.countdown_seconds, 8);
  await tv.let('anna');
  assert.equal(chosen(app)!.countdown_seconds, 8);
  assert.equal(tv.copy('anna')!.known.countdown_seconds, 4);
  assert.equal(tv.kept.ben.countdown_seconds, 8);
});

test('a change that goes only after another account was chosen still goes with its own bearer', async () => {
  const tv = new Tv('anna', 'ben');
  const app = tv.app();
  await read(app);
  tv.holding.add('anna');
  void app.read();
  await settled();
  app.change('countdown_seconds', 4); // Behind the read that is out.
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  await tv.let('anna');
  await tv.let('anna');
  assert.deepEqual(tv.patches(), ['anna PATCH {"countdown_seconds":4}']);
  assert.equal(tv.kept.ben, undefined);
});

test('another account chosen brings its own values at once', async () => {
  const tv = new Tv('anna', 'ben');
  tv.kept.anna = { ...NONE, countdown_seconds: 4 };
  tv.kept.ben = { ...NONE, countdown_seconds: 8 };
  const app = tv.app();
  await read(app);
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  tv.how = 'gone';
  tv.open = 'anna';
  app.accountsChanged();
  assert.equal(chosen(app)!.countdown_seconds, 4);
  tv.open = 'ben';
  app.accountsChanged();
  assert.equal(chosen(app)!.countdown_seconds, 8);
});

test('an answer for an account signed out meanwhile is kept nowhere', async () => {
  const tv = new Tv('anna', 'ben');
  const app = tv.app();
  await read(app);
  tv.holding.add('anna');
  app.change('countdown_seconds', 4);
  void app.read();
  await settled();
  tv.people = ['ben'];
  tv.open = 'ben';
  app.accountsChanged();
  await tv.let('anna');
  await tv.let('anna');
  assert.equal(tv.copy('anna'), null);
  assert.equal(chosen(app)!.countdown_seconds, null);
});

test('a sign-out forgets the account’s values, and it takes nothing over when it returns', async () => {
  const tv = new Tv('anna', 'ben');
  tv.device = JSON.stringify({ autoPlayNext: false });
  const app = tv.app();
  await read(app);
  tv.people = ['anna'];
  app.accountsChanged();
  tv.people = ['anna', 'ben'];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_play_next":false}']);
});

test('a sign-out from a server that keeps none uses nothing of the choice up', async () => {
  const tv = new Tv('anna');
  tv.device = JSON.stringify({ autoPlayNext: false });
  tv.how = 'gone';
  tv.store.set('chino.playbackSettings.server', JSON.stringify({ base: tv.base, on: true }));
  const app = tv.app(); // Noted, not read.
  tv.how = 'old';
  tv.flag = false;
  await read(app);
  tv.people = [];
  tv.open = null;
  app.accountsChanged();
  tv.people = ['ben'];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  tv.how = 'ok';
  tv.flag = true;
  await read(app);
  assert.deepEqual(tv.patches(), ['ben PATCH {"auto_play_next":false}']);
});

test('once an account has taken the choice over, a sign-out on a server set back opens it to nobody new', async () => {
  const tv = new Tv('anna', 'ben');
  tv.device = JSON.stringify({ autoPlayNext: false });
  const app = tv.app();
  await read(app); // anna takes it; ben is not read
  tv.people = ['anna', 'ben', 'cleo'];
  app.accountsChanged();
  tv.flag = false;
  tv.how = 'old';
  await read(app);
  tv.people = ['anna', 'cleo'];
  app.accountsChanged();
  tv.flag = true;
  tv.how = 'ok';
  await read(app);
  tv.open = 'cleo';
  app.accountsChanged();
  await settled();
  await read(app);
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_play_next":false}']);
});

test('a sign-out on a server set back leaves the claim of the others', async () => {
  const tv = new Tv('anna', 'ben', 'cleo');
  tv.device = JSON.stringify({ autoPlayNext: false });
  const app = tv.app();
  await read(app);
  tv.flag = false;
  tv.how = 'old';
  await read(app);
  tv.people = ['anna', 'cleo'];
  app.accountsChanged();
  tv.flag = true;
  tv.how = 'ok';
  tv.open = 'cleo';
  app.accountsChanged();
  await settled();
  await read(app);
  assert.deepEqual(tv.patches(), ['anna PATCH {"auto_play_next":false}', 'cleo PATCH {"auto_play_next":false}']);
});

test('what is set on a TV set back is the choice an account not read yet gets', async () => {
  const tv = new Tv('anna', 'ben');
  tv.device = JSON.stringify({ autoPlayNext: false, preferredAudioLang: 'de' });
  const app = tv.app();
  await read(app);
  tv.flag = false;
  tv.how = 'old';
  app.change('countdown_seconds', 12);
  await settled();
  await settled();
  // Chosen on the set-back TV, over what was kept at the rollback.
  assert.equal(app.change('audio_language', 'fr'), false);
  assert.equal(app.change('auto_play_next', true), false);
  assert.equal(app.change('auto_skip_intro', false), false);
  assert.equal(app.change('countdown_seconds', 9), false);
  tv.flag = true;
  tv.how = 'ok';
  tv.asked = [];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  await read(app);
  // auto-play is back at its first value: no choice any more.
  assert.deepEqual(tv.patches(), ['ben PATCH {"audio_language":"fr"}', 'ben PATCH {"auto_skip_intro":false}', 'ben PATCH {"countdown_seconds":9}']);
});

test('the account’s languages are read in one spelling', async () => {
  const tv = new Tv('anna');
  tv.kept.anna = { ...NONE, audio_language: 'ger', subtitle_language: 'eng' };
  const app = tv.app();
  await read(app);
  assert.equal(chosen(app)!.audio_language, 'de');
  assert.equal(chosen(app)!.subtitle_language, 'en');
  tv.kept.anna = { ...NONE, audio_language: 'deu', subtitle_language: 'Off' };
  await read(app);
  assert.equal(chosen(app)!.audio_language, 'de');
  assert.equal(chosen(app)!.subtitle_language, 'off');
  assert.deepEqual(tv.patches(), []);
});

test('a deleted account ends only its own claim, on either server', async () => {
  const tv = new Tv('anna', 'ben');
  tv.device = JSON.stringify({ autoPlayNext: false });
  tv.how = 'gone';
  tv.store.set('chino.playbackSettings.server', JSON.stringify({ base: tv.base, on: true }));
  const app = tv.app();
  app.forget('anna', true);
  tv.people = ['ben'];
  tv.open = 'ben';
  app.accountsChanged();
  await settled();
  tv.how = 'ok';
  await read(app);
  assert.deepEqual(tv.patches(), ['ben PATCH {"auto_play_next":false}']);
});

test('the values of another server are not this one’s', async () => {
  const tv = new Tv('anna');
  tv.kept.anna = { ...NONE, countdown_seconds: 9 };
  const app = tv.app();
  await read(app);
  tv.base = 'http://two/api';
  assert.equal(app.view(), null);
  tv.how = 'gone';
  tv.store.set('chino.playbackSettings.server', JSON.stringify({ base: tv.base, on: true }));
  assert.equal(chosen(app)!.countdown_seconds, null);
});

test('the server’s subtitle languages come with a read', async () => {
  const tv = new Tv('anna');
  const app = tv.app();
  await read(app);
  assert.deepEqual(app.view()!.languages, ['en', 'de', 'zh-Hans']);
});

test('the first subtitle language is the TV’s where the server offers it, else off', () => {
  const offered = ['en', 'ger', 'zh-Hans'];
  assert.equal(firstSubtitleLanguage('de-CH', offered), 'de');
  assert.equal(firstSubtitleLanguage('fr', offered), 'off');
  assert.equal(firstSubtitleLanguage('zh-CN', offered), 'zh-Hans');
  assert.equal(firstSubtitleLanguage('zh-TW', offered), 'off');
  assert.equal(firstSubtitleLanguage('de', []), 'off');
  assert.equal(firstSubtitleLanguage('de', null), 'off');
  assert.equal(firstSubtitleLanguage(undefined, offered), 'off');
});

test('a language the buttons lack has a name', () => {
  assert.equal(languageChoiceName('ko'), 'Korean');
  assert.equal(languageChoiceName('zh-Hans'), 'Chinese (Simplified)');
  assert.equal(languageChoiceName('zh-Hant'), 'Chinese (Traditional)');
  assert.match(languageChoiceName('pt-BR'), /^Portuguese \(Brazil\)$/);
});

test('a language’s name on an engine without Intl.DisplayNames', () => {
  const had = Intl.DisplayNames;
  (Intl as { DisplayNames?: unknown }).DisplayNames = undefined;
  try {
    assert.equal(languageChoiceName('zh-Hans'), 'Chinese (Simplified)');
    assert.equal(languageChoiceName('zh-Hant-TW'), 'Chinese (Traditional, Taiwan)');
    assert.equal(languageChoiceName('pt-BR'), 'Portuguese (Brazil)');
    assert.equal(languageChoiceName('es-419'), 'Spanish (Latin America)');
    assert.equal(languageChoiceName('sr-Latn'), 'Serbian (Latin)');
    assert.equal(languageChoiceName('km'), 'Khmer');
    assert.equal(languageChoiceName('ka'), 'Georgian');
  } finally {
    (Intl as { DisplayNames?: unknown }).DisplayNames = had;
  }
});

test('the five fields are chino-api’s', () => {
  assert.deepEqual([...FIELDS], Object.keys(NONE));
});

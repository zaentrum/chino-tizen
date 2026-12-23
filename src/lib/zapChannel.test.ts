// node --test (type stripping, Node >= 22.18): where Zap asks its stream token
// from, and what it says when none comes. Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playPass, SignInRefusedError } from './playPass.ts';
import { CANT_REACH_SERVER, RequestNotAcceptedError, ServerUnreachableError } from './requests.ts';
import { channelSentence, zapPassSource, zapSentence } from './zapChannel.ts';
import { ZAP_WORDS } from './zapWords.ts';

/** A TV with the account 'viewer' signed in, whose first mint is refused. */
function tv() {
  const calls = { minted: 0, renewed: [] as string[] };
  const state = { active: 'viewer' as string | undefined, left: false, during: () => {} };
  const source = zapPassSource('viewer', {
    active: () => state.active,
    renew: async (sub) => {
      calls.renewed.push(sub);
      state.during();
      return 'bearer-new';
    },
    mint: async () => {
      calls.minted += 1;
      if (calls.minted === 1) throw new Error('chino-api 401');
      return 'stream-2';
    },
    left: () => state.left,
  });
  return { calls, state, source };
}

test("10.C18: the sign-in renewed is the visit's account, and the token asked again for it", async () => {
  const { calls, source } = tv();
  assert.equal(await playPass(source), 'stream-2');
  assert.deepEqual(calls, { minted: 2, renewed: ['viewer'] });
});

test('10.C18: another account became active during the renewal: nothing is asked with its bearer', async () => {
  const { calls, state, source } = tv();
  state.during = () => {
    state.active = 'other';
  };
  await assert.rejects(playPass(source));
  assert.equal(calls.minted, 1);
});

test('10.C18: Zap left during the renewal: nothing more is asked', async () => {
  const { calls, state, source } = tv();
  state.during = () => {
    state.left = true;
  };
  await assert.rejects(playPass(source));
  assert.equal(calls.minted, 1);
});

test('10.C18: another account active already: neither a token nor a renewal is asked for', async () => {
  const { calls, state, source } = tv();
  state.active = 'other';
  await assert.rejects(source.mint());
  assert.equal(await source.renewSignIn(), false);
  assert.deepEqual(calls, { minted: 0, renewed: [] });
});

test("10.C18: a channel with nowhere to skip to says its cause by what the master answered", () => {
  assert.equal(channelSentence(null), CANT_REACH_SERVER);
  assert.equal(channelSentence(404), ZAP_WORDS.notAccepted);
  assert.equal(channelSentence(429), ZAP_WORDS.busy);
  assert.equal(channelSentence(500), ZAP_WORDS.serverProblem);
  assert.equal(channelSentence(200), ZAP_WORDS.serverProblem);
});

test("10.C18: a token that does not come says its cause in chapter 17's sentence", () => {
  const said = (e: unknown) => zapSentence(e);
  assert.equal(said(new SignInRefusedError()), ZAP_WORDS.signInRefused);
  assert.equal(said(new ServerUnreachableError()), CANT_REACH_SERVER);
  assert.equal(said(new TypeError('Failed to fetch')), CANT_REACH_SERVER);
  assert.equal(said(new Error('chino-api 408')), CANT_REACH_SERVER);
  assert.equal(said(new Error('chino-api 429')), ZAP_WORDS.busy);
  assert.equal(said(new Error('chino-api 404')), ZAP_WORDS.notAccepted);
  assert.equal(said(new Error('chino-api 503')), ZAP_WORDS.serverProblem);
  assert.equal(said(new SyntaxError('Unexpected token <')), ZAP_WORDS.serverProblem);
  assert.equal(said(new Error('chino-api: no stream_token in response')), ZAP_WORDS.serverProblem);
  const unaccepted = new RequestNotAcceptedError();
  assert.equal(said(unaccepted), unaccepted.message);
});

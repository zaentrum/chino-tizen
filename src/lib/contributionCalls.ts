// The TV's calls to portal-api's contribution routes (docs/chino, addons in
// the apps, 19.4.1), on the connected server's own origin and nowhere else:
// the list, a contribution's content, an action, and an addon's picture.
// Each carries
// the account it is asked for and goes out with that account's bearer,
// never in the address; and the TV's languages, which portal-api passes on
// to the addon.
//
// A call follows no redirect: a 3xx is an answer like any other refusal (the
// browser hands it over without its status, as 0), so the bearer never goes
// to an address the TV didn't build. A 401 is renewed once and sent again;
// refused again, the 401 is the answer and nobody is sent to sign in -
// portal-api isn't chino-api, and it was reached: a list that shows stays. A
// renewal the sign-in service refuses ends the sign-in, whoever asked for it
// (@/auth/session). An action is a POST of its values, sent once, and once more only
// after its 401 was renewed - never where its wait was stopped meanwhile
// (a Stop): it isn't sent again once the TV said it wasn't answered. Whatever goes wrong on the way - the bearer's look-up, the renewal,
// the answer's body - comes back as a rejected promise, never as an exception
// thrown at the caller. No cookie goes with a call, and none is kept from it.
//
// A picture goes without the bearer, without a stream token and without a
// cookie, from the sealed address only, and is kept nowhere: not in the
// HTTP cache (an older TV engine that knows no cache mode may still keep
// it), and as an object URL only while it shows.
//
// Pure: contributionCalls.test.ts runs it under node --test against a fake
// fetch.

import { CONTRIBUTIONS_LIST_PATH, CONTRIBUTIONS_PATH, type ListAnswer } from './contributions.ts';
import type { ContentAnswer } from './contributionContent.ts';
import { serverOrigin } from './extensions.ts';
import { boundedFetch, type Fetch, type Stop } from './requests.ts';

/** A character a path of the contribution routes is written in: what
 *  contentPath and the seals write, and nothing that could lead elsewhere. */
const PATH_CHARACTERS = /^[A-Za-z0-9/_.-]*$/;

/** A query as contentPath writes it (URLSearchParams). */
const QUERY_CHARACTERS = /^[A-Za-z0-9*._+%=&-]*$/;

/**
 * Whether `path` is one of portal-api's contribution routes - the list, a
 * content, a picture - written as the TV writes them: under
 * CONTRIBUTIONS_PATH, with no empty or dot segment, nothing but letters,
 * digits and "/-_." before its query, and a query as a form writes one. The
 * bearer goes to no other.
 */
export function isContributionRoute(path: string): boolean {
  const at = path.indexOf('?');
  const p = at < 0 ? path : path.slice(0, at);
  const query = at < 0 ? '' : path.slice(at + 1);
  if (p !== CONTRIBUTIONS_PATH && p.indexOf(`${CONTRIBUTIONS_PATH}/`) !== 0) return false;
  if (!PATH_CHARACTERS.test(p) || !QUERY_CHARACTERS.test(query)) return false;
  return !p
    .slice(1)
    .split('/')
    .some((segment) => segment === '' || segment === '.' || segment === '..');
}

/** The address of `path` on the server of `apiBase`, where it is one of the
 *  contribution routes there: its scheme, host and port, no credentials, no
 *  fragment. null for anything else - no request is made for it. */
export function contributionAddress(apiBase: string | null, path: string): string | null {
  const origin = serverOrigin(apiBase);
  if (!origin || !isContributionRoute(path)) return null;
  let url: URL;
  try {
    url = new URL(origin + path);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.username || url.password || url.hash) return null;
  if (url.pathname + url.search !== path && url.pathname + url.search + '?' !== path) return null;
  return url.href;
}

/** The bearers of the TV's accounts, as a call needs them. */
export interface AccountBearers {
  /** The bearer of `account` now; null where it has none, or has left the
   *  TV. */
  bearer(account: string): string | null;
  /** Renews `account`'s sign-in: its new bearer, null where the sign-in
   *  service refused it; rejects where it gave no answer. */
  renew(account: string): Promise<string | null>;
}

export interface CallParts {
  /** The connected server's API base, "https://host/api"; null for none. */
  apiBase(): string | null;
  bearers: AccountBearers;
  /** The TV's languages, as an Accept-Language; '' for none. */
  languages(): string;
  /** For tests; the TV's fetch otherwise. */
  fetch?: Fetch;
}

/** The calls of the contribution routes. Each rejects where nothing
 *  answered; none throws. */
export interface ContributionCalls {
  /** GET the list under `account`, with the highest schema the TV knows,
   *  naming the copy's `tag` so an unchanged list is a 304. */
  list(account: string, tag: string | null): Promise<ListAnswer>;
  /** GET a contribution's content at `path` (contentPath) under `account`. */
  content(path: string, account: string): Promise<ContentAnswer>;
  /** POST an action at `path` (@/lib/contributionActions actionPath) under
   *  `account`, with `body`, its values as JSON: its status, and for a 2xx
   *  its body - null where it can't be read. Nothing more is sent once
   *  `stop` is stopped, and the request under way is aborted. */
  action(path: string, body: string, account: string, stop?: Stop): Promise<ContentAnswer>;
}

/** A body as the JSON object every answer of these routes is; null where it
 *  is none. */
export function jsonObjectOf(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The status an answer is read as: a redirect the browser didn't follow
 *  ('opaqueredirect') is 0, an answer that says nothing the TV can read. */
function statusOf(res: Response): number {
  return res.type === 'opaqueredirect' ? 0 : res.status;
}

export function contributionCalls(parts: CallParts): ContributionCalls {
  const doFetch: Fetch = parts.fetch ?? ((i, n) => fetch(i, n));

  function headers(bearer: string, extra: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${bearer}` };
    let languages = '';
    try {
      languages = parts.languages();
    } catch {
      languages = '';
    }
    if (languages) h['Accept-Language'] = languages;
    for (const name of Object.keys(extra)) h[name] = extra[name];
    return h;
  }

  /** `path` sent under `account` - a GET, or a POST of `post`'s body -
   *  once more with a renewed bearer where it was a 401 and the sign-in
   *  service renews it; nothing where `post`'s stop is stopped. */
  async function send(
    path: string,
    account: string,
    extra: Record<string, string>,
    post?: { body: string; stop?: Stop },
  ): Promise<Response> {
    const url = contributionAddress(parts.apiBase(), path);
    if (!url) throw new Error('not a contribution route of the server');
    const bearer = parts.bearers.bearer(account);
    if (!bearer) throw new Error('no account');
    const stop = post ? post.stop : undefined;
    const once = (b: string): Promise<Response> => {
      if (stop && stop.stopped) return Promise.reject(new Error('stopped'));
      const init: RequestInit = { method: 'GET', headers: headers(b, extra), credentials: 'omit', redirect: 'manual', cache: 'no-store' };
      if (post) {
        init.method = 'POST';
        init.body = post.body;
      }
      return boundedFetch(url, init, doFetch, stop);
    };
    const first = await once(bearer);
    if (first.status !== 401) return first;
    const renewed = await parts.bearers.renew(account);
    return renewed ? once(renewed) : first;
  }

  return {
    async list(account, tag) {
      const res = await send(CONTRIBUTIONS_LIST_PATH, account, tag ? { 'If-None-Match': tag } : {});
      const status = statusOf(res);
      if (status !== 200) return { status };
      // A body that stops coming is a read nothing answered; one that isn't
      // a JSON object is the server's failure.
      const body = jsonObjectOf(await res.text());
      if (!body) return { status: 0 };
      return { status: 200, tag: res.headers.get('ETag') ?? '', body };
    },
    async content(path, account) {
      const res = await send(path, account, {});
      const status = statusOf(res);
      if (status !== 200) return { status, body: null };
      return { status: 200, body: jsonObjectOf(await res.text()) };
    },
    async action(path, body, account, stop) {
      const res = await send(path, account, { 'Content-Type': 'application/json' }, { body, stop });
      const status = statusOf(res);
      if (status < 200 || status > 299) return { status, body: null };
      // A body that can't be read is an action taken without a toast.
      let text = '';
      try {
        text = await res.text();
      } catch {
        text = '';
      }
      return { status, body: jsonObjectOf(text) };
    },
  };
}

// ─── pictures ────────────────────────────────────────────────────────────────

/** How a picture is asked for: no bearer, no cookie, no referrer, no cache,
 *  no redirect followed. */
export const PICTURE_REQUEST: RequestInit = Object.freeze({
  method: 'GET',
  credentials: 'omit',
  cache: 'no-store',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
}) as RequestInit;

/**
 * An addon's picture at `path` (pictureOf: the sealed address, '' for none)
 * on the server of `apiBase`, as an object URL made by `toUrl`; null where
 * there is none, it isn't on a contribution route there, or it didn't load -
 * the card draws its stand-in. Never rejects.
 */
export async function loadPicture(
  apiBase: string | null,
  path: string,
  toUrl: (picture: Blob) => string,
  doFetch: Fetch = (i, n) => fetch(i, n),
): Promise<string | null> {
  if (!path || path.indexOf(`${CONTRIBUTIONS_PATH}/`) !== 0) return null;
  const url = contributionAddress(apiBase, path);
  if (!url) return null;
  try {
    const res = await boundedFetch(url, { ...PICTURE_REQUEST, headers: {} }, doFetch);
    if (res.status !== 200) return null;
    const type = res.headers.get('Content-Type') ?? '';
    if (type.indexOf('image/') !== 0) return null;
    return toUrl(await res.blob());
  } catch {
    return null;
  }
}

/**
 * Link a player or club named by one data provider to the one stored from another. The providers spell
 * names differently ("R. Gaffney" and "Rory Gaffney", "FC Bayern München" and "Bayern Munich"), so
 * matching is by normalised name, never by id.
 */

export interface LocalPlayer {
  id: number;
  apiId: number;
  name: string;
  club: string;
}

export interface NamedPlayer {
  /** The provider's own id, which equals `apiId` only when the player was stored from that same provider. */
  apiId?: number;
  name: string;
  club: string;
}

const CLUB_NOISE: ReadonlySet<string> = new Set([
  'fc', 'cf', 'kv', 'sc', 'afc', 'ac', 'as', 'ssc', 'sk', 'fk', 'bk', 'ca', 'club', 'de', 'the', 'sv', 'rsc', 'us', 'ud', 'cd',
]);

/** Spellings that differ by more than noise words. Keys and values are already normalised. */
const CLUB_ALIASES: Readonly<Record<string, string>> = {
  munchen: 'munich',
  internazionale: 'inter',
  'sporting cp': 'sporting',
  'sporting clube portugal': 'sporting',
  koln: 'cologne',
  'red star belgrade': 'crvena zvezda',
  'sl benfica': 'benfica',
};

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The words that identify a club, without noise like "FC" or "KV", with known alternative spellings unified. */
export function clubTokens(club: string): string[] {
  const folded = fold(club.replace(/-/g, ' '));
  const aliased = CLUB_ALIASES[folded] ?? folded;
  return aliased
    .split(' ')
    .map((token) => CLUB_ALIASES[token] ?? token)
    .filter((token) => token.length > 0 && !CLUB_NOISE.has(token));
}

export function sameClub(a: string, b: string): boolean {
  const left = clubTokens(a);
  const right = clubTokens(b);
  if (left.length === 0 || right.length === 0) return false;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.every((token) => long.includes(token));
}

interface NameParts {
  full: string;
  surname: string;
  initial: string;
  hasFirstName: boolean;
}

function nameParts(name: string): NameParts {
  const tokens = fold(name.replace(/-/g, ' ')).split(' ').filter(Boolean);
  const surname = tokens.at(-1) ?? '';
  const first = tokens.length > 1 ? (tokens[0] ?? '') : '';
  return { full: tokens.join(' '), surname, initial: first.slice(0, 1), hasFirstName: first.length > 0 };
}

const sameSurnameAndInitial = (a: NameParts, b: NameParts): boolean =>
  a.surname === b.surname && a.surname !== '' && (!a.hasFirstName || !b.hasFirstName || a.initial === b.initial);

/**
 * The stored player this named player is, or null when none or more than one could be.
 * An id match wins. Otherwise a name match inside the same club. As a last resort an exact full-name match
 * anywhere, but only when it is unambiguous.
 */
export function matchPlayer(target: NamedPlayer, locals: readonly LocalPlayer[]): LocalPlayer | null {
  if (target.apiId !== undefined) {
    const byId = locals.find((local) => local.apiId === target.apiId);
    if (byId) return byId;
  }

  const wanted = nameParts(target.name);
  const inClub = locals.filter((local) => sameClub(local.club, target.club) && sameSurnameAndInitial(nameParts(local.name), wanted));
  if (inClub.length === 1) return inClub[0] ?? null;
  if (inClub.length > 1) return null;

  if (!wanted.hasFirstName) return null;
  const sameFullName = locals.filter((local) => nameParts(local.name).full === wanted.full);
  return sameFullName.length === 1 ? (sameFullName[0] ?? null) : null;
}

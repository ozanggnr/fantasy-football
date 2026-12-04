import { z } from 'zod';
import { isFormationId } from './formations';
import { BENCH_SIZE, MAX_MANAGERS, MAX_PLAYERS_PER_TRADE_SIDE, MIN_MANAGERS, STARTERS_COUNT } from './league-rules';

/** Invite codes skip look-alike characters: 0/O, 1/I/L. */
export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const INVITE_CODE_LENGTH = 6;
const INVITE_CODE_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_CODE_LENGTH}}$`);

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

const username = z.string().trim().toLowerCase().regex(USERNAME_PATTERN, 'Username: 3–20 letters, digits or _');
const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password: at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password: at most ${PASSWORD_MAX_LENGTH} characters`);
const teamName = z.string().trim().min(2, 'Team name: at least 2 characters').max(30, 'Team name: at most 30 characters');
const color = z.string().regex(HEX_COLOR_PATTERN, 'Color must be a hex code like #ff3b6b');

export const registerSchema = z.object({ username, password });

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const createLeagueSchema = z.object({
  name: z.string().trim().min(2, 'League name: at least 2 characters').max(40),
  teamName,
  color,
  maxManagers: z.number().int().min(MIN_MANAGERS).max(MAX_MANAGERS).default(MAX_MANAGERS),
});

export const joinLeagueSchema = z.object({
  inviteCode: z.string().trim().toUpperCase().regex(INVITE_CODE_PATTERN, `Invite code: ${INVITE_CODE_LENGTH} characters`),
  teamName,
  color,
});

const playerId = z.number().int().positive();

export const pickPlayerSchema = z.object({ playerId });

/**
 * Starters are in pitch-slot order: GK first, then each formation row back to front
 * (left to right). Bench order is auto-sub priority. confirm=false saves a draft.
 */
export const saveLineupSchema = z
  .object({
    formation: z.string().refine(isFormationId, 'Unknown formation'),
    starters: z.array(playerId).length(STARTERS_COUNT),
    bench: z.array(playerId).length(BENCH_SIZE),
    captainId: playerId,
    viceId: playerId,
    confirm: z.boolean().default(false),
  })
  .strict();

export const transferSchema = z
  .object({ outPlayerId: playerId, inPlayerId: playerId })
  .strict()
  .refine((t) => t.outPlayerId !== t.inPlayerId, { message: 'Pick a different player to bring in' });

const tradeSide = z
  .array(playerId)
  .min(1, 'Each side of a trade needs at least one player')
  .max(MAX_PLAYERS_PER_TRADE_SIDE, `At most ${MAX_PLAYERS_PER_TRADE_SIDE} players per side`)
  .refine((ids) => new Set(ids).size === ids.length, 'A player can only be listed once');

/** give = the sender's players, receive = the recipient's players. */
export const createTradeSchema = z
  .object({
    toUserId: z.number().int().positive(),
    give: tradeSide,
    receive: tradeSide,
    message: z.string().trim().max(200).optional(),
  })
  .strict()
  .refine((t) => !t.give.some((id) => t.receive.includes(id)), { message: 'A player cannot be on both sides' });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateLeagueInput = z.infer<typeof createLeagueSchema>;
export type JoinLeagueInput = z.infer<typeof joinLeagueSchema>;
export type PickPlayerInput = z.infer<typeof pickPlayerSchema>;
export type SaveLineupInput = z.infer<typeof saveLineupSchema>;
export type TransferInput = z.infer<typeof transferSchema>;
export type CreateTradeInput = z.infer<typeof createTradeSchema>;

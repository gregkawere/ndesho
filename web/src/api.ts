export type Lang = 'sn' | 'nd'
export const LANGS: Record<Lang, string> = { sn: 'Shona', nd: 'Ndebele' }

export type Me = { nickname: string; isLead: boolean; held: string | null; showOnBoard: boolean; langs: Lang[]; points: number }
export type Need = 'answer' | 'compare' | 'check' | 'record' | 'wait' | 'done' | 'none'
export type Card = {
  id: number; lang: Lang; state: string; round: number; headword: string; pos: string; gloss: string
  topic: string; needed: number; answered: number
}
/** A finished word to look over: a final check or a spot check. The app cannot tell which. */
export type Review = Pick<Card, 'id' | 'lang' | 'headword' | 'pos' | 'gloss' | 'topic'> & { kind: 'review'; text: string; path: string | null }
export type Next = (Card & { kind: 'word' }) | Review
export type Answer = {
  who: number; mine: boolean; text: string; norm: string; pronunciation: string | null; dialect: string | null
  nounClass: string | null; note: string | null; supports: string[]
}
export type Clip = { id: number; path: string; mine: boolean; myVerdict: boolean | null }
export type Candidate = {
  norm: string; text: string; people: number; accepted: boolean; mine: boolean; confirmed: number
  confirmedByMe: boolean; needsRecording: boolean; recordings: Clip[]
}
export type Task = Card & {
  need: Need; answers: Answer[]; candidates: Candidate[]
  awaitingTrusted: boolean
  /** From AI agents. Never includes one that matches an answer people gave. */
  suggestions: { text: string; note: string | null; teams: number }[]
  comments: { who: number | null; mine: boolean; round: number; body: string }[]
}
export type Progress = { lang: Lang; name: string; total: number; accepted: number; inProgress: number; people: number }
export type BoardRow = { nickname: string; points: number; words: number; me: boolean | null }
export type AgentRow = { name: string; model: string; accepted: number; decided: number; rate: number }
export type Entry = { id: number; en: string; pos: string; gloss: string; text: string; dialect: string | null; nounClass: string | null; approvals: number }

export class Offline extends Error {
  constructor() { super('No connection. Nothing is lost: try again when you are back online.') }
}

export interface Backend {
  demo: boolean
  /** Calls one of the database functions in server/migrations. */
  rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T>
  uploadClip(blob: Blob): Promise<string>
  clipUrl(path: string): Promise<string>
  userId(): string | null
  onSession(cb: () => void): () => void
  signInEmail?(email: string): Promise<void>
  signInGoogle?(): Promise<void>
  signOut(): Promise<void>
  demoPeople?: { id: string; name: string }[]
  switchTo?(id: string): Promise<void>
  /** Demo only: stands in for a team, with text that can't be mistaken for real words. */
  demoAgents?(key: string): Promise<number>
}

export async function connect(): Promise<Backend> {
  const url = import.meta.env.VITE_SUPABASE_URL, key = import.meta.env.VITE_SUPABASE_KEY
  if (url && key) return (await import('./live')).live(url, key)
  return (await import('./demo')).demo()
}

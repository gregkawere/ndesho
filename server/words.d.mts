export type Word = { id: string; headword: string; pos: string; gloss: string; topic: string; priority: number }
export function parseWords(text: string): Word[]
export function seedSql(words: Word[]): string

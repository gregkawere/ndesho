type Row = Record<string, any>
type Call = (fn: string, args: Row) => Promise<any>
export function split(id: string): 'train' | 'dev' | 'test'
export function toCsv(rows: Row[]): string
export function toJsonl(rows: Row[]): string
export function toTmx(rows: Row[], lang: string): string
export function collect(call: Call | null, words: Row[]): Promise<{ live: boolean; entries: Row[]; boards: Row; agents: Row; progress: Row[] }>
export function writeData(dir: string, data: any, words: Row[], now?: Date): void

import { createClient } from '@supabase/supabase-js'
import { type Backend, Offline } from './api'

const offline = (message: string) => /failed to fetch|networkerror|load failed/i.test(message)

export async function live(url: string, key: string): Promise<Backend> {
  const sb = createClient(url, key)
  let user = (await sb.auth.getSession()).data.session?.user.id ?? null
  const check = (error: { message: string } | null) => {
    if (error) throw offline(error.message) ? new Offline() : new Error(error.message)
  }
  const back = location.href.split('#')[0]
  return {
    demo: false,
    async rpc<T>(fn: string, args = {}) {
      const { data, error } = await sb.rpc(fn, args)
      check(error)
      return data as T
    },
    async uploadClip(blob) {
      const type = blob.type.split(';')[0]
      const path = `${user}/${crypto.randomUUID()}.${type.split('/')[1]}`
      const { error } = await sb.storage.from('recordings').upload(path, blob, { contentType: type })
      check(error)
      return path
    },
    async clipUrl(path) {
      const { data, error } = await sb.storage.from('recordings').createSignedUrl(path, 600)
      check(error)
      return data!.signedUrl
    },
    userId: () => user,
    onSession(cb) {
      const { data } = sb.auth.onAuthStateChange((_event, session) => {
        const next = session?.user.id ?? null
        if (next !== user) { user = next; cb() }
      })
      return () => data.subscription.unsubscribe()
    },
    async signInEmail(email) { check((await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: back } })).error) },
    async signInGoogle() { check((await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back } })).error) },
    async signOut() { await sb.auth.signOut() },
  }
}

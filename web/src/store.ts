/** localStorage that never throws, because some browsers and frames block it. */
export const store = {
  get(key: string) { try { return localStorage.getItem(key) } catch { return null } },
  set(key: string, value: string) { try { localStorage.setItem(key, value) } catch { /* only a convenience */ } },
  remove(key: string) { try { localStorage.removeItem(key) } catch { /* only a convenience */ } },
}

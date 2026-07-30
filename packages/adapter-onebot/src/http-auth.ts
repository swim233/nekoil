export function createAuthorizationHeaders(token?: string) {
  if (!token) return

  return {
    Authorization: `Bearer ${token}`,
  }
}

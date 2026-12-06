// Whether a request's Host names this machine in a way no other site can: loopback's names (localhost, and
// *.localhost, which browsers keep on loopback), an IP address, or a name its person gave it (`named`: addresses as
// people reach it, AGENTBOOK_SERVER_URL's). A site elsewhere that points its own name here (DNS rebinding) comes with
// that name in Host, and a browser holds no cookie of agentbook's for it, but it could still use what needs none.

export function hostOk(host: string | undefined, named: (string | null | undefined)[] = []): boolean {
  if (!host) return false;
  let name: string;
  try {
    name = new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name) || /^\[[0-9a-f:.]+\]$/.test(name)) return true;
  return named.some((n) => {
    try {
      return !!n && new URL(n).hostname.toLowerCase() === name;
    } catch {
      return false;
    }
  });
}

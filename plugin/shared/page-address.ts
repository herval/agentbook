// This page's address for a phone, on its person's tailnet, as the page asks for it. Opening one runs a program, which
// nothing under server/ does (test/server-isolation.ts), so the agentbook-cli that loads the page (plugin/cli/webui.ts)
// hands it in here. There's none on a page that runs without agentbook-cli, nor where AGENTBOOK_SERVER_URL names the
// address.

export interface AddressNow {
  // https, or null while the page has no such address.
  at: string | null;
  // agentbook opened it, so agentbook can turn it off.
  ours: boolean;
  // Being opened.
  opening: boolean;
  // Why it isn't open, or doesn't lead here any more, and where that's put right.
  error: string | null;
  link: string | null;
}
// What the page shows of it. `can`: agentbook opens one here, and turns it off.
export type PhoneAddress = AddressNow & { can: boolean };
export interface PageAddress {
  now(): AddressNow;
  // As Tailscale has it, read again.
  look(): Promise<AddressNow>;
  // Resolves once it's open, or isn't with why.
  open(): Promise<AddressNow>;
  close(): Promise<AddressNow>;
}

const KEY = Symbol.for("agentbook.page-address");
const slot = globalThis as { [KEY]?: PageAddress | null };
export const setPhoneAddress = (address: PageAddress | null): void => {
  slot[KEY] = address;
};
export const phoneAddress = (): PageAddress | null => slot[KEY] ?? null;

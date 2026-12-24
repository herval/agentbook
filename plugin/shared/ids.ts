// A machine's name, as agentbook-server knows it: lowercase letters, digits and dashes ("mac-mini", "laptop-alice").
// The birds threads are named after (a thread's is its process's: bird() in plugin/lib/common.ts).
export const BIRDS = [
  "osprey", "wren", "kite", "heron", "finch", "swift", "tern", "lark",
  "robin", "egret", "plover", "jay", "owl", "crane", "ibis", "rook",
  "gull", "petrel", "dove", "hawk", "raven", "swallow", "starling", "sparrow",
  "falcon", "kestrel", "merlin", "harrier", "goshawk", "eagle", "condor", "caracara",
  "peregrine", "gyrfalcon", "bateleur", "sparrowhawk", "puffin", "albatross", "gannet", "fulmar",
  "murre", "auk", "guillemot", "razorbill", "skua", "kittiwake", "shearwater", "cormorant",
  "pelican", "penguin", "dovekie", "anhinga", "tropicbird", "frigatebird", "avocet", "curlew",
  "bittern", "lapwing", "sandpiper", "sanderling", "dunlin", "godwit", "whimbrel", "killdeer",
  "dotterel", "dowitcher", "phalarope", "redshank", "greenshank", "turnstone", "jacana", "pratincole",
  "spoonbill", "shoebill", "stork", "flamingo", "grebe", "crake", "moorhen", "gallinule",
  "limpkin", "jabiru", "swan", "mallard", "wigeon", "gadwall", "pintail", "eider",
  "scoter", "merganser", "shelduck", "pochard", "shoveler", "canvasback", "goldeneye", "bufflehead",
  "smew", "thrush", "warbler", "bunting", "tanager", "oriole", "vireo", "linnet",
  "goldfinch", "chaffinch", "bullfinch", "greenfinch", "hawfinch", "siskin", "redpoll", "crossbill",
  "waxwing", "nuthatch", "pipit", "wagtail", "wheatear", "redstart", "bluethroat", "stonechat",
  "whinchat", "blackcap", "chiffchaff", "nightingale", "blackbird", "bluebird", "fieldfare", "redwing",
  "dunnock", "accentor", "goldcrest", "firecrest", "kinglet", "chickadee", "verdin", "catbird",
  "skylark", "meadowlark", "bobolink", "grackle", "grosbeak", "junco", "towhee", "longspur",
  "euphonia", "kiskadee", "flycatcher", "ovenbird", "shrike", "drongo", "bulbul", "sunbird",
  "magpie", "crow", "jackdaw", "chough", "nutcracker", "treepie", "myna", "manakin",
  "cotinga", "fantail", "pardalote", "thornbill", "fairywren", "lyrebird", "bowerbird", "bellbird",
  "currawong", "kingfisher", "kookaburra", "hoopoe", "toucan", "aracari", "quetzal", "trogon",
  "motmot", "hornbill", "barbet", "turaco", "jacamar", "puffbird", "broadbill", "woodpecker",
  "wryneck", "piculet", "hummingbird", "nightjar", "nighthawk", "poorwill", "potoo", "frogmouth",
  "roadrunner", "macaw", "parrot", "parakeet", "lorikeet", "rosella", "conure", "budgie",
  "lovebird", "cockatiel", "kakapo", "kea", "corella", "galah", "quail", "grouse",
  "ptarmigan", "partridge", "pheasant", "francolin", "guineafowl", "curassow", "kiwi", "takahe",
  "weka", "emu", "cassowary", "ostrich", "rhea", "tinamou", "brolga", "marabou",
  "seriema", "hoatzin", "hornero", "sunbittern", "troupial", "mockingbird",
];

// A person's seat on a shared machine is a Linux user named as they are on agentbook, when that can be one: lowercase
// letters, digits, - and _, starting with a letter, and not a name Linux machines have for themselves.
// A thread by its agent's name and its bird, "Claude kite", as everyone names it: the page (threadName in
// web/lib/agents.ts), what agents are told, what they're shown. Never its bird alone; its agent's alone with no bird.
export const wholeName = (label?: string | null, agent?: string | null): string => (agent && label && label !== agent ? `${agent} ${label}` : label || agent || "");
// Whether what an agent wrote (`want`) names that thread: its bird ("kite") or its whole name ("Claude kite"), in any case.
export function namesThread(want: string, label?: string | null, agent?: string | null): boolean {
  const w = want.trim().toLowerCase();
  return !!w && !!label && (w === label.toLowerCase() || (!!agent && w === wholeName(label, agent).toLowerCase()));
}
export const SEAT_RESERVED = ["root", "nobody", "user", "ubuntu", "debian", "admin", "agents", "daemon", "bin", "sys", "www-data", "sshd", "git"];
export const seatNameOk = (name: string | null | undefined): boolean => /^[a-z][a-z0-9_-]{0,31}$/.test(String(name || "")) && !SEAT_RESERVED.includes(name);
export const machineName = (name: string | null | undefined): string => String(name || "machine").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "machine";

// A new id for anything made on a machine or in the log your machines share, never one from its name, which another
// thing or another machine may have too: a UUIDv7
// (RFC 9562), its first 48 bits the time in milliseconds and the rest random, so ids made on two machines never
// collide and sort by when they were made. `now`: the time to put in it (tests).
export function uuidv7(now: number = Date.now()): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(now / 2 ** (8 * (5 - i))) % 256;
  b[6] = (b[6] & 0x0f) | 0x70; // version 7
  b[8] = (b[8] & 0x3f) | 0x80; // the RFC's variant
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
// Whether an id is one of those.
export const isUuid = (id: string | null | undefined): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(id || ""));
// How long a short label (a button's) may be: `max`, and each unique id it names on top, so a mention isn't cut in half.
export const labelMax = (label: unknown, max: number): number => max + 36 * (String(label ?? "").match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)?.length || 0);

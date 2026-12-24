// Imported first, for what it does, by a test that loads the server's modules in its own process: they open the data
// folder as they load, and with none named that's the real one of whoever runs the test. This names a new one in the
// temp folder, which goes as the test passes (harness-tmp.ts).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.AGENTBOOK_HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-own-home-")));
delete process.env.AGENTBOOK_SERVER_HOME;

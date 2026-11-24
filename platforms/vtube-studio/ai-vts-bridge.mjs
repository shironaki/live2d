#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createCharacterRuntime,
  createVTubeStudioClient,
  createVTubeStudioFrameAdapter,
  validateVTubeStudioMapping,
} from "../../runtime-core/src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");

function readRepoJson(relPath) {
  return JSON.parse(readFileSync(resolve(REPO_ROOT, relPath), "utf8"));
}

export function createAiVtsSession({
  socketFactory,
  tokenStore = null,
  endpoint = null,
} = {}) {
  const mapSpec = readRepoJson("platforms/vtube-studio/ai_vts_parameter_map.json");
  const contract = readRepoJson("model/input_contract.json");
  const parameterDefinitions = readRepoJson("model/parameters.json").parameters;
  const rigSpec = readRepoJson("model/rig_spec.json");
  const motions = Object.fromEntries(
    readRepoJson("model/motions.json").clips.map(({ id, file }) => [id, readRepoJson(`model/${file}`)]),
  );
  const expressions = Object.fromEntries(
    readRepoJson("model/expressions.json").expressions.map(({ name, file }) => [
      name,
      readRepoJson(`model/${file}`),
    ]),
  );

  const runtime = createCharacterRuntime({
    contract,
    parameterDefinitions,
    motions,
    expressions,
    autoBlink: true,
    physicsGroups: rigSpec.physicsGroups,
  });
  runtime.setIdleMotion("idle");
  runtime.setExpression("neutral", { fadeMs: 0 });

  const client = createVTubeStudioClient({
    url: endpoint || mapSpec.endpoint,
    socketFactory,
    pluginName: mapSpec.pluginName,
    pluginDeveloper: mapSpec.pluginDeveloper,
  });

  let frameAdapter = null;

  async function start() {
    await client.connect();
    let token = tokenStore?.load?.() ?? null;
    if (!token) {
      token = await client.requestAuthenticationToken();
      tokenStore?.save?.(token);
    }
    await client.authenticate(token);

    // Register Ai custom secondary-physics parameters in VTS
    for (const custom of mapSpec.customParameters) {
      await client.createCustomParameter({
        parameterName: custom.name,
        explanation: custom.explanation,
        min: custom.min,
        max: custom.max,
        defaultValue: custom.defaultValue,
      });
    }

    const fullMapping = {
      ...mapSpec.standardMapping,
      ...Object.fromEntries(mapSpec.customParameters.map((c) => [c.source, c.name])),
    };

    const paramList = await client.getInputParameterList();
    const available = [
      ...(paramList?.defaultParameters || []),
      ...(paramList?.customParameters || []),
    ];
    if (available.length > 0) {
      const mappingErrors = validateVTubeStudioMapping({
        mapping: fullMapping,
        parameterDefinitions,
        availableParameters: available,
      });
      if (mappingErrors.length > 0) {
        throw new Error(`VTS parameter mapping mismatch:\n- ${mappingErrors.join("\n- ")}`);
      }
    }

    frameAdapter = createVTubeStudioFrameAdapter({
      client,
      mapping: fullMapping,
    });

    const currentModel = await client.getCurrentModel();
    return {
      modelLoaded: Boolean(currentModel?.modelLoaded),
      modelName: currentModel?.modelName || null,
      mappedCount: Object.keys(fullMapping).length,
    };
  }

  async function step(inputs = {}, deltaMs = 16.67) {
    if (!frameAdapter) throw new Error("Call start() before step()");
    const frame = runtime.update(inputs, deltaMs);
    await frameAdapter.pushFrame(frame);
    return frame;
  }

  async function stop() {
    client.disconnect();
  }

  return {
    runtime,
    client,
    start,
    step,
    stop,
  };
}

function defaultOsTokenStore() {
  const tokenPath = resolve(homedir(), ".config/ai-living-character/vts-token.json");
  return {
    load() {
      if (!existsSync(tokenPath)) return null;
      try {
        const parsed = JSON.parse(readFileSync(tokenPath, "utf8"));
        return typeof parsed.token === "string" ? parsed.token : null;
      } catch {
        return null;
      }
    },
    save(token) {
      mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });
      writeFileSync(tokenPath, JSON.stringify({ token }, null, 2), { mode: 0o600 });
    },
  };
}

const invokedMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
  }
})();

if (invokedMain) {
  if (typeof globalThis.WebSocket !== "function") {
    console.error("Node 22+ with global WebSocket is required to run ai-vts-bridge standalone.");
    process.exit(2);
  }
  const session = createAiVtsSession({
    socketFactory: (url) => new globalThis.WebSocket(url),
    tokenStore: defaultOsTokenStore(),
    endpoint: process.env.VTS_ENDPOINT || undefined,
  });

  session
    .start()
    .then((info) => {
      console.log(
        `Connected to VTube Studio (model=${info.modelName || "none"}, mapped=${info.mappedCount} params). Streaming 30 fps...`,
      );
      setInterval(() => {
        session.step({}, 33.3).catch(() => {});
      }, 33);
    })
    .catch((err) => {
      console.error(`VTS Bridge error: ${err.message}`);
      process.exit(1);
    });
}

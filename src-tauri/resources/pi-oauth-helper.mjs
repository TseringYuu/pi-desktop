#!/usr/bin/env node
/**
 * Pi Desktop Native OAuth Helper (Pi 1.7.0+ ModelRuntime compatible)
 *
 * Dynamically imports the user's locally installed @earendil-works/pi-coding-agent
 * `ModelRuntime` and invokes `runtime.login(providerId, "oauth", interaction)`.
 * Desktop users never need to touch a terminal or CLI command.
 *
 * Protocol (JSONL over stdin/stdout):
 *   Args: <pi-package-dir> <provider-id>
 *   stdout events:
 *     {"type":"auth_url","url":"...","instructions":"..."}
 *     {"type":"device_code","verificationUri":"...","verificationUriComplete":"...","userCode":"..."}
 *     {"type":"select","id":"...","message":"...","options":[{"id":"...","label":"..."}]}
 *     {"type":"prompt","id":"...","promptType":"text"|"manual_code","message":"...","placeholder":"..."}
 *     {"type":"progress","message":"..."}
 *     {"type":"success","provider":"..."}
 *     {"type":"error","message":"..."}
 *   stdin responses:
 *     {"type":"prompt_response","id":"...","value":"...","cancelled":false}
 *     {"type":"cancel"}
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [piPkgDir, providerId] = process.argv.slice(2);

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

if (!piPkgDir || !providerId) {
  emit({ type: "error", message: "Missing arguments: <piPkgDir> <providerId>" });
  process.exit(1);
}

const pendingPrompts = new Map();
let promptSeq = 0;
const abortController = new AbortController();

let stdinBuf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  stdinBuf += chunk;
  const lines = stdinBuf.split("\n");
  stdinBuf = lines.pop() ?? "";
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "").trim();
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.type === "cancel") {
        abortController.abort();
        for (const [, pending] of pendingPrompts) {
          pending.reject(new Error("Login cancelled"));
        }
        pendingPrompts.clear();
      } else if (msg.type === "prompt_response" && msg.id && pendingPrompts.has(msg.id)) {
        const pending = pendingPrompts.get(msg.id);
        pendingPrompts.delete(msg.id);
        if (msg.cancelled) {
          pending.reject(new Error("Login cancelled"));
        } else {
          pending.resolve(String(msg.value ?? ""));
        }
      }
    } catch {
      // Ignore malformed stdin lines
    }
  }
});

function trustedHttpUrl(raw) {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function waitForPromptResponse(payload, signal) {
  if (signal?.aborted) {
    return Promise.reject(new Error("Login cancelled"));
  }
  const id = `p-${++promptSeq}`;
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      pendingPrompts.delete(id);
      reject(new Error("Login cancelled"));
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    pendingPrompts.set(id, {
      resolve: (val) => {
        cleanup();
        resolve(val);
      },
      reject: (err) => {
        cleanup();
        reject(err);
      },
    });
    emit({ ...payload, id });
  });
}

async function main() {
  try {
    const modelRuntimePath = path.join(piPkgDir, "dist", "core", "model-runtime.js");
    if (!fs.existsSync(modelRuntimePath)) {
      throw new Error(`Pi ModelRuntime module not found at ${modelRuntimePath}`);
    }

    const { ModelRuntime } = await import(pathToFileURL(modelRuntimePath).href);
    const runtime = await ModelRuntime.create({ refreshOnCreate: false });
    const provider = runtime.getProvider(providerId);

    if (!provider) {
      throw new Error(`Provider "${providerId}" is not registered in Pi CLI.`);
    }
    if (!provider.auth?.oauth) {
      throw new Error(`Provider "${provider.name || providerId}" does not support OAuth login.`);
    }

    emit({ type: "starting", provider: providerId, providerName: provider.name || providerId });

    const interaction = {
      signal: abortController.signal,
      prompt: (prompt) => {
        if (prompt.type === "select") {
          return waitForPromptResponse(
            {
              type: "select",
              message: prompt.message || "",
              options: (prompt.options || []).map((o) => ({
                id: String(o.id),
                label: String(o.label),
              })),
            },
            prompt.signal
          );
        }
        return waitForPromptResponse(
          {
            type: "prompt",
            promptType: prompt.type === "manual_code" ? "manual_code" : "text",
            message: prompt.message || "",
            placeholder: prompt.placeholder || "",
          },
          prompt.signal
        );
      },
      notify: (event) => {
        if (!event || typeof event !== "object") return;
        if (event.type === "auth_url") {
          emit({
            type: "auth_url",
            url: String(event.url || ""),
            instructions: String(event.instructions || ""),
          });
        } else if (event.type === "device_code") {
          const verificationUriComplete = trustedHttpUrl(event.verificationUriComplete);
          emit({
            type: "device_code",
            verificationUri: String(event.verificationUri || ""),
            ...(verificationUriComplete ? { verificationUriComplete } : {}),
            userCode: String(event.userCode || ""),
          });
        } else if (event.type === "info") {
          emit({
            type: "progress",
            message: String(event.message || ""),
          });
        } else if (event.message) {
          emit({
            type: "progress",
            message: String(event.message),
          });
        }
      },
    };

    await runtime.login(providerId, "oauth", interaction);
    if (typeof runtime.settleCredentialWrites === "function") {
      await runtime.settleCredentialWrites();
    }

    emit({ type: "success", provider: providerId });
    process.exit(0);
  } catch (err) {
    if (abortController.signal.aborted) {
      emit({ type: "cancelled" });
      process.exit(0);
    }
    const msg = err instanceof Error ? err.message : String(err);
    emit({ type: "error", message: msg });
    process.exit(1);
  }
}

main();

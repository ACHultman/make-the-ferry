#!/usr/bin/env node
// End to end: spawn the built server, talk to it over stdio with the SDK
// client, call every tool with valid arguments, and check each answer against
// the output schema the server itself declared. The SDK client also validates,
// but this uses a separate Ajv so a mistake in one is not hidden by the other.
//
//   npm run e2e        offline, against the recorded feed in test/fixtures
//   npm run e2e:live   against the real feed; one download at most. Not run in CI.
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Ajv2020 } from "ajv/dist/2020.js";

const live = process.argv.includes("--live");
const verbose = live || process.argv.includes("--verbose");
const fixture = fileURLToPath(new URL("../test/fixtures/feed-2026-11-26.zip", import.meta.url));

// The child gets the parent's environment. Windows will not start a process without most of it.
const env = { ...process.env };
if (!live) env.MAKE_THE_FERRY_FEED_PATH = fixture;

// Dates are spelled out for the recorded feed so this passes whatever day it
// is run. Live, the questions are about now.
const day = live ? {} : { date: "2027-01-07" };
const valid = [
  ["list_terminals", {}],
  ["list_terminals", { query: "nanaimo" }],
  ["next_sailings", { from: "tsawwassen", to: "swartz bay", limit: 4, ...day }],
  ["next_sailings", { from: "vancouver-tsawwassen", ...day, after: "14:30" }],
  ["next_sailings", { from: "horseshoe bay", to: "langdale", date: live ? undefined : "2027-01-07", after: "23:59" }],
  ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, has_booking: true, ...day }],
  ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 12.5, travel_mode: "foot", buffer_minutes: 0, ...day }],
  ["leave_by", { from: "horseshoe bay", to: "langdale", drive_minutes: 25, cutoff_minutes: 20, ...day }],
  ...(live
    ? []
    : [
        ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, date: "2027-01-07", sailing_time: "15:00" }],
        // Confirmed with the operator: one the file lists, and one it does not.
        ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, date: "2027-01-07", sailing_time: "15:00", confirmed_with_operator: true }],
        ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, date: "2027-01-07", sailing_time: "12:00", confirmed_with_operator: true }],
      ]),
];
// Expected failures. They must come back as isError results with text, not as protocol errors.
const refused = [
  ["next_sailings", { from: "nanaimo", to: "vancouver" }],
  ["next_sailings", { from: "tsawwassen", date: "1999-01-01" }],
  ["leave_by", { from: "narnia", to: "swartz bay", drive_minutes: 10 }],
  ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: -5 }],
  ["leave_by", { from: "tsawwassen", to: "swartz bay", drive_minutes: 40, confirmed_with_operator: true }],
  // A misspelled parameter. 0.1.0 ignored it and returned every terminal.
  ["list_terminals", { qeury: "nanaimo" }],
];

/** Every object schema in the tree, with where it is. */
function* objectSchemas(schema, path = "") {
  if (!schema || typeof schema !== "object") return;
  if (schema.type === "object" || schema.properties) yield [path || "(root)", schema];
  for (const [key, value] of Object.entries(schema.properties ?? {})) yield* objectSchemas(value, `${path}.${key}`);
  if (schema.items) yield* objectSchemas(schema.items, `${path}[]`);
  for (const branch of [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) yield* objectSchemas(branch, path);
}

const problems = [];
// Both protocol eras. The SDK client defaults to the 2025 handshake, so the
// 2026-07-28 session has to be asked for.
const ERAS = [
  [{ pin: "2026-07-28" }, "2026-07-28"],
  ["legacy", "2025-11-25"],
];
for (const [mode, expected] of ERAS) {
  const client = new Client({ name: "e2e", version: "0" }, { versionNegotiation: { mode } });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))], env, stderr: "ignore" }),
  );

  const server = client.getServerVersion();
  const { tools } = await client.listTools();
  const negotiated = client.getNegotiatedProtocolVersion();
  console.log(`connected: ${server?.name} ${server?.version}, protocol ${negotiated}, ${live ? "live feed" : "recorded feed"}`);
  if (negotiated !== expected) problems.push(`asked for ${expected}, negotiated ${negotiated}`);
  console.log(`tools: ${tools.map((t) => t.name).join(", ")}\n`);

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validators = new Map();
  for (const tool of tools) {
    if (!tool.outputSchema) {
      problems.push(`${tool.name}: declares no output schema`);
      continue;
    }
    validators.set(tool.name, ajv.compile(tool.outputSchema));
    // A schema that tolerates undeclared fields proves nothing about the ones it got.
    for (const [where, schema] of objectSchemas(tool.outputSchema)) {
      if (schema.additionalProperties !== false) problems.push(`${tool.name}: output schema at ${where} allows undeclared properties`);
      const optional = Object.keys(schema.properties ?? {}).filter((key) => !(schema.required ?? []).includes(key));
      if (optional.length > 0) problems.push(`${tool.name}: output schema at ${where} leaves ${optional.join(", ")} optional`);
    }
  }

  const show = (name, args, result) => {
    console.log(`> ${name} ${JSON.stringify(args)}${result.isError ? "  [isError]" : ""}`);
    if (verbose) console.log(`${result.content.map((c) => c.text).join("\n")}\n`);
  };

  for (const [name, args] of valid) {
    const result = await client.callTool({ name, arguments: args });
    show(name, args, result);
    const label = `${name} ${JSON.stringify(args)}`;
    if (result.isError) {
      problems.push(`${label}: refused: ${result.content[0]?.text}`);
      continue;
    }
    if (!result.content?.some((c) => c.type === "text" && c.text.length > 0)) problems.push(`${label}: no text block`);
    const validate = validators.get(name);
    if (!result.structuredContent) problems.push(`${label}: no structuredContent`);
    else if (validate && !validate(result.structuredContent)) {
      for (const error of validate.errors ?? []) problems.push(`${label}: ${error.instancePath || "/"} ${error.message} ${JSON.stringify(error.params)}`);
    }
    if (!live && result.structuredContent && !String(result.structuredContent.source?.url).startsWith("file:///")) {
      problems.push(`${label}: expected the recorded feed, got ${result.structuredContent.source?.url}`);
    }
  }

  for (const [name, args] of refused) {
    const label = `${name} ${JSON.stringify(args)}`;
    try {
      const result = await client.callTool({ name, arguments: args });
      show(name, args, result);
      if (!result.isError) problems.push(`${label}: should have been refused`);
      else if (!result.content?.[0]?.text) problems.push(`${label}: refused with nothing to read`);
      if (result.isError && result.structuredContent) problems.push(`${label}: a refusal carried structuredContent`);
    } catch (error) {
      problems.push(`${label}: protocol error instead of an isError result: ${error.message}`);
    }
  }
  await client.close();
  console.log("");
}
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exitCode = 1;
} else {
  console.log(`ok: in each of ${ERAS.length} protocol eras, ${valid.length} valid calls matched their declared output schemas and ${refused.length} bad calls were refused politely`);
}

/** JSONL stream helpers and sink/correlation discovery from the environment. */

import { canonicalJson } from "./canonical-json.js";
import { decodeJsonl } from "./jsonl.js";
import { MessageInput, messageToJson } from "./message.js";
import { parseStreamEnvelope, streamEnvelopeToJson } from "./stream-envelope.js";
import { SCHEMA_VERSION } from "./version.js";

export interface EncodeStreamOptions {
  process?: Record<string, unknown>;
  correlation_id?: string;
  timestamp?: string;
  start_seq?: number;
}

/**
 * Encode messages as LF-terminated JSONL stream envelopes (canonical JSON,
 * RFC 8785), one envelope per message with `seq` starting at `start_seq`.
 */
export function encodeStream(messages: MessageInput[], options: EncodeStreamOptions = {}): string {
  const startSeq = options.start_seq ?? 0;
  const timestamp = options.timestamp ?? new Date().toISOString();
  const lines: string[] = [];
  messages.forEach((message, index) => {
    const envelope: Record<string, unknown> = {
      schema_version: SCHEMA_VERSION,
      seq: startSeq + index,
      timestamp,
      message: messageToJson(message),
    };
    if (options.correlation_id !== undefined) {
      envelope.correlation_id = options.correlation_id;
    }
    if (options.process !== undefined) {
      envelope.process = options.process;
    }
    const normalised = streamEnvelopeToJson(parseStreamEnvelope(envelope));
    lines.push(`${canonicalJson(normalised)}\n`);
  });
  return lines.join("");
}

/**
 * Decode a JSONL stream of envelopes. Blank lines are ignored; each line is
 * validated and parsed with stream-envelope semantics and serialized back.
 */
export function decodeStream(jsonl: string): Record<string, unknown>[] {
  return decodeJsonl(jsonl, (line) =>
    streamEnvelopeToJson(parseStreamEnvelope(JSON.parse(line))),
  );
}

/** Choose the sink from the environment: endpoint, then sink, then jsonl://stdout. */
export function sinkFromEnv(env: Record<string, string | undefined>): string {
  const endpoint = env.PRECONO_ENDPOINT;
  if (typeof endpoint === "string" && endpoint !== "") {
    return endpoint;
  }
  const sink = env.PRECONO_SINK;
  if (typeof sink === "string" && sink !== "") {
    return sink;
  }
  return "jsonl://stdout";
}

/**
 * Resolve the correlation id from the environment: an explicit
 * `PRECONO_CORRELATION_ID`, else the trace id of a W3C `TRACEPARENT`
 * (`00-<32 hex trace-id>-<16 hex span-id>-<2 hex flags>`), else null.
 */
export function correlationIdFromEnv(env: Record<string, string | undefined>): string | null {
  const explicit = env.PRECONO_CORRELATION_ID;
  if (typeof explicit === "string" && explicit !== "") {
    return explicit;
  }
  const traceparent = env.TRACEPARENT;
  if (typeof traceparent === "string") {
    const match = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/.exec(traceparent);
    if (match !== null) {
      return match[1];
    }
  }
  return null;
}

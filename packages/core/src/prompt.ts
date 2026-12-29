import readline from "node:readline";
import { Writable } from "node:stream";
import { XboardConfigError } from "./errors.js";

export async function readStdinLine(stream: NodeJS.ReadableStream = process.stdin): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

export async function promptText(
  question: string,
  options: {
    defaultValue?: string;
    input?: NodeJS.ReadableStream;
    output?: NodeJS.WritableStream;
  } = {}
): Promise<string> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stderr;

  if ((input as NodeJS.ReadStream).isTTY === false && options.input === undefined) {
    throw new XboardConfigError(
      `Missing required input (${question.trim()}) in non-interactive terminal. Pass CLI flags or environment variables.`
    );
  }

  const suffix = options.defaultValue ? ` (${options.defaultValue}): ` : ": ";
  const rl = readline.createInterface({
    input,
    output,
    terminal: true
  });

  try {
    const answer = await new Promise<string>((resolve) => {
      rl.question(`${question}${suffix}`, (val) => resolve(val));
    });
    const trimmed = answer.trim();
    return trimmed || options.defaultValue || "";
  } finally {
    rl.close();
  }
}

export async function promptPassword(
  question = "Password",
  options: {
    input?: NodeJS.ReadableStream;
    output?: NodeJS.WritableStream;
  } = {}
): Promise<string> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stderr;

  if ((input as NodeJS.ReadStream).isTTY === false && options.input === undefined) {
    throw new XboardConfigError(
      "Password is required in non-interactive terminal. Pass --password, --password-stdin, or XBOARD_*_PASSWORD."
    );
  }

  let muted = false;
  const mutableStdout = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) {
        output.write(chunk, encoding);
      }
      callback();
    }
  });

  const rl = readline.createInterface({
    input,
    output: mutableStdout,
    terminal: true
  });

  try {
    const answer = await new Promise<string>((resolve) => {
      output.write(`${question}: `);
      muted = true;
      rl.question("", (val) => {
        muted = false;
        output.write("\n");
        resolve(val);
      });
    });
    if (!answer) {
      throw new XboardConfigError("Password cannot be empty.");
    }
    return answer;
  } finally {
    muted = false;
    rl.close();
  }
}

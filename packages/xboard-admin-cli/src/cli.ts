import { createAdminCliProgram } from "./program.js";

async function main(): Promise<void> {
  const program = createAdminCliProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    const isJson = process.argv.includes("--json");
    if (isJson) {
      const payload: Record<string, unknown> = {
        error: err instanceof Error ? err.name : "Error",
        message: err instanceof Error ? err.message : String(err)
      };
      if (err && typeof err === "object" && "httpStatus" in err) {
        payload.httpStatus = (err as { httpStatus?: number }).httpStatus;
      }
      if (err && typeof err === "object" && "errors" in err) {
        payload.validationErrors = (err as { errors?: unknown }).errors;
      }
      process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    }
    process.exitCode = 1;
  }
}

void main();

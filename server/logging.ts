import { appendFileSync, renameSync, statSync } from "node:fs";
import { hostname } from "node:os";

export type McpLog = (
  level: "INFO" | "WARN" | "ERROR",
  message: string,
) => void;

const maxLogBytes = 10 * 1024 * 1024;
const shanghaiTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  dateStyle: "short",
  timeStyle: "medium",
});
const node = hostname();

function formatLine(level: Parameters<McpLog>[0], message: string): string {
  return `${shanghaiTime.format(new Date())} - ${level} - ${node} - MCP - ${message}\n`;
}

export function createMcpLogger(file?: string): McpLog {
  let logBytes: number | undefined;
  let fileWriteFailed = false;

  return (level, message) => {
    const line = formatLine(level, message);
    process.stderr.write(line);
    if (!file) return;

    try {
      const lineBytes = Buffer.byteLength(line);
      logBytes ??= statSync(file, { throwIfNoEntry: false })?.size ?? 0;
      if (logBytes + lineBytes > maxLogBytes) {
        renameSync(file, `${file}.1`);
        logBytes = 0;
      }
      appendFileSync(file, line);
      logBytes += lineBytes;
      fileWriteFailed = false;
    } catch {
      logBytes = undefined;
      if (!fileWriteFailed) {
        process.stderr.write(
          formatLine("WARN", "Failed to write MCP log file"),
        );
        fileWriteFailed = true;
      }
    }
  };
}

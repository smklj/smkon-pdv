import fs from "node:fs";
import path from "node:path";

type LogLevel = "INFO" | "WARN" | "ERROR";

class AppLogger {
  private logDir = "";
  private initialized = false;

  init(userDataDir: string) {
    this.logDir = path.join(userDataDir, "logs");
    try {
      fs.mkdirSync(this.logDir, { recursive: true });
      this.initialized = true;
      this.pruneOldLogs(14);
    } catch {
      this.initialized = false;
    }
  }

  private getLogFilePath(): string {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return path.join(this.logDir, `smkon-pdv-${today}.log`);
  }

  private pruneOldLogs(maxDays: number) {
    try {
      const files = fs.readdirSync(this.logDir).filter((f) => f.startsWith("smkon-pdv-") && f.endsWith(".log"));
      const cutoff = Date.now() - maxDays * 86400_000;
      for (const file of files) {
        const full = path.join(this.logDir, file);
        const stat = fs.statSync(full);
        if (stat.mtimeMs < cutoff) {
          fs.unlinkSync(full);
        }
      }
    } catch {
      // ignore pruning errors
    }
  }

  write(level: LogLevel, scope: string, message: string, meta?: unknown) {
    const line = `[${new Date().toISOString()}] [${level}] [${scope}] ${message}${meta !== undefined ? ` | ${this.safeJson(meta)}` : ""}\n`;
    if (this.initialized) {
      try {
        fs.appendFileSync(this.getLogFilePath(), line, "utf8");
      } catch {
        // ignore disk write failures
      }
    }
  }

  info(scope: string, message: string, meta?: unknown) {
    this.write("INFO", scope, message, meta);
  }

  warn(scope: string, message: string, meta?: unknown) {
    this.write("WARN", scope, message, meta);
  }

  error(scope: string, message: string, meta?: unknown) {
    this.write("ERROR", scope, message, meta);
  }

  readRecentLogs(maxLines = 250): string {
    if (!this.initialized) return "Logger não inicializado.";
    try {
      const target = this.getLogFilePath();
      if (!fs.existsSync(target)) return "Nenhum registro de log hoje.";
      const lines = fs.readFileSync(target, "utf8").split(/\r?\n/).filter(Boolean);
      return lines.slice(-maxLines).join("\n");
    } catch (err) {
      return `Erro ao ler logs: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private safeJson(value: unknown): string {
    try {
      if (value instanceof Error) {
        return JSON.stringify({ name: value.name, message: value.message, stack: value.stack?.slice(0, 600) });
      }
      return JSON.stringify(value).slice(0, 1200);
    } catch {
      return String(value).slice(0, 500);
    }
  }
}

export const logger = new AppLogger();
